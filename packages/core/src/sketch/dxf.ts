import { addArc, addCircle, addLine, addPoint } from './edit.js';
import { emptySketch, type Sketch, type SketchId } from './model.js';

/**
 * DXF into a sketch. Reads lines, circles, arcs, polylines (with bulges),
 * splines and ellipses from an ASCII DXF, joins them end to end, and fits
 * runs of short straight pieces back into the lines and arcs they came
 * from, so a curve that was saved as hundreds of segments comes in as a
 * few arcs that can take a dimension.
 */

export class DxfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DxfError';
  }
}

type P = [number, number];

/** A piece of outline before it goes into the sketch. */
type Piece =
  | { kind: 'line'; a: P; b: P }
  /** Counter-clockwise from a to b round c. */
  | { kind: 'arc'; c: P; r: number; a: P; b: P }
  | { kind: 'circle'; c: P; r: number };

export interface DxfImport {
  sketch: Sketch;
  lines: number;
  arcs: number;
  circles: number;
  /** Short straight pieces in the file that were fitted into arcs or longer lines. */
  merged: number;
  /** Entity types left out, such as TEXT or HATCH, with how many. */
  skipped: Record<string, number>;
  /** mm per drawing unit used. */
  scale: number;
}

const UNITS: Record<number, number> = {
  1: 25.4,
  2: 304.8,
  4: 1,
  5: 10,
  6: 1000,
  8: 0.0000254,
  9: 0.0254,
};

/** Group code and value pairs from the file's text. */
function pairs(text: string): [number, string][] {
  const lines = text.split(/\r\n|\r|\n/);
  const out: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i]!.trim());
    if (!Number.isInteger(code))
      throw new DxfError('This DXF is damaged or binary. Save it as ASCII DXF.');
    out.push([code, lines[i + 1]!.trim()]);
  }
  return out;
}

interface Entity {
  type: string;
  /** All values by code, in order: repeated codes such as polyline vertices keep each one. */
  codes: [number, string][];
}

const num = (e: Entity, code: number, fallback = 0) => {
  const v = e.codes.find((c) => c[0] === code);
  return v ? Number(v[1]) : fallback;
};
const all = (e: Entity, code: number) =>
  e.codes.filter((c) => c[0] === code).map((c) => Number(c[1]));

const polar = (c: P, r: number, deg: number): P => [
  c[0] + r * Math.cos((deg * Math.PI) / 180),
  c[1] + r * Math.sin((deg * Math.PI) / 180),
];

/** A polyline's vertices and bulges into pieces. */
function polyline(pts: P[], bulges: number[], closed: boolean, out: Piece[]) {
  const n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    const bulge = bulges[i] ?? 0;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-12) continue;
    if (Math.abs(bulge) < 1e-9) {
      out.push({ kind: 'line', a, b });
      continue;
    }
    // Bulge is tan(angle / 4); positive turns counter-clockwise.
    const theta = 4 * Math.atan(bulge);
    const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const r = Math.abs(chord / (2 * Math.sin(theta / 2)));
    const mid: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const h = Math.sqrt(Math.max(0, r * r - (chord / 2) ** 2));
    const dir: P = [(b[0] - a[0]) / chord, (b[1] - a[1]) / chord];
    const left: P = [-dir[1], dir[0]];
    // The centre sits left of a→b for a small counter-clockwise arc.
    const side = (bulge > 0 ? 1 : -1) * (Math.abs(theta) > Math.PI ? -1 : 1);
    const c: P = [mid[0] + left[0] * h * side, mid[1] + left[1] * h * side];
    out.push(bulge > 0 ? { kind: 'arc', c, r, a, b } : { kind: 'arc', c, r, a: b, b: a });
  }
}

/** Points along a B-spline, by de Boor's algorithm. */
function spline(e: Entity): P[] {
  const degree = num(e, 71, 3);
  const knots = all(e, 40);
  const xs = all(e, 10);
  const ys = all(e, 20);
  const ctrl = xs.map((x, i) => [x, ys[i] ?? 0] as P);
  const fx = all(e, 11);
  const fy = all(e, 21);
  if (ctrl.length < degree + 1 || knots.length !== ctrl.length + degree + 1)
    return fx.map((x, i) => [x, fy[i] ?? 0] as P);
  const lo = knots[degree]!;
  const hi = knots[ctrl.length]!;
  const out: P[] = [];
  const steps = Math.max(32, ctrl.length * 12);
  for (let s = 0; s <= steps; s++) {
    const t = lo + ((hi - lo) * s) / steps;
    let k = degree;
    while (k < ctrl.length - 1 && t >= knots[k + 1]!) k++;
    const d = Array.from({ length: degree + 1 }, (_, j) => [...ctrl[j + k - degree]!] as P);
    for (let r = 1; r <= degree; r++)
      for (let j = degree; j >= r; j--) {
        const i = j + k - degree;
        const den = knots[i + degree - r + 1]! - knots[i]!;
        const a = den ? (t - knots[i]!) / den : 0;
        d[j] = [(1 - a) * d[j - 1]![0] + a * d[j]![0], (1 - a) * d[j - 1]![1] + a * d[j]![1]];
      }
    out.push(d[degree]!);
  }
  return out;
}

/** Reads the file into pieces, in mm. */
function read(text: string): { pieces: Piece[]; skipped: Record<string, number>; scale: number } {
  const p = pairs(text);
  let scale = 1;
  const at = p.findIndex(([c, v]) => c === 9 && v === '$INSUNITS');
  if (at >= 0) scale = UNITS[Number(p[at + 1]?.[1])] ?? 1;

  // Entities from the ENTITIES section; VERTEX entities belong to the POLYLINE before them.
  const start = p.findIndex(
    ([c, v], i) => c === 0 && v === 'SECTION' && p[i + 1]?.[1] === 'ENTITIES',
  );
  if (start < 0) throw new DxfError('No drawing found in this DXF.');
  const entities: Entity[] = [];
  for (let i = start + 2; i < p.length; i++) {
    const [c, v] = p[i]!;
    if (c === 0) {
      if (v === 'ENDSEC') break;
      entities.push({ type: v, codes: [] });
    } else entities.at(-1)?.codes.push([c, v]);
  }

  const pieces: Piece[] = [];
  const skipped: Record<string, number> = {};
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i]!;
    const flip = num(e, 230, 1) < 0;
    const mark = pieces.length;
    switch (e.type) {
      case 'LINE':
        pieces.push({ kind: 'line', a: [num(e, 10), num(e, 20)], b: [num(e, 11), num(e, 21)] });
        break;
      case 'CIRCLE':
        pieces.push({ kind: 'circle', c: [num(e, 10), num(e, 20)], r: num(e, 40) });
        break;
      case 'ARC': {
        const c: P = [num(e, 10), num(e, 20)];
        const r = num(e, 40);
        pieces.push({ kind: 'arc', c, r, a: polar(c, r, num(e, 50)), b: polar(c, r, num(e, 51)) });
        break;
      }
      case 'LWPOLYLINE': {
        const xs = all(e, 10);
        const ys = all(e, 20);
        // A bulge follows its vertex; vertices without one have none.
        const bulges: number[] = [];
        let v = -1;
        for (const [code, val] of e.codes) {
          if (code === 10) bulges[++v] = 0;
          if (code === 42 && v >= 0) bulges[v] = Number(val);
        }
        polyline(
          xs.map((x, k) => [x, ys[k] ?? 0]),
          bulges,
          (num(e, 70) & 1) === 1,
          pieces,
        );
        break;
      }
      case 'POLYLINE': {
        const pts: P[] = [];
        const bulges: number[] = [];
        let j = i + 1;
        for (; j < entities.length && entities[j]!.type === 'VERTEX'; j++) {
          pts.push([num(entities[j]!, 10), num(entities[j]!, 20)]);
          bulges.push(num(entities[j]!, 42));
        }
        if (entities[j]?.type === 'SEQEND') j++;
        i = j - 1;
        polyline(pts, bulges, (num(e, 70) & 1) === 1, pieces);
        break;
      }
      case 'SPLINE': {
        const pts = spline(e);
        for (let k = 0; k + 1 < pts.length; k++)
          pieces.push({ kind: 'line', a: pts[k]!, b: pts[k + 1]! });
        break;
      }
      case 'ELLIPSE': {
        const c: P = [num(e, 10), num(e, 20)];
        const major: P = [num(e, 11), num(e, 21)];
        const ratio = num(e, 40, 1);
        const t0 = num(e, 41, 0);
        let t1 = num(e, 42, Math.PI * 2);
        if (t1 <= t0) t1 += Math.PI * 2;
        const minor: P = [-major[1] * ratio, major[0] * ratio];
        const steps = Math.max(8, Math.ceil(((t1 - t0) / (Math.PI * 2)) * 96));
        let last: P | null = null;
        for (let k = 0; k <= steps; k++) {
          const t = t0 + ((t1 - t0) * k) / steps;
          const q: P = [
            c[0] + major[0] * Math.cos(t) + minor[0] * Math.sin(t),
            c[1] + major[1] * Math.cos(t) + minor[1] * Math.sin(t),
          ];
          if (last) pieces.push({ kind: 'line', a: last, b: q });
          last = q;
        }
        break;
      }
      default:
        skipped[e.type] = (skipped[e.type] ?? 0) + 1;
    }
    // Arbitrary-axis entities drawn from below: mirror x, keeping arcs counter-clockwise.
    if (flip)
      for (let k = mark; k < pieces.length; k++) {
        const q = pieces[k]!;
        const m = (v: P): P => [-v[0], v[1]];
        pieces[k] =
          q.kind === 'line'
            ? { kind: 'line', a: m(q.a), b: m(q.b) }
            : q.kind === 'circle'
              ? { ...q, c: m(q.c) }
              : { kind: 'arc', c: m(q.c), r: q.r, a: m(q.b), b: m(q.a) };
      }
  }
  const s = (v: P): P => [v[0] * scale, v[1] * scale];
  return {
    pieces: pieces.map((q) =>
      q.kind === 'line'
        ? { kind: 'line', a: s(q.a), b: s(q.b) }
        : q.kind === 'circle'
          ? { kind: 'circle', c: s(q.c), r: q.r * scale }
          : { kind: 'arc', c: s(q.c), r: q.r * scale, a: s(q.a), b: s(q.b) },
    ),
    skipped,
    scale,
  };
}

const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Circle through three points: centre and radius, or null when they line up. */
function circle3(a: P, b: P, c: P): { c: P; r: number } | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const sq = (p: P) => p[0] * p[0] + p[1] * p[1];
  const x = (sq(a) * (b[1] - c[1]) + sq(b) * (c[1] - a[1]) + sq(c) * (a[1] - b[1])) / d;
  const y = (sq(a) * (c[0] - b[0]) + sq(b) * (a[0] - c[0]) + sq(c) * (b[0] - a[0])) / d;
  return { c: [x, y], r: dist([x, y], a) };
}

const cross = (o: P, a: P, b: P) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/**
 * Fits a run of points into lines and arcs. A line takes every point within
 * `tol` of it; an arc takes at least three pieces that all turn the same way
 * by under 30° each, every point within `tol` of one circle.
 */
function fitPolyline(pts: readonly P[], closed: boolean, tol: number): Piece[] {
  const n = pts.length;
  if (n < 2) return [];
  // A closed run that is one circle all the way round.
  if (closed && n >= 6) {
    const loop = [...pts, pts[0]!];
    const fit = circle3(loop[0]!, loop[Math.floor(n / 3)]!, loop[Math.floor((2 * n) / 3)]!);
    if (
      fit &&
      loop.every((p) => Math.abs(dist(p, fit.c) - fit.r) <= tol) &&
      loop.every((p, k) => k === 0 || dist(loop[k - 1]!, p) / fit.r <= 0.55)
    )
      return [{ kind: 'circle', c: fit.c, r: fit.r }];
  }
  const run = closed ? [...pts, pts[0]!] : [...pts];
  const out: Piece[] = [];
  let i = 0;
  while (i < run.length - 1) {
    let jl = i + 1;
    while (jl + 1 < run.length && straight(run, i, jl + 1, tol)) jl++;
    let ja = -1;
    let arc: ReturnType<typeof curved> = null;
    for (let j = i + 3; j < run.length; j++) {
      const a = curved(run, i, j, tol);
      if (!a) break;
      ja = j;
      arc = a;
    }
    if (arc && ja > jl) {
      const a = run[i]!;
      const b = run[ja]!;
      out.push(
        arc.ccw
          ? { kind: 'arc', c: arc.c, r: arc.r, a, b }
          : { kind: 'arc', c: arc.c, r: arc.r, a: b, b: a },
      );
      i = ja;
    } else {
      out.push({ kind: 'line', a: run[i]!, b: run[jl]! });
      i = jl;
    }
  }
  return out;
}

/** Points a..b all within `t` of the line a→b, always moving forward along it. */
function straight(r: readonly P[], a: number, b: number, t: number): boolean {
  const l = dist(r[a]!, r[b]!);
  if (l < 1e-12) return false;
  for (let k = a + 1; k < b; k++) if (Math.abs(cross(r[a]!, r[b]!, r[k]!)) / l > t) return false;
  // Stay going forward, so a hairpin doesn't fold into one line.
  for (let k = a; k < b; k++) {
    const d: P = [r[k + 1]![0] - r[k]![0], r[k + 1]![1] - r[k]![1]];
    if (d[0] * (r[b]![0] - r[a]![0]) + d[1] * (r[b]![1] - r[a]![1]) <= 0) return false;
  }
  return true;
}

/** The circle points a..b sit on, turning one way in short steps, or null. */
function curved(
  r: readonly P[],
  a: number,
  b: number,
  t: number,
): { c: P; r: number; ccw: boolean } | null {
  const fit = circle3(r[a]!, r[Math.floor((a + b) / 2)]!, r[b]!);
  if (!fit) return null;
  const turn = Math.sign(cross(r[a]!, r[a + 1]!, r[a + 2]!));
  if (!turn) return null;
  let swept = 0;
  for (let k = a; k <= b; k++) {
    if (Math.abs(dist(r[k]!, fit.c) - fit.r) > t) return null;
    if (k < b) {
      const step = dist(r[k]!, r[k + 1]!) / fit.r;
      if (step > 0.55) return null;
      swept += step;
      // The middle of each piece must also sit near the circle.
      const mid: P = [(r[k]![0] + r[k + 1]![0]) / 2, (r[k]![1] + r[k + 1]![1]) / 2];
      if (fit.r - dist(mid, fit.c) > Math.max(t, fit.r * (1 - Math.cos(0.3)))) return null;
    }
    if (k + 2 <= b && Math.sign(cross(r[k]!, r[k + 1]!, r[k + 2]!)) !== turn) return null;
  }
  // Leave a whole turn to the closed-circle case.
  if (swept > 2 * Math.PI - 0.05) return null;
  return { ...fit, ccw: turn > 0 };
}

/** Reads an ASCII DXF into a new sketch, in mm, on the sketch's own axes. */
export function importDxf(text: string): DxfImport {
  const { pieces, skipped, scale } = read(text);
  const size = boundsSize(pieces);
  if (!pieces.length) throw new DxfError('No lines, arcs or circles found in this DXF.');
  const tol = Math.max(1e-3, size * 2e-4);

  // Join straight pieces into runs end to end, then fit each run.
  const key = (p: P) => `${Math.round(p[0] / tol)},${Math.round(p[1] / tol)}`;
  const lines = pieces.filter(
    (q): q is Extract<Piece, { kind: 'line' }> => q.kind === 'line' && key(q.a) !== key(q.b),
  );
  const rest = pieces.filter((q) => q.kind !== 'line');
  const ends = new Map<string, number[]>();
  lines.forEach((l, k) => {
    for (const p of [l.a, l.b]) ends.set(key(p), [...(ends.get(key(p)) ?? []), k]);
  });
  // Arcs end runs, so a fitted run never swallows a real corner next to them;
  // a point where three or more pieces meet ends them too.
  const blocked = new Set<string>();
  for (const q of rest) if (q.kind === 'arc') (blocked.add(key(q.a)), blocked.add(key(q.b)));
  const joint = (k: string) => !blocked.has(k) && ends.get(k)?.length === 2;
  const other = (k: string, from: number) => ends.get(k)!.find((x) => x !== from)!;
  const far = (l: { a: P; b: P }, p: P) => (key(l.a) === key(p) ? l.b : l.a);
  const used = new Set<number>();
  const fitted: Piece[] = [];
  for (let s = 0; s < lines.length; s++) {
    if (used.has(s)) continue;
    used.add(s);
    const pts: P[] = [lines[s]!.a, lines[s]!.b];
    let closed = false;
    // Forward from b.
    let cur = s;
    let at = lines[s]!.b;
    while (joint(key(at))) {
      const k = other(key(at), cur);
      if (k === s) {
        closed = true;
        break;
      }
      if (used.has(k)) break;
      used.add(k);
      at = far(lines[k]!, at);
      cur = k;
      pts.push(at);
    }
    if (closed) pts.pop();
    else {
      // Back from a.
      cur = s;
      at = lines[s]!.a;
      while (joint(key(at))) {
        const k = other(key(at), cur);
        if (used.has(k)) break;
        used.add(k);
        at = far(lines[k]!, at);
        cur = k;
        pts.unshift(at);
      }
    }
    fitted.push(...fitPolyline(pts, closed, tol));
  }
  const merged = lines.length - fitted.length;

  // Into the sketch, sharing points that meet.
  let sketch = emptySketch();
  const ids = new Map<string, SketchId>();
  const point = (p: P): SketchId => {
    const k = key(p);
    const found = ids.get(k);
    if (found) return found;
    const r = addPoint(sketch, round(p[0]), round(p[1]));
    sketch = r.sketch;
    ids.set(k, r.ids[0]!);
    return r.ids[0]!;
  };
  let nl = 0;
  let na = 0;
  let nc = 0;
  for (const q of [...fitted, ...rest]) {
    if (q.kind === 'line') {
      if (key(q.a) === key(q.b)) continue;
      const a = point(q.a);
      const b = point(q.b);
      sketch = addLine(sketch, a, b).sketch;
      nl++;
    } else if (q.kind === 'circle') {
      if (q.r < tol) continue;
      const c = addPoint(sketch, round(q.c[0]), round(q.c[1]));
      sketch = addCircle(c.sketch, c.ids[0]!, round(q.r)).sketch;
      nc++;
    } else {
      // Arc ends sit exactly on the circle so the sketch reads the radius cleanly.
      const onC = (p: P): P => {
        const d = dist(p, q.c) || 1;
        return [q.c[0] + ((p[0] - q.c[0]) * q.r) / d, q.c[1] + ((p[1] - q.c[1]) * q.r) / d];
      };
      const a = point(onC(q.a));
      const b = point(onC(q.b));
      const c = addPoint(sketch, round(q.c[0]), round(q.c[1]));
      sketch = addArc(c.sketch, c.ids[0]!, a, b).sketch;
      na++;
    }
  }
  return {
    sketch,
    lines: nl,
    arcs: na,
    circles: nc,
    merged,
    skipped,
    scale,
  };
}

const round = (v: number) => Math.round(v * 1e6) / 1e6;

function boundsSize(pieces: Piece[]): number {
  let lo: P = [Infinity, Infinity];
  let hi: P = [-Infinity, -Infinity];
  const grow = (p: P, r = 0) => {
    lo = [Math.min(lo[0], p[0] - r), Math.min(lo[1], p[1] - r)];
    hi = [Math.max(hi[0], p[0] + r), Math.max(hi[1], p[1] + r)];
  };
  for (const q of pieces) {
    if (q.kind === 'line') (grow(q.a), grow(q.b));
    else grow(q.c, q.r);
  }
  return Number.isFinite(lo[0]) ? Math.hypot(hi[0] - lo[0], hi[1] - lo[1]) : 0;
}
