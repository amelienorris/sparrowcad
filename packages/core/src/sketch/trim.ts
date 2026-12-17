import { addPoint, sketchId } from './edit.js';
import {
  constraintRefs,
  curvePoints,
  pointOf,
  radiusOf,
  removeFromSketch,
  type Sketch,
  type SketchArc,
  type SketchConstraint,
  type SketchCurve,
  type SketchId,
} from './model.js';

/**
 * Trim: remove the piece of a curve between the crossings on either side of
 * where the user clicked. A curve that nothing crosses is removed whole; a
 * circle crossed in two or more places becomes the arc that is left.
 */

const TAU = Math.PI * 2;
const EPS = 1e-7;

type Vec = { x: number; y: number };

/** A curve in a form the maths can use. */
type Shape =
  | { kind: 'line'; a: Vec; b: Vec }
  | { kind: 'round'; c: Vec; r: number; from: number; sweep: number };

const norm = (t: number) => ((t % TAU) + TAU) % TAU;

function shapeOf(s: Sketch, g: SketchCurve): Shape | null {
  if (g.kind === 'line') {
    const a = pointOf(s, g.a);
    const b = pointOf(s, g.b);
    return a && b ? { kind: 'line', a, b } : null;
  }
  const c = pointOf(s, g.center);
  if (!c) return null;
  if (g.kind === 'circle') return { kind: 'round', c, r: g.radius, from: 0, sweep: TAU };
  const st = pointOf(s, g.start);
  const en = pointOf(s, g.end);
  if (!st || !en) return null;
  const from = Math.atan2(st.y - c.y, st.x - c.x);
  let sweep = norm(Math.atan2(en.y - c.y, en.x - c.x) - from);
  if (sweep < EPS) sweep = TAU;
  return { kind: 'round', c, r: radiusOf(s, g), from, sweep };
}

/** Where along the shape a point sits: 0..1 on a line, 0..sweep radians on a round. */
function paramOf(sh: Shape, p: Vec): number {
  if (sh.kind === 'line') {
    const dx = sh.b.x - sh.a.x;
    const dy = sh.b.y - sh.a.y;
    return ((p.x - sh.a.x) * dx + (p.y - sh.a.y) * dy) / (dx * dx + dy * dy);
  }
  return norm(Math.atan2(p.y - sh.c.y, p.x - sh.c.x) - sh.from);
}

const length = (sh: Shape) => (sh.kind === 'line' ? 1 : sh.sweep);

function on(sh: Shape, p: Vec): boolean {
  const t = paramOf(sh, p);
  if (sh.kind === 'line') return t >= -EPS && t <= 1 + EPS;
  return sh.sweep >= TAU - EPS || t <= sh.sweep + EPS || t >= TAU - EPS;
}

/** Points where two shapes cross (as full lines and circles; callers check the ranges). */
function crossings(p: Shape, q: Shape): Vec[] {
  if (p.kind === 'line' && q.kind === 'line') {
    const d1 = { x: p.b.x - p.a.x, y: p.b.y - p.a.y };
    const d2 = { x: q.b.x - q.a.x, y: q.b.y - q.a.y };
    const den = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(den) < 1e-12) return [];
    const t = ((q.a.x - p.a.x) * d2.y - (q.a.y - p.a.y) * d2.x) / den;
    return [{ x: p.a.x + t * d1.x, y: p.a.y + t * d1.y }];
  }
  if (p.kind === 'round' && q.kind === 'line') return crossings(q, p);
  if (p.kind === 'line' && q.kind === 'round') {
    const dx = p.b.x - p.a.x;
    const dy = p.b.y - p.a.y;
    const fx = p.a.x - q.c.x;
    const fy = p.a.y - q.c.y;
    const A = dx * dx + dy * dy;
    const B = 2 * (fx * dx + fy * dy);
    const C = fx * fx + fy * fy - q.r * q.r;
    const disc = B * B - 4 * A * C;
    if (disc < -1e-9) return [];
    const root = Math.sqrt(Math.max(0, disc));
    const ts = root < 1e-9 ? [-B / (2 * A)] : [(-B - root) / (2 * A), (-B + root) / (2 * A)];
    return ts.map((t) => ({ x: p.a.x + t * dx, y: p.a.y + t * dy }));
  }
  if (p.kind === 'round' && q.kind === 'round') {
    const dx = q.c.x - p.c.x;
    const dy = q.c.y - p.c.y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-12 || d > p.r + q.r + 1e-9 || d < Math.abs(p.r - q.r) - 1e-9) return [];
    const a = (p.r * p.r - q.r * q.r + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, p.r * p.r - a * a));
    const mx = p.c.x + (a * dx) / d;
    const my = p.c.y + (a * dy) / d;
    if (h < 1e-9) return [{ x: mx, y: my }];
    return [
      { x: mx + (h * dy) / d, y: my - (h * dx) / d },
      { x: mx - (h * dy) / d, y: my + (h * dx) / d },
    ];
  }
  return [];
}

/** A point already at (x, y), so curves trimmed at one crossing stay joined. */
function pointAtOrNew(s: Sketch, p: Vec): { sketch: Sketch; id: SketchId } {
  const hit = s.geometry.find((g) => g.kind === 'point' && Math.hypot(g.x - p.x, g.y - p.y) < 1e-6);
  if (hit) return { sketch: s, id: hit.id };
  const r = addPoint(s, p.x, p.y);
  return { sketch: r.sketch, id: r.ids[0]! };
}

/** Where other curves cross this one, in its own parameter, in order. */
function cutsOn(s: Sketch, id: SketchId, me: Shape): { inner: number[]; closed: boolean } {
  const cuts: number[] = [];
  for (const o of s.geometry) {
    if (o.kind === 'point' || o.id === id) continue;
    const other = shapeOf(s, o);
    if (!other) continue;
    for (const p of crossings(me, other)) if (on(me, p) && on(other, p)) cuts.push(paramOf(me, p));
  }
  const end = length(me);
  const closed = me.kind === 'round' && me.sweep >= TAU - EPS;
  const inner = [...new Set(cuts.map((c) => Math.round(c * 1e9) / 1e9))]
    .filter((c) => (closed ? true : c > 1e-6 * end && c < end * (1 - 1e-6)))
    .sort((a, b) => a - b);
  return { inner, closed };
}

/** The piece trimCurve would remove, in mm, for drawing a preview. */
export type TrimSpan =
  | { kind: 'line'; a: Vec; b: Vec }
  | { kind: 'arc'; center: Vec; radius: number; from: number; sweep: number };

export function trimSpan(s: Sketch, id: SketchId, x: number, y: number): TrimSpan | null {
  const g = s.geometry.find((g) => g.id === id);
  if (!g || g.kind === 'point') return null;
  const me = shapeOf(s, g);
  if (!me) return null;
  const { inner, closed } = cutsOn(s, id, me);
  const at = paramOf(me, { x, y });
  let lo = 0;
  let hi = length(me);
  if (closed && me.kind === 'round') {
    if (inner.length < 2) return { kind: 'arc', center: me.c, radius: me.r, from: 0, sweep: TAU };
    const t = norm(at);
    for (let i = 0; i < inner.length; i++) {
      const a = inner[i]!;
      const b = inner[(i + 1) % inner.length]!;
      if (a < b ? t > a && t < b : t > a || t < b) {
        lo = a;
        hi = b;
        break;
      }
    }
    return { kind: 'arc', center: me.c, radius: me.r, from: me.from + lo, sweep: norm(hi - lo) };
  }
  for (const c of inner) {
    if (c < at) lo = c;
    else if (c > at) {
      hi = c;
      break;
    }
  }
  if (me.kind === 'line') {
    const p = (t: number) => ({
      x: me.a.x + t * (me.b.x - me.a.x),
      y: me.a.y + t * (me.b.y - me.a.y),
    });
    return { kind: 'line', a: p(lo), b: p(hi) };
  }
  return { kind: 'arc', center: me.c, radius: me.r, from: me.from + lo, sweep: hi - lo };
}

/**
 * Trims the curve `id` at the piece nearest (x, y). Returns the new sketch,
 * or null when the id is not a curve.
 */
export function trimCurve(s: Sketch, id: SketchId, x: number, y: number): Sketch | null {
  const g = s.geometry.find((g) => g.id === id);
  if (!g || g.kind === 'point') return null;
  const me = shapeOf(s, g);
  if (!me) return null;

  const { inner, closed } = cutsOn(s, id, me);
  const at = paramOf(me, { x, y });

  if (closed && me.kind === 'round') {
    // A circle needs two crossings to leave an arc.
    if (inner.length < 2 || g.kind !== 'circle') return removeFromSketch(s, [id]);
    const t = norm(at);
    let lo = inner[inner.length - 1]!;
    let hi = inner[0]!;
    for (let i = 0; i < inner.length; i++) {
      const a = inner[i]!;
      const b = inner[(i + 1) % inner.length]!;
      const inside = a < b ? t > a && t < b : t > a || t < b;
      if (inside) {
        lo = a;
        hi = b;
        break;
      }
    }
    // What is left runs counter-clockwise from the upper cut round to the lower one.
    const ps = pointAtOrNew(s, {
      x: me.c.x + me.r * Math.cos(hi),
      y: me.c.y + me.r * Math.sin(hi),
    });
    const pe = pointAtOrNew(ps.sketch, {
      x: me.c.x + me.r * Math.cos(lo),
      y: me.c.y + me.r * Math.sin(lo),
    });
    const out = pe.sketch;
    const arc: SketchArc = {
      id,
      kind: 'arc',
      center: g.center,
      start: ps.id,
      end: pe.id,
      ...(g.construction ? { construction: true } : {}),
    };
    return { ...out, geometry: out.geometry.map((x) => (x.id === id ? arc : x)) };
  }

  const below = inner.filter((c) => c < at);
  const above = inner.filter((c) => c > at);
  const lo = below.length ? below[below.length - 1]! : null;
  const hi = above.length ? above[0]! : null;
  if (lo === null && hi === null) return removeFromSketch(s, [id]);

  const pointAt = (t: number): Vec =>
    me.kind === 'line'
      ? { x: me.a.x + t * (me.b.x - me.a.x), y: me.a.y + t * (me.b.y - me.a.y) }
      : {
          x: me.c.x + me.r * Math.cos(me.from + t),
          y: me.c.y + me.r * Math.sin(me.from + t),
        };
  const [first, last] =
    g.kind === 'line' ? [g.a, g.b] : [(g as SketchArc).start, (g as SketchArc).end];

  let out = s;
  const newPoint = (t: number) => {
    const r = pointAtOrNew(out, pointAt(t));
    out = r.sketch;
    return r.id;
  };
  const replaced: SketchId[] = [];
  let piece: SketchCurve = structuredClone(g);
  let extra: SketchCurve | null = null;
  if (lo !== null && hi !== null) {
    // Split: this curve keeps the start up to the lower cut, a new one runs from the upper cut.
    const a = newPoint(lo);
    const b = newPoint(hi);
    const nid = sketchId(out, g.kind === 'line' ? 'l' : 'a');
    if (piece.kind === 'line') piece = { ...piece, b: a };
    else if (piece.kind === 'arc') piece = { ...piece, end: a };
    extra =
      g.kind === 'line' ? { ...g, id: nid, a: b } : { ...(g as SketchArc), id: nid, start: b };
    replaced.push(last);
  } else if (lo === null) {
    // Cut off the start.
    const b = newPoint(hi!);
    if (piece.kind === 'line') piece = { ...piece, a: b };
    else if (piece.kind === 'arc') piece = { ...piece, start: b };
    replaced.push(first);
  } else {
    // Cut off the end.
    const a = newPoint(lo);
    if (piece.kind === 'line') piece = { ...piece, b: a };
    else if (piece.kind === 'arc') piece = { ...piece, end: a };
    replaced.push(last);
  }

  let geometry = out.geometry.map((x) => (x.id === id ? piece : x));
  if (extra) geometry = [...geometry, extra];
  // Points this curve let go of, if nothing else uses them.
  const used = new Set<SketchId>();
  for (const c of geometry) if (c.kind !== 'point') curvePoints(c).forEach((p) => used.add(p));
  const dropped = replaced.filter((p) => !used.has(p));
  geometry = geometry.filter((x) => !dropped.includes(x.id));

  let constraints = out.constraints.filter(
    (c) =>
      !dropped.some((p) => constraintRefs(c).includes(p)) &&
      // A shorter line no longer has its length, or the same length as another.
      !(
        g.kind === 'line' &&
        (c.kind === 'length' || c.kind === 'equal') &&
        constraintRefs(c).includes(id)
      ),
  );
  // Both pieces of a split line keep its direction.
  if (extra) {
    const copies: SketchConstraint[] = [];
    let next: Sketch = { geometry, constraints };
    for (const c of constraints)
      if ((c.kind === 'horizontal' || c.kind === 'vertical') && c.line === id) {
        const cid = sketchId(next, 'c');
        copies.push({ ...c, id: cid, line: extra.id });
        next = { geometry, constraints: [...constraints, ...copies] };
      }
    if (g.kind === 'arc') {
      const cid = sketchId(next, 'c');
      copies.push({ id: cid, kind: 'equal', a: id, b: extra.id });
    }
    constraints = [...constraints, ...copies];
  }
  return { geometry, constraints };
}
