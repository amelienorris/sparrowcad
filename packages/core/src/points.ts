import type { MeshData, Vec3 } from '@sparrowcad/protocol';

/** A point on the body by generated names: the start, middle or end of an edge. */
export interface PointRef {
  edge: string;
  at: 'start' | 'mid' | 'end';
}

/** A point ref as one string, `edge@mid`, for picking sets. */
export const pointKey = (p: PointRef) => `${p.edge}@${p.at}`;

export function parsePointKey(key: string): PointRef | null {
  const i = key.lastIndexOf('@');
  const at = key.slice(i + 1);
  if (i <= 0 || (at !== 'start' && at !== 'mid' && at !== 'end')) return null;
  return { edge: key.slice(0, i), at };
}

/**
 * Where a picked face or edge sits in a mesh's list of names: its exact name,
 * or else the first piece of it (`name#1`), as when a body made later has a
 * face of the same name. -1 when it is gone.
 */
export function namedAt(names: readonly string[], name: string): number {
  const at = names.indexOf(name);
  if (at >= 0) return at;
  const base = baseName(name);
  return names.findIndex((n) => baseName(n) === base);
}

/** A name without its `#n` piece numbers. */
export const baseName = (name: string) => name.replace(/#\d+/g, '');

/** An edge's polyline from the mesh, or null when the mesh has no such edge. */
function polyline(mesh: MeshData, edge: string): Vec3[] | null {
  const i = namedAt(mesh.edgeNames, edge);
  if (i < 0) return null;
  const first = mesh.edgeRanges[i * 2]!;
  const count = mesh.edgeRanges[i * 2 + 1]!;
  if (!count) return null;
  const at = (k: number): Vec3 => [mesh.edges[k]!, mesh.edges[k + 1]!, mesh.edges[k + 2]!];
  const pts: Vec3[] = [at(first * 6)];
  for (let s = first; s < first + count; s++) pts.push(at(s * 6 + 3));
  return pts;
}

const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Where a point ref lies on the body, or null when its edge is gone. */
export function pointOnBody(mesh: MeshData, ref: PointRef): Vec3 | null {
  const pts = polyline(mesh, ref.edge);
  if (!pts) return null;
  if (ref.at === 'start') return pts[0]!;
  if (ref.at === 'end') return pts[pts.length - 1]!;
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1]!, pts[i]!);
  let left = total / 2;
  for (let i = 1; i < pts.length; i++) {
    const d = dist(pts[i - 1]!, pts[i]!);
    if (d >= left && d > 0) {
      const t = left / d;
      const [a, b] = [pts[i - 1]!, pts[i]!];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }
    left -= d;
  }
  return pts[pts.length - 1]!;
}

/**
 * Every point a hole can be put on: each edge's middle, and each corner once
 * (as the start or end of the first edge that reaches it). Closed edges, such
 * as a round hole's rim, give no corner.
 */
export function pointCandidates(mesh: MeshData): { ref: PointRef; at: Vec3 }[] {
  const out: { ref: PointRef; at: Vec3 }[] = [];
  const corners: Vec3[] = [];
  for (const edge of mesh.edgeNames) {
    const pts = polyline(mesh, edge);
    if (!pts) continue;
    const closed = dist(pts[0]!, pts[pts.length - 1]!) < 1e-6;
    if (!closed)
      for (const at of ['start', 'end'] as const) {
        const p = at === 'start' ? pts[0]! : pts[pts.length - 1]!;
        if (corners.some((c) => dist(c, p) < 1e-6)) continue;
        corners.push(p);
        out.push({ ref: { edge, at }, at: p });
      }
    const mid = pointOnBody(mesh, { edge, at: 'mid' });
    if (mid && !closed) out.push({ ref: { edge, at: 'mid' }, at: mid });
  }
  return out;
}
