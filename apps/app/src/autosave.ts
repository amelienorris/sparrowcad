import { readSpcad, writeSpcad, type HistoryEntry, type SparrowDocument } from '@sparrowcad/core';
import type { BuildLink } from './builds';
import { placeSnapshot, startAction, type SnapshotMeta } from './recovery';

/**
 * Keeps the open document in this browser's IndexedDB so a reload or a crash
 * doesn't lose work. It never leaves the device. `current` holds the latest
 * document; a few older snapshots sit beside it (see recovery.ts).
 */
const DB = 'sparrowcad';
const STORE = 'autosave';
const KEY = 'current';
const SNAPSHOTS = 'snapshots';

// One connection for the whole visit. Opening one per write left hundreds
// open after a long session.
let conn: Promise<IDBDatabase> | undefined;

function db(): Promise<IDBDatabase> {
  if (conn) return conn;
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => {
      const d = req.result;
      // Another tab upgrading, or the browser closing it: open afresh next time.
      const forget = () => {
        if (conn === opening) conn = undefined;
      };
      d.onversionchange = () => {
        d.close();
        forget();
      };
      d.onclose = forget;
      resolve(d);
    };
    req.onerror = () => reject(req.error);
  });
  conn = opening;
  // A failed open is tried again on the next call.
  opening.catch(() => {
    if (conn === opening) conn = undefined;
  });
  return opening;
}

function run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const req = op(d.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

/** This tab's session, so its snapshots can be told apart from a crashed one's. */
export const SESSION = Math.random().toString(36).slice(2, 10);
const OPEN = 'sparrowcad.open.';
const BEAT_MS = 10_000;

/**
 * Marks this tab as running until it closes normally. A mark that stops being
 * refreshed belongs to a tab that crashed or was killed.
 */
export function startSession() {
  const beat = () => {
    try {
      localStorage.setItem(OPEN + SESSION, String(Date.now()));
    } catch {
      // Storage blocked: recovery then always restores, as before.
    }
  };
  const end = () => {
    try {
      localStorage.removeItem(OPEN + SESSION);
    } catch {
      // ignore
    }
  };
  beat();
  const timer = setInterval(beat, BEAT_MS);
  window.addEventListener('pagehide', end);
  window.addEventListener('pageshow', beat);
  return () => {
    clearInterval(timer);
    window.removeEventListener('pagehide', end);
    window.removeEventListener('pageshow', beat);
    end();
  };
}

/** True unless `session` left a mark behind that nobody refreshes any more. */
function endedCleanly(session: string): boolean {
  try {
    const at = Number(localStorage.getItem(OPEN + session));
    if (!at) return true;
    if (Date.now() - at < BEAT_MS * 3) return true; // still open in another tab
    localStorage.removeItem(OPEN + session);
    return false;
  } catch {
    return true;
  }
}

function countFeatures(doc: SparrowDocument) {
  return (
    doc.part.features.length +
    (doc.assembly?.components.reduce((n, c) => n + c.part.features.length, 0) ?? 0)
  );
}

async function readMeta(): Promise<SnapshotMeta[]> {
  return (await run<SnapshotMeta[] | undefined>('readonly', (s) => s.get(SNAPSHOTS))) ?? [];
}

// Writes run one after another so two never read the same list.
let queue: Promise<unknown> = Promise.resolve();

export function writeAutosave(
  doc: SparrowDocument,
  history: HistoryEntry[],
  build: BuildLink | null = null,
) {
  const write = async () => {
    const bytes = writeSpcad(doc, history, 'sparrowcad-app');
    await run('readwrite', (s) => s.put(bytes, KEY));
    const features = countFeatures(doc);
    // An empty document is not worth recovering, and must not push one out.
    if (!features) return;
    const placed = placeSnapshot(await readMeta(), {
      savedAt: Date.now(),
      session: SESSION,
      features,
      name: doc.name,
      ...(build ? { build } : {}),
    });
    await run('readwrite', (s) => s.put(bytes, placed.key));
    await run('readwrite', (s) => s.put(placed.list, SNAPSHOTS));
    for (const k of placed.drop) await run('readwrite', (s) => s.delete(k));
  };
  const next = queue.then(write, write);
  queue = next.catch(() => {});
  return next;
}

export type SavedFile = ReturnType<typeof readSpcad>;

/** One snapshot's document, or null when it is gone or can't be read. */
export async function readSnapshot(key: string): Promise<SavedFile | null> {
  try {
    const bytes = await run<Uint8Array | undefined>('readonly', (s) => s.get(key));
    return bytes ? readSpcad(bytes) : null;
  } catch {
    return null;
  }
}

/** Every kept snapshot with something in it, newest first. */
export async function listSnapshots(): Promise<SnapshotMeta[]> {
  try {
    return (await readMeta()).filter((s) => s.features > 0).sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

/**
 * What to do at start: reopen the last session when it closed normally, or
 * offer its snapshots when it didn't.
 */
export async function readStart(): Promise<
  | { kind: 'none' }
  | { kind: 'restore'; file: SavedFile; build?: BuildLink | undefined }
  | { kind: 'offer'; list: SnapshotMeta[] }
> {
  try {
    const list = await readMeta();
    if (!list.length) {
      // Saved before snapshots existed: the single slot is all there is.
      const file = await readSnapshot(KEY);
      return file ? { kind: 'restore', file } : { kind: 'none' };
    }
    const newest = [...list].sort((a, b) => b.savedAt - a.savedAt)[0]!;
    const action = startAction(list, endedCleanly(newest.session));
    if (action.kind !== 'restore') return action;
    const file = (await readSnapshot(KEY)) ?? (await readSnapshot(action.key));
    return file ? { kind: 'restore', file, build: newest.build } : { kind: 'none' };
  } catch {
    // Storage can be blocked (private browsing) or hold an older format.
    return { kind: 'none' };
  }
}

/** The last autosaved document, or null when there is none or it can't be read. */
export function readAutosave(): Promise<SavedFile | null> {
  return readSnapshot(KEY);
}

const STASH = 'before-share';

/**
 * Keeps the autosaved document aside before a shared part replaces it, so
 * opening a link never loses work. One slot; a newer stash replaces it.
 */
export async function stashAutosave(): Promise<boolean> {
  try {
    const bytes = await run<Uint8Array | undefined>('readonly', (s) => s.get(KEY));
    if (!bytes || !readSpcad(bytes).doc.part.features.length) return false;
    await run('readwrite', (s) => s.put(bytes, STASH));
    return true;
  } catch {
    return false;
  }
}

/** The document kept aside by stashAutosave, or null. */
export async function readStash(): Promise<SavedFile | null> {
  return readSnapshot(STASH);
}

export async function clearStash() {
  await run('readwrite', (s) => s.delete(STASH)).catch(() => {});
}
