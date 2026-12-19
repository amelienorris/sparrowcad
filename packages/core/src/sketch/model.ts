/**
 * Sketch geometry and constraints. Points are entities of their own and
 * curves refer to them by id, so a chain of lines that shares points is
 * connected without any extra constraint. Coordinates are plane (u, v) in
 * mm, stored as last solved, so rebuilds never need the solver.
 */

export type SketchId = string;

/** The sketch origin. Always present, always fixed at (0, 0). */
export const ORIGIN: SketchId = 'origin';

export interface SketchPoint {
  id: SketchId;
  kind: 'point';
  x: number;
  y: number;
}

export interface SketchLine {
  id: SketchId;
  kind: 'line';
  a: SketchId;
  b: SketchId;
  construction?: boolean;
}

export interface SketchCircle {
  id: SketchId;
  kind: 'circle';
  center: SketchId;
  radius: number;
  construction?: boolean;
}

/** Counter-clockwise from start to end around center. */
export interface SketchArc {
  id: SketchId;
  kind: 'arc';
  center: SketchId;
  start: SketchId;
  end: SketchId;
  construction?: boolean;
}

export type SketchCurve = SketchLine | SketchCircle | SketchArc;
export type SketchGeometry = SketchPoint | SketchCurve;

export type SketchConstraint =
  | { id: SketchId; kind: 'coincident'; a: SketchId; b: SketchId }
  | { id: SketchId; kind: 'horizontal'; line: SketchId }
  | { id: SketchId; kind: 'vertical'; line: SketchId }
  | { id: SketchId; kind: 'parallel'; a: SketchId; b: SketchId }
  | { id: SketchId; kind: 'perpendicular'; a: SketchId; b: SketchId }
  /** A line (a) touching a circle or arc (b) without crossing it. */
  | { id: SketchId; kind: 'tangent'; a: SketchId; b: SketchId }
  /**
   * Points a and b mirror each other across a line. With `square`, only the
   * a-to-b direction is held square to the line: for a point that something
   * else (an arc's circle) already keeps at the right distance.
   */
  | {
      id: SketchId;
      kind: 'symmetric';
      a: SketchId;
      b: SketchId;
      line: SketchId;
      square?: true;
    }
  /** Equal length for two lines, equal radius for two circles or arcs. */
  | { id: SketchId; kind: 'equal'; a: SketchId; b: SketchId }
  /**
   * Dimensions. A `driven` one only reports: the solver leaves it out and
   * writes the measured size back into `value` after each solve.
   */
  | { id: SketchId; kind: 'length'; line: SketchId; value: number; driven?: true }
  | { id: SketchId; kind: 'distance'; a: SketchId; b: SketchId; value: number; driven?: true }
  | { id: SketchId; kind: 'radius'; curve: SketchId; value: number; driven?: true }
  | { id: SketchId; kind: 'fix'; point: SketchId };

export type ConstraintKind = SketchConstraint['kind'];

/** A constraint before it has an id. */
export type NewConstraint = SketchConstraint extends infer C
  ? C extends SketchConstraint
    ? Omit<C, 'id'>
    : never
  : never;

/** Constraints that carry a number the user can edit. */
export type Dimension = Extract<SketchConstraint, { value: number }>;

export interface Sketch {
  geometry: SketchGeometry[];
  constraints: SketchConstraint[];
}

export function emptySketch(): Sketch {
  return { geometry: [], constraints: [] };
}

export const isDimension = (c: SketchConstraint): c is Dimension => 'value' in c;

/** The size a dimension's geometry has now, or undefined if it refers to nothing. */
export function measureDimension(s: Sketch, c: Dimension): number | undefined {
  if (c.kind === 'distance') {
    const a = pointOf(s, c.a);
    const b = pointOf(s, c.b);
    return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : undefined;
  }
  if (c.kind === 'length') {
    const l = geometryOf(s, c.line);
    if (l?.kind !== 'line') return undefined;
    const a = pointOf(s, l.a);
    const b = pointOf(s, l.b);
    return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : undefined;
  }
  const g = geometryOf(s, c.curve);
  if (g?.kind === 'circle') return g.radius;
  if (g?.kind !== 'arc') return undefined;
  const o = pointOf(s, g.center);
  const p = pointOf(s, g.start);
  return o && p ? Math.hypot(p.x - o.x, p.y - o.y) : undefined;
}

/** Brings every driven dimension's value in line with the geometry. */
export function updateDriven(s: Sketch): Sketch {
  if (!s.constraints.some((c) => isDimension(c) && c.driven)) return s;
  return {
    ...s,
    constraints: s.constraints.map((c) => {
      if (!isDimension(c) || !c.driven) return c;
      const v = measureDimension(s, c);
      return v === undefined ? c : { ...c, value: Math.round(v * 1e6) / 1e6 };
    }),
  };
}

/** Looks up a point, including the implicit origin. */
export function pointOf(s: Sketch, id: SketchId): SketchPoint | undefined {
  if (id === ORIGIN) return { id: ORIGIN, kind: 'point', x: 0, y: 0 };
  const g = s.geometry.find((g) => g.id === id);
  return g?.kind === 'point' ? g : undefined;
}

export function geometryOf(s: Sketch, id: SketchId): SketchGeometry | undefined {
  if (id === ORIGIN) return pointOf(s, ORIGIN);
  return s.geometry.find((g) => g.id === id);
}

/** Every id a constraint refers to. */
export function constraintRefs(c: SketchConstraint): SketchId[] {
  switch (c.kind) {
    case 'horizontal':
    case 'vertical':
    case 'length':
      return [c.line];
    case 'radius':
      return [c.curve];
    case 'fix':
      return [c.point];
    case 'symmetric':
      return [c.a, c.b, c.line];
    default:
      return [c.a, c.b];
  }
}

/** Point ids a curve is built on. */
export function curvePoints(c: SketchCurve): SketchId[] {
  switch (c.kind) {
    case 'line':
      return [c.a, c.b];
    case 'circle':
      return [c.center];
    case 'arc':
      return [c.center, c.start, c.end];
  }
}

/** Radius of a circle, or of an arc from its center to its start point. */
export function radiusOf(s: Sketch, c: SketchCircle | SketchArc): number {
  if (c.kind === 'circle') return c.radius;
  const ctr = pointOf(s, c.center)!;
  const st = pointOf(s, c.start)!;
  return Math.hypot(st.x - ctr.x, st.y - ctr.y);
}

/**
 * Removes geometry and everything that depends on it: curves on removed
 * points, constraints on removed items, and points nothing uses anymore.
 */
export function removeFromSketch(s: Sketch, ids: Iterable<SketchId>): Sketch {
  const gone = new Set(ids);
  const constraints = s.constraints.filter((c) => !gone.has(c.id));
  let geometry = s.geometry.filter((g) => !gone.has(g.id));
  geometry = geometry.filter((g) => g.kind === 'point' || !curvePoints(g).some((p) => gone.has(p)));
  const used = new Set<SketchId>();
  for (const g of geometry) if (g.kind !== 'point') curvePoints(g).forEach((p) => used.add(p));
  const keepPoint = (p: SketchPoint) => used.has(p.id) || !gone.size || !wasOwned(s, p.id, gone);
  geometry = geometry.filter((g) => g.kind !== 'point' || keepPoint(g));
  const live = new Set(geometry.map((g) => g.id));
  live.add(ORIGIN);
  return {
    geometry,
    constraints: constraints.filter((c) => constraintRefs(c).every((r) => live.has(r))),
  };
}

/** True when the point belonged only to curves that are being removed. */
function wasOwned(s: Sketch, point: SketchId, gone: Set<SketchId>): boolean {
  const owners = s.geometry.filter((g) => g.kind !== 'point' && curvePoints(g).includes(point));
  return owners.length > 0 && owners.every((o) => gone.has(o.id));
}
