/**
 * Crash recovery bookkeeping. The autosave keeps a few snapshots a minute or
 * more apart, so a bad last edit or a crash mid-change still leaves an earlier
 * copy. Everything stays in this browser's IndexedDB.
 */

/** How many snapshots to keep. */
export const KEEP = 5;
/** A newer snapshot replaces the last one until this much time has passed. */
export const SPACING_MS = 60_000;

export interface SnapshotMeta {
  /** Storage key of the snapshot's bytes. */
  key: string;
  /** Milliseconds since 1970, when it was last written. */
  savedAt: number;
  /** When its slot was first written; slots stay SPACING_MS apart by this. */
  startedAt: number;
  /** The tab session that wrote it. */
  session: string;
  /** Features in the part (or every component, in an assembly). */
  features: number;
  name: string;
  /** The account build this document was saving to, on the hosted copy. */
  build?: { id: string; rev: number };
}

/**
 * Where the next write goes: over the newest snapshot when this session wrote
 * it under a minute ago, else into a new slot, dropping the oldest past KEEP.
 * Snapshots from an earlier session are never overwritten, so one that a crash
 * left behind survives a fresh start.
 */
export function placeSnapshot(
  list: SnapshotMeta[],
  next: Omit<SnapshotMeta, 'key' | 'startedAt'>,
): { list: SnapshotMeta[]; key: string; drop: string[] } {
  const sorted = [...list].sort((a, b) => b.savedAt - a.savedAt);
  const newest = sorted[0];
  if (newest && newest.session === next.session && next.savedAt - newest.startedAt < SPACING_MS) {
    const entry = { ...next, key: newest.key, startedAt: newest.startedAt };
    return { list: [entry, ...sorted.slice(1)], key: newest.key, drop: [] };
  }
  const key = `snap:${next.savedAt}`;
  const all = [{ ...next, key, startedAt: next.savedAt }, ...sorted];
  return { list: all.slice(0, KEEP), key, drop: all.slice(KEEP).map((s) => s.key) };
}

/**
 * What to do with the snapshots at start. A session that closed normally is
 * reopened as it was; one that didn't (a crash, a killed tab, a power cut)
 * is offered instead, so a document that crashed the app isn't reloaded
 * straight back into it.
 */
export function startAction(
  list: SnapshotMeta[],
  cleanExit: boolean,
): { kind: 'none' } | { kind: 'restore'; key: string } | { kind: 'offer'; list: SnapshotMeta[] } {
  const usable = list.filter((s) => s.features > 0).sort((a, b) => b.savedAt - a.savedAt);
  if (!usable.length) return { kind: 'none' };
  if (cleanExit) return { kind: 'restore', key: usable[0]!.key };
  return { kind: 'offer', list: usable };
}

/** "3:42 PM" today, "Yesterday 3:42 PM", or "Dec 14, 3:42 PM". */
export function whenLabel(at: number, now = Date.now()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const day = (t: number) => new Date(t).toDateString();
  if (day(at) === day(now)) return time;
  if (day(at) === day(now - 86_400_000)) return `Yesterday ${time}`;
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`;
}
