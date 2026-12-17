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

/**
 * A slot: two straight sides with round ends, around the centres (x0, y0) and
 * (x1, y1). The sides stay tangent to the ends and the ends stay equal, so it
 * keeps its shape when dragged. Ids: two centres, the four side corners, the
 * two sides, then the two ends.
 */
export function addSlot(
  s: Sketch,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
): Added {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const nx = -(y1 - y0) / len;
  const ny = (x1 - x0) / len;
  let cur = s;
  const pts: SketchId[] = [];
  for (const [x, y] of [
    [x0, y0],
    [x1, y1],
    [x0 - nx * radius, y0 - ny * radius],
    [x1 - nx * radius, y1 - ny * radius],
    [x1 + nx * radius, y1 + ny * radius],
    [x0 + nx * radius, y0 + ny * radius],
  ] as const) {
    const r = addPoint(cur, x, y);
    cur = r.sketch;
    pts.push(r.ids[0]!);
  }
  const [c0, c1, a, b, c, d] = pts as [SketchId, SketchId, SketchId, SketchId, SketchId, SketchId];
  const side1 = addLine(cur, a, b);
  cur = side1.sketch;
  const end1 = addArc(cur, c1, b, c);
  cur = end1.sketch;
  const side2 = addLine(cur, c, d);
  cur = side2.sketch;
  const end0 = addArc(cur, c0, d, a);
  cur = end0.sketch;
  const [l1, l2, e1, e0] = [side1.ids[0]!, side2.ids[0]!, end1.ids[0]!, end0.ids[0]!];
  for (const line of [l1, l2])
    for (const end of [e0, e1])
      cur = addConstraint(cur, { kind: 'tangent', a: line, b: end }).sketch;
  cur = addConstraint(cur, { kind: 'equal', a: e0, b: e1 }).sketch;
  return { sketch: cur, ids: [c0, c1, a, b, c, d, l1, l2, e0, e1] };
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
