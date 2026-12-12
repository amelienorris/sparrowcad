import type { NewConstraint, Sketch, SketchConstraint, SketchGeometry, SketchId } from './model.js';

/**
 * Helpers that drawing tools use to add geometry. Each returns a new
 * sketch; nothing is changed in place. Shared points make chains connected.
 */

let counter = 0;
/** Short ids, unique within a sketch. */
export function sketchId(s: Sketch, prefix: string): SketchId {
  const taken = new Set([...s.geometry.map((g) => g.id), ...s.constraints.map((c) => c.id)]);
  let id: string;
  do id = `${prefix}${(++counter).toString(36)}`;
  while (taken.has(id));
  return id;
}

export interface Added {
  sketch: Sketch;
  ids: SketchId[];
}

function add(s: Sketch, geometry: SketchGeometry[], constraints: SketchConstraint[] = []): Sketch {
  return {
    geometry: [...s.geometry, ...geometry],
    constraints: [...s.constraints, ...constraints],
  };
}

export function addPoint(s: Sketch, x: number, y: number): Added {
  const id = sketchId(s, 'p');
  return { sketch: add(s, [{ id, kind: 'point', x, y }]), ids: [id] };
}

/** A line between two existing points. */
export function addLine(s: Sketch, a: SketchId, b: SketchId): Added {
  const id = sketchId(s, 'l');
  return { sketch: add(s, [{ id, kind: 'line', a, b }]), ids: [id] };
}

export function addConstraint(s: Sketch, c: NewConstraint): Added {
  const id = sketchId(s, 'c');
  return { sketch: add(s, [], [{ ...c, id } as SketchConstraint]), ids: [id] };
}

/** Axis-aligned rectangle from two corners: 4 points, 4 lines, horizontal and vertical constraints. */
export function addRectangle(s: Sketch, x0: number, y0: number, x1: number, y1: number): Added {
  let cur = s;
  const pts: SketchId[] = [];
  for (const [x, y] of [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ] as const) {
    const r = addPoint(cur, x, y);
    cur = r.sketch;
    pts.push(r.ids[0]!);
  }
  const lines: SketchId[] = [];
  for (let i = 0; i < 4; i++) {
    const r = addLine(cur, pts[i]!, pts[(i + 1) % 4]!);
    cur = r.sketch;
    lines.push(r.ids[0]!);
  }
  cur = addConstraint(cur, { kind: 'horizontal', line: lines[0]! }).sketch;
  cur = addConstraint(cur, { kind: 'horizontal', line: lines[2]! }).sketch;
  cur = addConstraint(cur, { kind: 'vertical', line: lines[1]! }).sketch;
  cur = addConstraint(cur, { kind: 'vertical', line: lines[3]! }).sketch;
  return { sketch: cur, ids: [...pts, ...lines] };
}

export function addCircle(s: Sketch, center: SketchId, radius: number): Added {
  const id = sketchId(s, 'k');
  return { sketch: add(s, [{ id, kind: 'circle', center, radius }]), ids: [id] };
}

/** Arc counter-clockwise from start to end around center. */
export function addArc(s: Sketch, center: SketchId, start: SketchId, end: SketchId): Added {
  const id = sketchId(s, 'a');
  return { sketch: add(s, [{ id, kind: 'arc', center, start, end }]), ids: [id] };
}
