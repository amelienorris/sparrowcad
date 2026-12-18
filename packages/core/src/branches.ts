import type { Command } from './commands.js';
import type { Feature, Id, Part, SparrowDocument, Variable } from './model.js';

/**
 * Branches: other versions of a part's history to try ideas on, then merge
 * back. The active branch's history is `doc.part`, as always; the others
 * keep theirs here. Each branch remembers the history it started from, so a
 * merge can tell what each side changed.
 */
export interface Branch {
  id: Id;
  name: string;
  /** The history when this branch was made. Left out for the first branch. */
  base?: Part;
  /** Its history, while another branch is active. */
  part?: Part;
}

export interface Branches {
  active: Id;
  list: Branch[];
}

export const MAIN = 'main';

export interface MergeConflict {
  /** Feature id, or `var:<name>` for a variable. */
  id: string;
  name: string;
  /** What happened, in words. */
  reason: string;
}

export interface MergeResult {
  part: Part;
  /** Where both sides changed the same thing. The active side is kept. */
  conflicts: MergeConflict[];
  /** How many features the merge added, changed or removed. */
  changes: number;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Three-way merge of feature histories by id. A change on only one side is
 * taken; a change on both sides keeps `ours` and is reported. Features new on
 * `theirs` go in after the feature they followed there.
 */
export function mergeParts(base: Part, ours: Part, theirs: Part): MergeResult {
  const conflicts: MergeConflict[] = [];
  let changes = 0;
  const byId = (p: Part) => new Map(p.features.map((f) => [f.id, f]));
  const b = byId(base);
  const o = byId(ours);
  const t = byId(theirs);
  const out: Feature[] = [];
  for (const f of ours.features) {
    const was = b.get(f.id);
    const them = t.get(f.id);
    if (!was) {
      out.push(f); // New on our side.
      continue;
    }
    if (!them) {
      // They deleted it.
      if (same(f, was)) {
        changes++;
        continue;
      }
      conflicts.push({ id: f.id, name: f.name, reason: 'Changed here, deleted there' });
      out.push(f);
      continue;
    }
    if (same(them, was) || same(them, f)) out.push(f);
    else if (same(f, was)) {
      out.push(them);
      changes++;
    } else {
      conflicts.push({ id: f.id, name: f.name, reason: 'Changed on both' });
      out.push(f);
    }
  }
  // Features they added, after whatever they followed.
  theirs.features.forEach((f, i) => {
    if (b.has(f.id) || o.has(f.id)) {
      if (!b.has(f.id) && o.has(f.id) && !same(o.get(f.id), f))
        conflicts.push({ id: f.id, name: f.name, reason: 'Added on both' });
      return;
    }
    let at = out.length;
    for (let j = i - 1; j >= 0; j--) {
      const k = out.findIndex((x) => x.id === theirs.features[j]!.id);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    // Before any of ours that came after the fork, would be a guess; after is safer.
    out.splice(at, 0, f);
    changes++;
  });
  // Their deletions of things we also deleted need nothing; ours deleted and
  // they changed is a conflict.
  for (const [id, was] of b) {
    if (o.has(id)) continue;
    const them = t.get(id);
    if (them && !same(them, was))
      conflicts.push({ id, name: was.name, reason: 'Deleted here, changed there' });
  }
  const variables = mergeVariables(
    base.variables ?? [],
    ours.variables ?? [],
    theirs.variables ?? [],
    conflicts,
  );
  changes += variables.changes;
  const part: Part = { ...ours, features: out };
  if (variables.list.length) part.variables = variables.list;
  else delete part.variables;
  return { part, conflicts, changes };
}

function mergeVariables(
  base: Variable[],
  ours: Variable[],
  theirs: Variable[],
  conflicts: MergeConflict[],
) {
  const get = (l: Variable[], n: string) => l.find((v) => v.name === n)?.expr;
  const list = [...ours];
  let changes = 0;
  const names = new Set([...base, ...ours, ...theirs].map((v) => v.name));
  for (const n of names) {
    const [b, o, t] = [get(base, n), get(ours, n), get(theirs, n)];
    if (t === b || t === o) continue;
    if (o === b) {
      changes++;
      const i = list.findIndex((v) => v.name === n);
      if (t === undefined) list.splice(i, 1);
      else if (i >= 0) list[i] = { name: n, expr: t };
      else list.push({ name: n, expr: t });
    } else conflicts.push({ id: `var:${n}`, name: n, reason: 'Changed on both' });
  }
  return { list, changes };
}

/** The document's branches, with the first one made up when there are none yet. */
export function branchesOf(doc: SparrowDocument): Branches {
  return doc.branches ?? { active: MAIN, list: [{ id: MAIN, name: 'Main' }] };
}

export const activeBranch = (doc: SparrowDocument) => {
  const b = branchesOf(doc);
  return b.list.find((x) => x.id === b.active)!;
};

/** Stores the active history in its branch, so another can take its place. */
function shelve(doc: SparrowDocument): Branch[] {
  const b = branchesOf(doc);
  return b.list.map((x) => (x.id === b.active ? { ...x, part: doc.part } : x));
}

/** Makes a branch from the active history and switches to it. */
export function createBranch(doc: SparrowDocument, id: Id, name: string): Command {
  const list = shelve(doc);
  list.push({ id, name, base: doc.part });
  return { type: 'branches.set', part: doc.part, branches: { active: id, list } };
}

/** Switches to another branch: its history becomes the part. */
export function switchBranch(doc: SparrowDocument, id: Id): Command {
  const list = shelve(doc);
  const to = list.find((x) => x.id === id);
  if (!to?.part) throw new Error(`No branch ${id}.`);
  const { part, ...rest } = to;
  return {
    type: 'branches.set',
    part,
    branches: { active: id, list: list.map((x) => (x.id === id ? rest : x)) },
  };
}

/**
 * Brings another branch's changes into the active one. The merged branch
 * stays, now starting from the merged history, so it can carry on.
 */
export function mergeBranch(
  doc: SparrowDocument,
  id: Id,
): { command: Command; result: MergeResult } {
  const b = branchesOf(doc);
  const from = b.list.find((x) => x.id === id);
  if (!from?.part) throw new Error(`No branch ${id}.`);
  const active = b.list.find((x) => x.id === b.active)!;
  // The fork point: theirs started from ours, or ours from theirs, or both from main.
  const base = from.base ?? active.base ?? doc.part;
  const result = mergeParts(base, doc.part, from.part);
  const list = b.list.map((x) => (x.id === id ? { ...x, base: result.part } : x));
  return { command: { type: 'branches.set', part: result.part, branches: { ...b, list } }, result };
}

/** Deletes a branch that is not active. The last branch left ends branching. */
export function deleteBranch(doc: SparrowDocument, id: Id): Command {
  const b = branchesOf(doc);
  if (id === b.active) throw new Error('Switch to another branch first.');
  const list = b.list.filter((x) => x.id !== id);
  return {
    type: 'branches.set',
    part: doc.part,
    branches: list.length > 1 ? { ...b, list } : null,
  };
}
