import { addCircle, addConstraint, addLine, addPoint, addRectangle } from './edit.js';
import type { Sketch, SketchId } from './model.js';

/**
 * Napkin mode: a rough hand-drawn stroke becomes clean sketch geometry. A
 * stroke that comes back to its start is a circle, rectangle or polygon; one
 * that doesn't is a line or a chain of lines. Near-level and near-upright
 * lines are made exactly so and held there, and ends close to existing
 * points join them.
 */
export type Stroke = readonly (readonly [number, number])[];

export type NapkinShape =
  | { kind: 'line'; points: [number, number][] }
  | { kind: 'polyline'; points: [number, number][]; closed: boolean }
  | { kind: 'circle'; center: [number, number]; radius: number }
  | { kind: 'rect'; x0: number; y0: number; x1: number; y1: number };

type P = [number, number];
const dist = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);

function length(s: Stroke) {
  let l = 0;
  for (let i = 1; i < s.length; i++) l += dist(s[i - 1]!, s[i]!);
  return l;
}

/** Ramer–Douglas–Peucker: the corners that matter, within eps. */
function simplify(pts: P[], eps: number): P[] {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0]!, pts[pts.length - 1]!];
  const len = dist(a, b) || 1e-9;
  let far = 0;
  let at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]!;
    const d =
      dist(a, b) < 1e-9
        ? dist(a, p)
        : Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / len;
    if (d > far) [far, at] = [d, i];
  }
  if (far <= eps) return [a, b];
  return [...simplify(pts.slice(0, at + 1), eps).slice(0, -1), ...simplify(pts.slice(at), eps)];
}

/** Degrees off level or upright, whichever is nearer. */
function offAxis(a: P, b: P) {
  const deg = (Math.atan2(Math.abs(b[1] - a[1]), Math.abs(b[0] - a[0])) * 180) / Math.PI;
  return Math.min(deg, 90 - deg);
}

/** What a stroke looks like, or null for a tap or a scribble too small to read. */
export function recognize(stroke: Stroke): NapkinShape | null {
  const pts = stroke.map(([x, y]) => [x, y] as P);
  const L = length(stroke);
  if (pts.length < 2 || L < 1e-6) return null;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (span < 1e-6) return null;
  const closed = dist(pts[0]!, pts[pts.length - 1]!) < Math.max(0.12 * L, 0.2 * span);

  if (closed && pts.length >= 8) {
    // Circle: every point about the same distance from the middle.
    const c: P = [
      xs.reduce((a, b) => a + b, 0) / xs.length,
      ys.reduce((a, b) => a + b, 0) / ys.length,
    ];
    const rs = pts.map((p) => dist(p, c));
    const r = rs.reduce((a, b) => a + b, 0) / rs.length;
    const sd = Math.sqrt(rs.reduce((a, b) => a + (b - r) ** 2, 0) / rs.length);
    if (sd / r < 0.1) return { kind: 'circle', center: c, radius: r };
  }

  const eps = Math.max(0.04 * L, span * 0.05);
  let corners = simplify(pts, eps);
  if (closed) {
    // Drop the closing point, then corners that barely turn (the start often
    // lands mid-side) or sit on top of a neighbour.
    corners = dropStraight(corners.slice(0, -1), eps);
    if (corners.length === 4) {
      const square = corners.every((p, i) => offAxis(p, corners[(i + 1) % 4]!) < 12);
      if (square) {
        const cx = corners.map((p) => p[0]).sort((a, b) => a - b);
        const cy = corners.map((p) => p[1]).sort((a, b) => a - b);
        // Average the two near-equal values on each side.
        const x0 = (cx[0]! + cx[1]!) / 2;
        const x1 = (cx[2]! + cx[3]!) / 2;
        const y0 = (cy[0]! + cy[1]!) / 2;
        const y1 = (cy[2]! + cy[3]!) / 2;
        return { kind: 'rect', x0, y0, x1, y1 };
      }
    }
    if (corners.length >= 3)
      return { kind: 'polyline', points: level(corners, true), closed: true };
    return null;
  }
  if (corners.length === 2) return { kind: 'line', points: level(corners, false) };
  return { kind: 'polyline', points: level(corners, false), closed: false };
}

function dropStraight(ring: P[], eps: number): P[] {
  const out = [...ring];
  let changed = true;
  while (changed && out.length > 3) {
    changed = false;
    for (let i = 0; i < out.length && out.length > 3; i++) {
      const prev = out[(i - 1 + out.length) % out.length]!;
      const p = out[i]!;
      const next = out[(i + 1) % out.length]!;
      const turn = Math.abs(
        Math.atan2(
          (p[0] - prev[0]) * (next[1] - p[1]) - (p[1] - prev[1]) * (next[0] - p[0]),
          (p[0] - prev[0]) * (next[0] - p[0]) + (p[1] - prev[1]) * (next[1] - p[1]),
        ),
      );
      if (turn < (25 * Math.PI) / 180 || dist(p, next) < eps) {
        out.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return out;
}

/** Lines within 8° of level or upright become exactly so. */
function level(pts: P[], closed: boolean): P[] {
  const out = pts.map((p) => [...p] as P);
  const n = closed ? out.length : out.length - 1;
  for (let i = 0; i < n; i++) {
    const a = out[i]!;
    const b = out[(i + 1) % out.length]!;
    if (offAxis(a, b) >= 8) continue;
    if (Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1])) b[1] = a[1];
    else b[0] = a[0];
  }
  return out;
}

/**
 * Adds a recognised shape to a sketch. Ends within `snap` mm of a point
 * already there join it. Returns the new sketch and what it is called.
 */
export function addNapkin(
  s: Sketch,
  shape: NapkinShape,
  snap: number,
): { sketch: Sketch; label: string } {
  const existing = s.geometry.filter((g) => g.kind === 'point');
  const near = (p: P): SketchId | null => {
    let best: SketchId | null = null;
    let d = snap;
    for (const g of existing)
      if (g.kind === 'point' && dist([g.x, g.y], p) <= d) [best, d] = [g.id, dist([g.x, g.y], p)];
    return best;
  };
  switch (shape.kind) {
    case 'circle': {
      const c = near(shape.center);
      let cur = s;
      let id = c;
      if (!id) {
        const r = addPoint(cur, ...shape.center);
        cur = r.sketch;
        id = r.ids[0]!;
      }
      return { sketch: addCircle(cur, id, shape.radius).sketch, label: 'Draw circle by hand' };
    }
    case 'rect':
      return {
        sketch: addRectangle(s, shape.x0, shape.y0, shape.x1, shape.y1).sketch,
        label: 'Draw rectangle by hand',
      };
    case 'line':
    case 'polyline': {
      const closed = shape.kind === 'polyline' && shape.closed;
      let cur = s;
      const ids: SketchId[] = shape.points.map((p, i) => {
        // Only the ends of an open chain join old points; inner corners are new.
        const ends = !closed && (i === 0 || i === shape.points.length - 1);
        const hit = ends ? near(p) : null;
        if (hit) return hit;
        const r = addPoint(cur, p[0], p[1]);
        cur = r.sketch;
        return r.ids[0]!;
      });
      const n = closed ? ids.length : ids.length - 1;
      for (let i = 0; i < n; i++) {
        const [a, b] = [ids[i]!, ids[(i + 1) % ids.length]!];
        if (a === b) continue;
        const r = addLine(cur, a, b);
        cur = r.sketch;
        const [pa, pb] = [shape.points[i]!, shape.points[(i + 1) % shape.points.length]!];
        if (pa[1] === pb[1] && pa[0] !== pb[0])
          cur = addConstraint(cur, { kind: 'horizontal', line: r.ids[0]! }).sketch;
        else if (pa[0] === pb[0] && pa[1] !== pb[1])
          cur = addConstraint(cur, { kind: 'vertical', line: r.ids[0]! }).sketch;
      }
      return {
        sketch: cur,
        label:
          shape.kind === 'line'
            ? 'Draw line by hand'
            : closed
              ? 'Draw shape by hand'
              : 'Draw lines by hand',
      };
    }
  }
}
