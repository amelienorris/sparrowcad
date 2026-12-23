import { readSpcad, writeSpcad, type SparrowDocument } from '@sparrowcad/core';
import { fromBase64Url, toBase64Url } from './share';

/**
 * Builds saved to a sparrowcad.app account. Nothing is sent until someone
 * saves a build there; after that, the build they saved keeps itself up to
 * date while it is open. The command log is left out to keep saves small.
 */

export interface SavedBuild {
  id: string;
  name: string;
  /** Goes up on every save, so an older copy can't overwrite a newer one. */
  rev: number;
  /** Characters stored. */
  size: number;
  /** Unix seconds. */
  savedAt: number;
}

/** The saved build an open document belongs to. */
export interface BuildLink {
  id: string;
  rev: number;
}

export type BuildErrorCode =
  'offline' | 'signedout' | 'missing' | 'conflict' | 'toobig' | 'full' | 'other';

const MESSAGES: Record<BuildErrorCode, string> = {
  offline: 'Could not reach sparrowcad.app. Check your connection.',
  signedout: 'You are signed out. Sign in to save.',
  missing: 'This build is no longer in your account. Save it again to keep it there.',
  conflict: 'This build was changed in another tab or on another computer.',
  toobig: 'This build is too big for your account. Save it as a file instead.',
  full: 'Your account is full. Delete a build to make room.',
  other: 'Your account could not be reached. Try again in a minute.',
};

export class BuildError extends Error {
  constructor(readonly code: BuildErrorCode) {
    super(MESSAGES[code]);
    this.name = 'BuildError';
  }
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      ...(body ? { headers: { 'content-type': 'application/json' } } : {}),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new BuildError('offline');
  }
  const reply = (await res.json().catch(() => null)) as (T & { code?: string }) | null;
  if (res.ok && reply) return reply;
  const code = reply?.code ?? '';
  throw new BuildError(code in MESSAGES ? (code as BuildErrorCode) : 'other');
}

const contents = (doc: SparrowDocument) => ({
  name: doc.name.trim().slice(0, 200) || 'Untitled',
  data: toBase64Url(writeSpcad(doc, [], 'sparrowcad-app')),
});
const at = (id: string) => `/api/builds/${encodeURIComponent(id)}`;

export const buildsApi = {
  account: () => call<{ enabled: boolean; user: { login: string } | null }>('/api/me'),
  list: async () => (await call<{ builds: SavedBuild[] }>('/api/builds')).builds,
  open: async (id: string): Promise<{ doc: SparrowDocument; link: BuildLink }> => {
    const b = await call<{ rev: number; data: string }>(at(id));
    return { doc: readSpcad(fromBase64Url(b.data)).doc, link: { id, rev: b.rev } };
  },
  create: (doc: SparrowDocument) => call<BuildLink>('/api/builds', 'POST', contents(doc)),
  update: (link: BuildLink, doc: SparrowDocument) =>
    call<BuildLink>(at(link.id), 'PUT', { ...contents(doc), rev: link.rev }),
  signOut: () => call<unknown>('/api/auth/signout', 'POST'),
  remove: (id: string) => call<unknown>(at(id), 'DELETE'),
};

/** How long edits gather before they are saved. */
export const SAVE_AFTER_MS = 15_000;
/** How long to wait after a save that didn't get through. */
export const RETRY_MS = 60_000;

export interface SyncState {
  /** Null when the open document isn't saved to the account. */
  link: BuildLink | null;
  /** The document as the account last had it. */
  savedDoc: SparrowDocument | null;
  saving: boolean;
  /** Why saving stopped or is waiting. */
  problem: BuildError | null;
}
const OFF: SyncState = { link: null, savedDoc: null, saving: false, problem: null };

/**
 * Keeps one linked build up to date. Saves run one at a time, and always send
 * the newest document. A conflict stops them, so neither copy is lost.
 */
export class BuildSync {
  state = OFF;
  private doc: SparrowDocument | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  /** Changes when another document takes over, so late replies are ignored. */
  private epoch = 0;
  private listeners = new Set<() => void>();

  constructor(private api: Pick<typeof buildsApi, 'create' | 'update'> = buildsApi) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  private set(next: Partial<SyncState>) {
    this.state = { ...this.state, ...next };
    for (const fn of this.listeners) fn();
  }

  /** The open document changed. Null while it shouldn't be saved, such as inside an assembly's part. */
  update(doc: SparrowDocument | null) {
    this.doc = doc;
    if (this.state.problem?.code === 'toobig') this.set({ problem: null });
    this.schedule(SAVE_AFTER_MS);
  }

  /** `doc` is now open and is this saved build. `saved` is false when it may have newer edits. */
  attach(link: BuildLink, doc: SparrowDocument, saved: boolean) {
    this.epoch++;
    this.stop();
    this.doc = doc;
    this.set({ ...OFF, link, savedDoc: saved ? doc : null });
    this.schedule(SAVE_AFTER_MS);
  }

  /** Another document is open now; the saved build stays as it was. */
  detach() {
    this.epoch++;
    this.stop();
    this.doc = null;
    if (this.state.link || this.state.problem) this.set(OFF);
  }

  /** Saves the document as a new build and keeps that one up to date. */
  async saveNew(doc: SparrowDocument) {
    const epoch = this.epoch;
    const { id, rev } = await this.api.create(doc);
    // Another document was opened meanwhile. This one is saved, but no longer followed.
    if (epoch !== this.epoch) return;
    const latest = this.doc ?? doc;
    this.attach({ id, rev }, doc, true);
    this.update(latest);
  }

  /** Saves anything waiting now. Never throws; the reason is in `state.problem`. */
  async flush(): Promise<void> {
    if (this.running) await this.running;
    if (!this.dirty()) return;
    this.stop();
    this.running = this.save().finally(() => (this.running = null));
    await this.running;
  }

  private dirty() {
    return !!this.state.link && !!this.doc && this.doc !== this.state.savedDoc && !this.blocked();
  }
  /** Problems that trying again won't fix. */
  private blocked() {
    const code = this.state.problem?.code;
    return code === 'conflict' || code === 'missing' || code === 'toobig';
  }
  private stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
  // Steady editing still saves: a waiting save isn't pushed back by the next edit.
  private schedule(ms: number) {
    if (this.timer === undefined && this.dirty())
      this.timer = setTimeout(() => {
        this.timer = undefined;
        void this.flush();
      }, ms);
  }

  private async save() {
    const doc = this.doc!;
    const link = this.state.link!;
    const epoch = this.epoch;
    this.set({ saving: true });
    try {
      const { rev } = await this.api.update(link, doc);
      if (epoch !== this.epoch) return;
      this.set({ link: { id: link.id, rev }, savedDoc: doc, saving: false, problem: null });
      this.schedule(SAVE_AFTER_MS);
    } catch (e) {
      if (epoch !== this.epoch) return;
      const problem = e instanceof BuildError ? e : new BuildError('other');
      this.set({ saving: false, problem });
      this.schedule(RETRY_MS);
    }
  }
}
