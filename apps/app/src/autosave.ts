import { readSpcad, writeSpcad, type HistoryEntry, type SparrowDocument } from '@sparrowcad/core';

/**
 * Keeps the open document in this browser's IndexedDB so a reload or a crash
 * doesn't lose work. It never leaves the device. One slot: the latest document.
 */
const DB = 'sparrowcad';
const STORE = 'autosave';
const KEY = 'current';

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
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

export async function writeAutosave(doc: SparrowDocument, history: HistoryEntry[]) {
  await run('readwrite', (s) => s.put(writeSpcad(doc, history, 'sparrowcad-app'), KEY));
}

/** The last autosaved document, or null when there is none or it can't be read. */
export async function readAutosave(): Promise<ReturnType<typeof readSpcad> | null> {
  try {
    const bytes = await run<Uint8Array | undefined>('readonly', (s) => s.get(KEY));
    return bytes ? readSpcad(bytes) : null;
  } catch {
    // Storage can be blocked (private browsing) or hold an older format.
    return null;
  }
}
