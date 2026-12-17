/**
 * Command palette actions and search. Pure, so it can be tested without a
 * browser. Each action keeps a stable id, which doubles as its data-ui-id
 * suffix so lessons can point at it.
 */
export interface PaletteAction {
  /** Stable, for example "feature.sketch.top" or "go.<feature id>". */
  id: string;
  title: string;
  group: 'Create' | 'Edit' | 'File' | 'View' | 'Go to';
  /** Plain words people search with, for example "round edges" for Fillet. */
  keywords?: string[];
  shortcut?: string;
  /** Why the action can't run right now. Disabled actions still show. */
  disabledReason?: string;
  run: () => void;
}

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Each letter of q appears in t, in order. */
function subsequence(q: string, t: string): boolean {
  let i = 0;
  for (const c of t) if (c === q[i]) i++;
  return i === q.length;
}

/**
 * Scores how well an action matches a query; 0 means no match. Every query
 * word must match a word in the title or keywords, by prefix (best) or
 * inside the word. Single-word queries also match as initials or a
 * subsequence of the title, so "nsk" finds "New sketch".
 */
export function score(action: PaletteAction, query: string): number {
  const q = words(query);
  if (!q.length) return 1;
  const title = words(action.title);
  const extra = (action.keywords ?? []).flatMap(words);
  let total = 0;
  for (const w of q) {
    let best = 0;
    for (const t of title) {
      if (t === w) best = Math.max(best, 10);
      else if (t.startsWith(w)) best = Math.max(best, 8);
      else if (w.length > 2 && t.includes(w)) best = Math.max(best, 4);
    }
    for (const t of extra) {
      if (t.startsWith(w)) best = Math.max(best, 6);
      else if (w.length > 2 && t.includes(w)) best = Math.max(best, 3);
    }
    if (!best) {
      if (q.length > 1) return 0;
      const flat = title.join('');
      if (
        title
          .map((t) => t[0])
          .join('')
          .startsWith(w)
      )
        return 5;
      return subsequence(w, flat) ? 2 : 0;
    }
    total += best;
  }
  return total;
}

/**
 * Matching actions, best first; enabled before disabled, then by original
 * order. An empty query keeps the original order so groups stay together.
 */
export function search(actions: PaletteAction[], query: string): PaletteAction[] {
  if (!words(query).length) return actions;
  return actions
    .map((a, i) => ({ a, i, s: score(a, query) }))
    .filter((r) => r.s > 0)
    .sort(
      (x, y) =>
        Number(!!x.a.disabledReason) - Number(!!y.a.disabledReason) || y.s - x.s || x.i - y.i,
    )
    .map((r) => r.a);
}
