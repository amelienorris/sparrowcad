import { addConstraint, addPoint, sketchId } from './edit.js';
import {
  geometryOf,
  pointOf,
  radiusOf,
  type NewConstraint,
  type Sketch,
  type SketchArc,
  type SketchCircle,
  type SketchCurve,
  type SketchId,
  type SketchLine,
} from './model.js';

/**
 * Offset: copies a chain of connected curves at a set distance, like tracing
 * around it with a pen of fixed width. Lines stay parallel to their originals,
 * arcs and circles share their original's centre, and tangency between the
 * curves of the chain carries over.
 */

/** One curve of a chain, and whether the chain runs through it backwards. */
export interface ChainItem {
  curve: SketchLine | SketchArc | SketchCircle;
  /** Lines run a to b and arcs start to end unless reversed. */
  reversed: boolean;
}

export interface Chain {
  items: ChainItem[];
  closed: boolean;
}

type Path = SketchLine | SketchArc;

const ends = (c: Path): [SketchId, SketchId] => (c.kind === 'line' ? [c.a, c.b] : [c.start, c.end]);
const from = (i: ChainItem) => ends(i.curve as Path)[i.reversed ? 1 : 0];
const to = (i: ChainItem) => ends(i.curve as Path)[i.reversed ? 0 : 1];

/**
 * The chain through a curve: neighbours that share an end point, as long as
 * exactly one other curve meets there. Construction geometry is left out.
 */
export function chainOf(s: Sketch, id: SketchId): Chain | null {
  const start = geometryOf(s, id);
  if (!start || start.kind === 'point' || start.construction) return null;
  if (start.kind === 'circle') return { items: [{ curve: start, reversed: false }], closed: true };
  const paths = s.geometry.filter(
    (g): g is Path => (g.kind === 'line' || g.kind === 'arc') && !g.construction,
  );
  const used = new Set<SketchId>([start.id]);
  const next = (point: SketchId): Path | null => {
    const at = paths.filter((p) => ends(p).includes(point));
    if (at.length !== 2) return null;
    const other = at.find((p) => !used.has(p.id));
    return other ?? null;
  };
  const items: ChainItem[] = [{ curve: start, reversed: false }];
  for (;;) {
    const last = items[items.length - 1]!;
    const p = to(last);
    if (p === from(items[0]!) && items.length > 1) return { items, closed: true };
    const n = next(p);
    if (!n) break;
    used.add(n.id);
    items.push({ curve: n, reversed: ends(n)[1] === p });
  }
  for (;;) {
    const p = from(items[0]!);
    const n = next(p);
    if (!n) break;
    used.add(n.id);
    items.unshift({ curve: n, reversed: ends(n)[0] === p });
  }
  // A single arc whose ends meet would be a circle; treat anything else as open.
  return { items, closed: false };
}

/**
 * Signed offset distance for a cursor at (x, y), measured from the chain's
 * first curve. Positive is to the left of the chain's direction, and outward
 * for a lone circle.
 */
export function offsetDistance(s: Sketch, chain: Chain, x: number, y: number): number {
  const first = chain.items[0]!;
  const c = first.curve;
  if (c.kind === 'line') {
    const [p, q] = [pointOf(s, from(first))!, pointOf(s, to(first))!];
    const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    return ((x - p.x) * -(q.y - p.y) + (y - p.y) * (q.x - p.x)) / len;
  }
  const ctr = pointOf(s, c.center)!;
  const out = Math.hypot(x - ctr.x, y - ctr.y) - radiusOf(s, c);
  return c.kind === 'arc' && !first.reversed ? -out : out;
}

interface Carrier {
  /** A line through p along unit direction (dx, dy), or a circle around p. */
  kind: 'line' | 'circle';
  px: number;
  py: number;
  dx: number;
  dy: number;
  r: number;
}

/** The offset copy of an item, as an infinite line or full circle. */
function carrierOf(s: Sketch, item: ChainItem, d: number): Carrier | null {
  const c = item.curve;
  if (c.kind === 'line') {
    const p = pointOf(s, from(item))!;
    const q = pointOf(s, to(item))!;
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 1e-9) return null;
    const dx = (q.x - p.x) / len;
    const dy = (q.y - p.y) / len;
    return { kind: 'line', px: p.x - dy * d, py: p.y + dx * d, dx, dy, r: 0 };
  }
  const ctr = pointOf(s, c.center)!;
  // Going counter-clockwise, left is toward the centre.
  const r = radiusOf(s, c) + (c.kind === 'arc' && !item.reversed ? -d : d);
  if (r < 1e-6) return null;
  return { kind: 'circle', px: ctr.x, py: ctr.y, dx: 0, dy: 0, r };
}

/** Where the offset of an original point lands on one carrier. */
function project(k: Carrier, x: number, y: number): { x: number; y: number } {
  if (k.kind === 'line') {
    const t = (x - k.px) * k.dx + (y - k.py) * k.dy;
    return { x: k.px + t * k.dx, y: k.py + t * k.dy };
  }
  const len = Math.hypot(x - k.px, y - k.py) || 1;
  return { x: k.px + ((x - k.px) / len) * k.r, y: k.py + ((y - k.py) / len) * k.r };
}

/** Crossings of two carriers. */
function cross(a: Carrier, b: Carrier): { x: number; y: number }[] {
  if (a.kind === 'circle' && b.kind === 'line') return cross(b, a);
  if (a.kind === 'line' && b.kind === 'line') {
    const den = a.dx * b.dy - a.dy * b.dx;
    if (Math.abs(den) < 1e-12) return [];
    const t = ((b.px - a.px) * b.dy - (b.py - a.py) * b.dx) / den;
    return [{ x: a.px + t * a.dx, y: a.py + t * a.dy }];
  }
  if (a.kind === 'line') {
    const fx = a.px - b.px;
    const fy = a.py - b.py;
    const bb = fx * a.dx + fy * a.dy;
    const disc = bb * bb - (fx * fx + fy * fy - b.r * b.r);
    if (disc < 0) return [];
    const sq = Math.sqrt(disc);
    return [-bb - sq, -bb + sq].map((t) => ({ x: a.px + t * a.dx, y: a.py + t * a.dy }));
  }
  const dx = b.px - a.px;
  const dy = b.py - a.py;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-12 || dist > a.r + b.r || dist < Math.abs(a.r - b.r)) return [];
  const along = (a.r * a.r - b.r * b.r + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, a.r * a.r - along * along));
  const mx = a.px + (dx * along) / dist;
  const my = a.py + (dy * along) / dist;
  return [
    { x: mx - (dy * h) / dist, y: my + (dx * h) / dist },
    { x: mx + (dy * h) / dist, y: my - (dx * h) / dist },
  ];
}

export interface Offset {
  sketch: Sketch;
  /** The new curves and points. */
  ids: SketchId[];
  /**
   * Constraints that tie the copy to the original. Some may repeat each
   * other for a given shape; drop the ones the solver calls redundant.
   */
  ties: SketchId[];
}

/** Offsets the chain through a curve by a signed distance (see offsetDistance). */
export function offsetSketch(s: Sketch, id: SketchId, d: number): Offset | null {
  const chain = chainOf(s, id);
  if (!chain || Math.abs(d) < 1e-6) return null;
  const carriers = chain.items.map((i) => carrierOf(s, i, d));
  if (carriers.some((k) => !k)) return null;
  const ks = carriers as Carrier[];
  const n = chain.items.length;

  // Where each original end point goes.
  const spot = new Map<SketchId, { x: number; y: number }>();
  if (chain.items[0]!.curve.kind !== 'circle') {
    for (let i = 0; i < n; i++) {
      const item = chain.items[i]!;
      const p = pointOf(s, from(item))!;
      const here = project(ks[i]!, p.x, p.y);
      const prev = i > 0 ? i - 1 : chain.closed ? n - 1 : -1;
      if (prev >= 0) {
        const there = project(ks[prev]!, p.x, p.y);
        if (Math.hypot(here.x - there.x, here.y - there.y) < 1e-6) spot.set(from(item), here);
        else {
          const mid = { x: (here.x + there.x) / 2, y: (here.y + there.y) / 2 };
          const hits = cross(ks[prev]!, ks[i]!);
          if (!hits.length) return null;
          hits.sort(
            (u, v) => Math.hypot(u.x - mid.x, u.y - mid.y) - Math.hypot(v.x - mid.x, v.y - mid.y),
          );
          spot.set(from(item), hits[0]!);
        }
      } else spot.set(from(item), here);
      if (i === n - 1 && !chain.closed) {
        const q = pointOf(s, to(item))!;
        spot.set(to(item), project(ks[i]!, q.x, q.y));
      }
    }
  }

  // A line that shrinks to nothing or turns around means the copy has turned
  // inside out; refuse rather than draw it.
  for (const item of chain.items) {
    if (item.curve.kind !== 'line') continue;
    const p = pointOf(s, item.curve.a)!;
    const q = pointOf(s, item.curve.b)!;
    const a = spot.get(item.curve.a)!;
    const b = spot.get(item.curve.b)!;
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if ((b.x - a.x) * (q.x - p.x) + (b.y - a.y) * (q.y - p.y) < len * 1e-6) return null;
  }

  let out = s;
  const ids: SketchId[] = [];
  const twin = new Map<SketchId, SketchId>();
  for (const [orig, at] of spot) {
    const r = addPoint(out, at.x, at.y);
    out = r.sketch;
    twin.set(orig, r.ids[0]!);
    ids.push(r.ids[0]!);
  }
  const copyOf = new Map<SketchId, SketchId>();
  for (let i = 0; i < n; i++) {
    const c = chain.items[i]!.curve;
    const nid = sketchId(out, c.kind === 'line' ? 'l' : c.kind === 'circle' ? 'k' : 'a');
    let copy: SketchCurve;
    if (c.kind === 'line') copy = { ...c, id: nid, a: twin.get(c.a)!, b: twin.get(c.b)! };
    else if (c.kind === 'arc')
      copy = { ...c, id: nid, start: twin.get(c.start)!, end: twin.get(c.end)! };
    else copy = { ...c, id: nid, radius: ks[i]!.r };
    // A wrapped-around arc would flip direction; refuse rather than guess.
    if (copy.kind === 'arc' && !sameSweep(s, c as SketchArc, out, copy)) return null;
    out = { ...out, geometry: [...out.geometry, copy] };
    copyOf.set(c.id, nid);
    ids.push(nid);
  }

  const ties: SketchId[] = [];
  const tie = (c: NewConstraint) => {
    const r = addConstraint(out, c);
    out = r.sketch;
    ties.push(r.ids[0]!);
  };
  // Tangency first, so that when a parallel says the same thing it is the
  // parallel that goes.
  for (const c of s.constraints) {
    if (c.kind !== 'tangent') continue;
    const a = copyOf.get(c.a);
    const b = copyOf.get(c.b);
    if (a && b) tie({ kind: 'tangent', a, b });
  }
  for (const item of chain.items)
    if (item.curve.kind === 'line')
      tie({ kind: 'parallel', a: item.curve.id, b: copyOf.get(item.curve.id)! });
  return { sketch: out, ids, ties };
}

/** True when the copy covers roughly the same angle as the original. */
function sameSweep(s: Sketch, orig: SketchArc, out: Sketch, copy: SketchArc): boolean {
  const sweep = (sk: Sketch, a: SketchArc) => {
    const c = pointOf(sk, a.center)!;
    const p = pointOf(sk, a.start)!;
    const q = pointOf(sk, a.end)!;
    let t = Math.atan2(q.y - c.y, q.x - c.x) - Math.atan2(p.y - c.y, p.x - c.x);
    while (t <= 0) t += 2 * Math.PI;
    return t;
  };
  return Math.abs(sweep(s, orig) - sweep(out, copy)) < Math.PI;
}
