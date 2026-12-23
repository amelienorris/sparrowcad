import type { EvolutionData, OcctKernel, ShapeHandle } from 'occt-wasm';

/**
 * Generated names for faces and edges.
 *
 * Every shape the service keeps carries one name per face, in
 * `getSubShapes(shape, 'face')` order. Names come from the operation that made
 * the face (see docs/protocol.md, "Generated names") and are carried through
 * later operations with OCCT's history, so they survive edits upstream. Edge
 * names are not stored: an edge is named by the faces on either side of it.
 *
 * Separators: `|` joins the two faces of an edge, `#n` tells apart pieces that
 * would otherwise share a name, `&` stands in for `|` inside a face name.
 */

export const HASH_BOUND = 0x3fffffff;
const FACE = 4;

/** Reads `[input, sub, count, kind, position, ...]` groups, keeping face outputs. */
export function* historyGroups(
  flat: readonly number[],
): Generator<{ input: number; sub: number; faces: number[] }> {
  let i = 0;
  while (i + 2 < flat.length) {
    const input = flat[i]!;
    const sub = flat[i + 1]!;
    const count = flat[i + 2]!;
    const faces: number[] = [];
    for (let j = 0; j < count; j++) {
      const kind = flat[i + 3 + j * 2]!;
      const pos = flat[i + 4 + j * 2]!;
      if (kind === FACE) faces.push(pos);
    }
    yield { input, sub, faces };
    i += 3 + count * 2;
  }
}

/**
 * Names the result faces of an operation from its inputs' face names.
 * Faces left untouched or modified keep their input's name (the first input
 * wins where two inputs merge into one face). `extra` names faces the
 * operation made itself. Whatever is still unnamed becomes `${fallback}`.
 */
export function carryNames(
  k: OcctKernel,
  ev: EvolutionData,
  inputs: { shape: ShapeHandle; names: readonly string[] }[],
  extra: (names: (string | undefined)[]) => void,
  fallback: string,
): string[] {
  const count = ev.resultCounts[0] ?? k.subShapeCount(ev.result, 'face');
  const out: (string | undefined)[] = new Array(count).fill(undefined);
  inputs.forEach((input, i) => {
    const at = k.subShapesIndexed(ev.result, input.shape, 'face');
    at.forEach((pos, j) => {
      if (pos >= 0 && out[pos] === undefined) out[pos] = input.names[j];
    });
    for (const g of historyGroups(ev.modifiedIndexed)) {
      if (g.input !== i) continue;
      for (const pos of g.faces) out[pos] ??= input.names[g.sub];
    }
  });
  extra(out);
  return dedupe(
    k,
    ev.result,
    'face',
    out.map((n) => n ?? fallback),
  );
}

/**
 * Splits pieces that share a name into `name#1`, `name#2`, ordered by position
 * in space. Numbers another piece already has are passed over.
 */
export function dedupe(
  k: OcctKernel,
  shape: ShapeHandle,
  type: 'face' | 'edge',
  names: string[],
): string[] {
  const groups = new Map<string, number[]>();
  names.forEach((n, i) => groups.set(n, [...(groups.get(n) ?? []), i]));
  if ([...groups.values()].every((g) => g.length === 1)) return names;
  const taken = new Set(names);
  const subs = k.getSubShapes(shape, type);
  try {
    const out = [...names];
    for (const [name, idx] of groups) {
      if (idx.length === 1) continue;
      const keyed = idx.map((i) => {
        const s = subs[i]!;
        const c = type === 'face' ? k.getSurfaceCenterOfMass(s) : k.getLinearCenterOfMass(s);
        return { i, c: [c.x, c.y, c.z].map((v) => Math.round(v * 1e4) / 1e4) };
      });
      keyed.sort((a, b) => a.c[0]! - b.c[0]! || a.c[1]! - b.c[1]! || a.c[2]! - b.c[2]!);
      let n = 0;
      for (const { i } of keyed) {
        do n++;
        while (taken.has(`${name}#${n}`));
        out[i] = `${name}#${n}`;
        taken.add(out[i]!);
      }
    }
    return out;
  } finally {
    for (const s of subs) k.release(s);
  }
}

/** One name per edge, in `getSubShapes(shape, 'edge')` order, from its faces' names. */
export function edgeNames(k: OcctKernel, shape: ShapeHandle, faces: readonly string[]): string[] {
  const { offsets, values } = k.ancestorsIndexed(shape, 'edge', 'face');
  const names: string[] = [];
  for (let e = 0; e + 1 < offsets.length; e++) {
    const around: string[] = [];
    for (let j = offsets[e]!; j < offsets[e + 1]!; j++) around.push(faces[values[j]!]!);
    around.sort();
    if (around.length === 0) names.push('free');
    else if (around.length === 1) names.push(`${around[0]}|seam`);
    else names.push(around.join('|'));
  }
  return dedupe(k, shape, 'edge', names);
}

/** A name with every `#n` piece number removed, for matching after a split. */
export const baseName = (name: string) => name.replace(/#\d+/g, '');

/**
 * Finds the edges a list of names asks for. A name matches its exact edge, or
 * every piece of it when a later change split it. Returns the positions and
 * the names that matched nothing.
 */
export function resolveEdges(
  all: readonly string[],
  wanted: readonly string[],
): { positions: number[]; missing: string[] } {
  const positions = new Set<number>();
  const missing: string[] = [];
  for (const w of wanted) {
    const exact = all.indexOf(w);
    if (exact >= 0) {
      positions.add(exact);
      continue;
    }
    const base = baseName(w);
    const pieces = all.flatMap((n, i) => (baseName(n) === base ? [i] : []));
    if (pieces.length) pieces.forEach((i) => positions.add(i));
    else missing.push(w);
  }
  return { positions: [...positions].sort((a, b) => a - b), missing };
}
