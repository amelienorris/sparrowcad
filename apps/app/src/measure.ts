import type { GeometryClient, MeasureTarget, MeshData, Vec3 } from '@sparrowcad/protocol';

/**
 * The measure tool's picks and the maths behind them. Picks name faces and
 * edges by generated name, so a pinned measurement follows the model through
 * edits; the service measures exactly, and the mesh is only used to draw.
 */

/** Something clicked on the body: a face, an edge, or a corner point. */
export interface MeasurePick {
  kind: 'face' | 'edge' | 'point';
  /** Generated name, for faces and edges. */
  name?: string;
  /** Where it was clicked, or the corner itself. */
  at: Vec3;
}

export const targetOf = (p: MeasurePick): MeasureTarget =>
  p.kind === 'point' ? { point: p.at } : p.kind === 'face' ? { face: p.name! } : { edge: p.name! };

export const samePick = (a: MeasurePick, b: MeasurePick) =>
  a.kind === b.kind &&
  (a.kind === 'point' ? a.at.every((c, i) => Math.abs(c - b.at[i]!) < 1e-6) : a.name === b.name);

/** "12 mm", "12.35 mm": two decimals at most, no trailing zeros. */
export function mm(n: number): string {
  return `${Number(n.toFixed(2))} mm`;
}

export function degrees(n: number): string {
  return `${Number(n.toFixed(2))}°`;
}

// ---------------------------------------------------------------------------
// Screen-space picking: a small thing near the cursor beats the face behind it.

/** A thing under or near the cursor, with its distance from it in pixels. */
export interface Candidate extends MeasurePick {
  px: number;
}

/** Pixels within which a corner or an edge wins over the face behind it. */
export const POINT_PX = 9;
export const EDGE_PX = 6;
/** In edge picking, how far from an edge a click still picks it. */
export const EDGE_PICK_PX = 10;

/**
 * Picks what the person most likely meant: the nearest corner within
 * POINT_PX, else the nearest edge within EDGE_PX, else the face under the
 * cursor. Only visible candidates should be passed in.
 */
export function choosePick(
  face: Candidate | null,
  edges: readonly Candidate[],
  points: readonly Candidate[],
): Candidate | null {
  const nearest = (list: readonly Candidate[], within: number) =>
    list.filter((c) => c.px <= within).sort((a, b) => a.px - b.px)[0];
  return nearest(points, POINT_PX) ?? nearest(edges, EDGE_PX) ?? face;
}

/** Distance in 2D from p to the segment ab, and where along it (0..1) the nearest point is. */
export function toSegment2D(
  p: readonly [number, number],
  a: readonly [number, number],
  b: readonly [number, number],
): { d: number; t: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return { d: Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy), t };
}

/** The two ends of every named edge, once each: the corners a person can pick. */
export function cornersOf(mesh: MeshData): Vec3[] {
  const seen = new Map<string, Vec3>();
  const add = (i: number) => {
    const p: Vec3 = [mesh.edges[i]!, mesh.edges[i + 1]!, mesh.edges[i + 2]!];
    const key = p.map((c) => c.toFixed(4)).join(',');
    if (!seen.has(key)) seen.set(key, p);
  };
  for (let e = 0; e < mesh.edgeNames.length; e++) {
    const first = mesh.edgeRanges[e * 2]!;
    const count = mesh.edgeRanges[e * 2 + 1]!;
    if (!count) continue;
    const start = first * 6;
    const end = (first + count) * 6 - 3;
    // A closed edge (a circle) starts where it ends: no corner.
    const closed = [0, 1, 2].every(
      (k) => Math.abs(mesh.edges[start + k]! - mesh.edges[end + k]!) < 1e-6,
    );
    if (closed) continue;
    add(start);
    add(end);
  }
  return [...seen.values()];
}

// ---------------------------------------------------------------------------
// Where to draw a measurement: closest points between picks, from the mesh.

/** A pick as mesh pieces: triangles (9 numbers each), segments (6 each), or a point. */
export type Shape =
  { tris: Float32Array | number[] } | { segs: Float32Array | number[] } | { point: Vec3 };

export function shapeOf(mesh: MeshData, p: MeasurePick): Shape {
  if (p.kind === 'point') return { point: p.at };
  if (p.kind === 'edge') {
    const out: number[] = [];
    mesh.edgeNames.forEach((n, i) => {
      if (n !== p.name) return;
      const first = mesh.edgeRanges[i * 2]!;
      const count = mesh.edgeRanges[i * 2 + 1]!;
      for (let k = first * 6; k < (first + count) * 6; k++) out.push(mesh.edges[k]!);
    });
    return out.length ? { segs: out } : { point: p.at };
  }
  const out: number[] = [];
  mesh.faceNames.forEach((n, i) => {
    if (n !== p.name) return;
    const first = mesh.faceRanges[i * 2]!;
    const count = mesh.faceRanges[i * 2 + 1]!;
    for (let k = first; k < first + count; k++) {
      const v = mesh.indices[k]! * 3;
      out.push(mesh.positions[v]!, mesh.positions[v + 1]!, mesh.positions[v + 2]!);
    }
  });
  return out.length ? { tris: out } : { point: p.at };
}

type V = Vec3;
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const dist = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const at = (f: ArrayLike<number>, i: number): V => [f[i]!, f[i + 1]!, f[i + 2]!];

function onSegment(p: V, a: V, b: V): V {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
  return add(a, mul(ab, t));
}

/** Closest point to p on triangle abc (Ericson, Real-Time Collision Detection 5.1.5). */
function onTriangle(p: V, a: V, b: V, c: V): V {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, mul(ab, d1 / (d1 - d3)));
  const cp = sub(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, mul(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0)
    return add(b, mul(sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
  const denom = 1 / (va + vb + vc);
  return add(a, add(mul(ab, vb * denom), mul(ac, vc * denom)));
}

/** The point of a shape nearest to p. */
export function nearestOn(s: Shape, p: V): V {
  if ('point' in s) return s.point;
  let best = p;
  let bestD = Infinity;
  if ('segs' in s) {
    for (let i = 0; i + 5 < s.segs.length; i += 6) {
      const q = onSegment(p, at(s.segs, i), at(s.segs, i + 3));
      const d = dist(p, q);
      if (d < bestD) [best, bestD] = [q, d];
    }
  } else {
    for (let i = 0; i + 8 < s.tris.length; i += 9) {
      const q = onTriangle(p, at(s.tris, i), at(s.tris, i + 3), at(s.tris, i + 6));
      const d = dist(p, q);
      if (d < bestD) [best, bestD] = [q, d];
    }
  }
  return best;
}

/** A few points spread over a shape, to start the search from. */
function samples(s: Shape): V[] {
  if ('point' in s) return [s.point];
  const f = 'segs' in s ? s.segs : s.tris;
  const step = 'segs' in s ? 6 : 9;
  const count = f.length / step;
  const every = Math.max(1, Math.floor(count / 200));
  const out: V[] = [];
  for (let i = 0; i < count; i += every) {
    const o = i * step;
    out.push(at(f, o));
    if (step === 9) out.push(mul(add(add(at(f, o), at(f, o + 3)), at(f, o + 6)), 1 / 3));
    else out.push(mul(add(at(f, o), at(f, o + 3)), 0.5));
  }
  return out;
}

/** Walks from a to b and back until the pair stops getting closer. */
function settlePair(a: Shape, b: Shape, from: V): [V, V] {
  let pa = nearestOn(a, from);
  let pb = nearestOn(b, pa);
  for (let i = 0; i < 8; i++) {
    const na = nearestOn(a, pb);
    const nb = nearestOn(b, na);
    if (dist(na, nb) >= dist(pa, pb) - 1e-9) break;
    [pa, pb] = [na, nb];
  }
  return [pa, pb];
}

/**
 * Two points, one on each shape, about as close as the shapes get, for
 * drawing the dimension line. Starts from `near` (where the first pick was
 * clicked) so the line sits where the person was looking, unless a pair
 * elsewhere is clearly closer.
 */
export function closestPoints(a: Shape, b: Shape, near?: V): [V, V] {
  let best: [V, V] | null = null;
  if (near) best = settlePair(a, b, near);
  // Coarse search over samples for a better start.
  const sa = samples(a);
  const sb = samples(b);
  let start = sa[0]!;
  let startD = Infinity;
  for (const p of sa) {
    for (const q of sb) {
      const d = dist(p, q);
      if (d < startD) [start, startD] = [p, d];
    }
  }
  const other = settlePair(a, b, start);
  if (!best || dist(...other) < dist(...best) - 1e-3) best = other;
  return best;
}

// ---------------------------------------------------------------------------
// Readings: what the panel and the dimension line show for a set of picks.

export interface Reading {
  /** Rows for the panel, label then value. */
  rows: [string, string][];
  /** The dimension line, when there is one to draw. */
  line?: { from: Vec3; to: Vec3; label: string };
  /** Why nothing could be measured. */
  problem?: string;
}

type Ask = Pick<GeometryClient, 'request'>['request'];

function lengthOf(s: Shape): number {
  if (!('segs' in s)) return 0;
  let n = 0;
  for (let i = 0; i + 5 < s.segs.length; i += 6) n += dist(at(s.segs, i), at(s.segs, i + 3));
  return n;
}

/**
 * Measures one or two picks on a body. One face gives its wall thickness at
 * the click, one edge its length, two picks the distance and, when both are
 * flat or straight, the angle.
 */
export async function readPicks(
  ask: Ask,
  shape: string,
  mesh: MeshData,
  picks: readonly MeasurePick[],
): Promise<Reading> {
  const [a, b] = picks;
  if (!a) return { rows: [] };
  try {
    if (!b) {
      if (a.kind === 'face') {
        const t = await ask({ op: 'thickness', shape, face: a.name!, at: a.at });
        if (t.thickness === null || !t.exit) return { rows: [['Wall', 'open behind']] };
        const label = mm(t.thickness);
        return { rows: [['Wall', label]], line: { from: a.at, to: t.exit, label } };
      }
      if (a.kind === 'edge') return { rows: [['Length', mm(lengthOf(shapeOf(mesh, a)))]] };
      return { rows: [['X, Y, Z', a.at.map((c) => Number(c.toFixed(2))).join(', ')]] };
    }
    const r = await ask({ op: 'distance', shape, a: targetOf(a), b: targetOf(b) });
    const rows: [string, string][] = [['Distance', mm(r.distance)]];
    if (r.angle !== undefined) rows.push(['Angle', degrees(r.angle)]);
    if (a.kind === 'point' && b.kind === 'point') {
      const d = [0, 1, 2].map((i) => Math.abs(b.at[i]! - a.at[i]!));
      rows.push(['ΔX, ΔY, ΔZ', d.map((c) => Number(c.toFixed(2))).join(', ')]);
    }
    if (r.distance < 1e-6) {
      // Touching: nothing to draw a line along, so label the angle at the first pick.
      const label = r.angle !== undefined ? degrees(r.angle) : mm(0);
      return { rows, line: { from: a.at, to: a.at, label } };
    }
    const [from, to] = closestPoints(shapeOf(mesh, a), shapeOf(mesh, b), a.at);
    return { rows, line: { from, to, label: mm(r.distance) } };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      rows: [],
      problem: /^missing/.test(msg) ? 'Gone after the last change' : `Could not measure: ${msg}`,
    };
  }
}

/** The middle of a named face, area-weighted over its triangles, or null when it is gone. */
export function faceCentre(mesh: MeshData, name: string): Vec3 | null {
  const s = shapeOf(mesh, { kind: 'face', name, at: [0, 0, 0] });
  if (!('tris' in s)) return null;
  let total = 0;
  let c: V = [0, 0, 0];
  for (let i = 0; i + 8 < s.tris.length; i += 9) {
    const a = at(s.tris, i);
    const b = at(s.tris, i + 3);
    const d = at(s.tris, i + 6);
    const ab = sub(b, a);
    const ad = sub(d, a);
    const cross: V = [
      ab[1] * ad[2] - ab[2] * ad[1],
      ab[2] * ad[0] - ab[0] * ad[2],
      ab[0] * ad[1] - ab[1] * ad[0],
    ];
    const area = Math.hypot(...cross) / 2;
    total += area;
    c = add(c, mul(add(add(a, b), d), area / 3));
  }
  return total ? mul(c, 1 / total) : null;
}
