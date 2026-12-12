import { beforeAll, describe, expect, it } from 'vitest';
import {
  ORIGIN,
  SketchSolver,
  addArc,
  addCircle,
  addConstraint,
  addLine,
  addPoint,
  addRectangle,
  emptySketch,
  removeFromSketch,
  sampleLoop,
  sketchRegions,
  type Sketch,
} from './index.js';

let solver: SketchSolver;
beforeAll(async () => {
  solver = await SketchSolver.create();
});

/** 40 x 20 rectangle drawn a little crooked; returns ids for the corner and lines. */
function rect(): { s: Sketch; p: string[]; l: string[] } {
  const r = addRectangle(emptySketch(), 1, -1, 39, 21);
  return { s: r.sketch, p: r.ids.slice(0, 4), l: r.ids.slice(4) };
}

const pt = (s: Sketch, id: string) => {
  const g = s.geometry.find((g) => g.id === id);
  if (g?.kind !== 'point') throw new Error('no point ' + id);
  return [Math.round(g.x * 1000) / 1000, Math.round(g.y * 1000) / 1000];
};

describe('sketch solver', () => {
  it('reports an unconstrained rectangle as under-defined', () => {
    const { s } = rect();
    const r = solver.solve(s);
    expect(r.state).toBe('under');
    expect(r.dof).toBe(4);
    expect(r.fixed).toEqual(new Set([ORIGIN]));
  });

  it('solves dimensions and goes fully defined when pinned to the origin', () => {
    let { s, p, l } = rect();
    s = addConstraint(s, { kind: 'length', line: l[0]!, value: 40 }).sketch;
    s = addConstraint(s, { kind: 'length', line: l[1]!, value: 20 }).sketch;
    s = addConstraint(s, { kind: 'coincident', a: p[0]!, b: ORIGIN }).sketch;
    const r = solver.solve(s);
    expect(r.state).toBe('full');
    expect(r.dof).toBe(0);
    expect(pt(r.sketch, p[2]!)).toEqual([40, 20]);
    expect(r.fixed.has(l[0]!)).toBe(true);
  });

  it('knows which points are pinned in a partly defined sketch', () => {
    let { s, p } = rect();
    s = addConstraint(s, { kind: 'fix', point: p[0]! }).sketch;
    const r = solver.solve(s);
    expect(r.state).toBe('under');
    expect(r.fixed.has(p[0]!)).toBe(true);
    expect(r.fixed.has(p[2]!)).toBe(false);
  });

  it('flags conflicting and redundant constraints', () => {
    let { s, l } = rect();
    s = addConstraint(s, { kind: 'length', line: l[0]!, value: 40 }).sketch;
    const extra = addConstraint(s, { kind: 'horizontal', line: l[0]! });
    const r = solver.solve(extra.sketch);
    expect(r.state).toBe('over');
    expect(r.problems).toEqual(extra.ids);

    const fight = addConstraint(s, { kind: 'length', line: l[2]!, value: 10 });
    expect(solver.solve(fight.sketch).state).toBe('over');
  });

  it('drags a point while keeping constraints', () => {
    const { s, p } = rect();
    const moved = solver.drag(s, p[2]!, 60, 30);
    const [x, y] = pt(moved, p[2]!);
    expect(x).toBeCloseTo(60, 3);
    expect(y).toBeCloseTo(30, 3);
    // Its neighbours follow so the sides stay horizontal and vertical.
    expect(pt(moved, p[1]!)[0]).toBeCloseTo(60, 3);
    expect(pt(moved, p[3]!)[1]).toBeCloseTo(30, 3);
  });

  it('solves circle radius and equal radii', () => {
    let s = emptySketch();
    const c1 = addPoint(s, 0, 0);
    s = c1.sketch;
    const k1 = addCircle(s, c1.ids[0]!, 3);
    s = k1.sketch;
    const c2 = addPoint(s, 10, 0);
    s = c2.sketch;
    const k2 = addCircle(s, c2.ids[0]!, 7);
    s = k2.sketch;
    s = addConstraint(s, { kind: 'radius', curve: k1.ids[0]!, value: 5 }).sketch;
    s = addConstraint(s, { kind: 'equal', a: k1.ids[0]!, b: k2.ids[0]! }).sketch;
    const r = solver.solve(s);
    const radii = r.sketch.geometry
      .filter((g) => g.kind === 'circle')
      .map((g) => g.kind === 'circle' && g.radius);
    expect(radii[0]).toBeCloseTo(5, 6);
    expect(radii[1]).toBeCloseTo(5, 6);
  });
});

describe('sketch regions', () => {
  it('turns a rectangle into one region', () => {
    const { regions, openPoints } = sketchRegions(rect().s, 'XY');
    expect(openPoints).toEqual([]);
    expect(regions).toHaveLength(1);
    const outer = regions[0]!.outer;
    expect(outer.kind === 'segments' && outer.segments).toHaveLength(4);
  });

  it('makes a circle inside a rectangle a hole', () => {
    let s = rect().s;
    const c = addPoint(s, 20, 10);
    const k = addCircle(c.sketch, c.ids[0]!, 4);
    s = k.sketch;
    const { regions } = sketchRegions(s, 'XY');
    expect(regions).toHaveLength(1);
    expect(regions[0]!.holes).toEqual([
      { kind: 'circle', center: [20, 10], radius: 4, tag: k.ids[0] },
    ]);
  });

  it('keeps separate outlines as separate regions and ignores construction lines', () => {
    let s = rect().s;
    const c = addPoint(s, 100, 0);
    s = addCircle(c.sketch, c.ids[0]!, 4).sketch;
    const a = addPoint(s, 0, 50);
    const b = addPoint(a.sketch, 10, 60);
    const line = addLine(b.sketch, a.ids[0]!, b.ids[0]!);
    s = line.sketch;
    s = {
      ...s,
      geometry: s.geometry.map((g) => (g.id === line.ids[0] ? { ...g, construction: true } : g)),
    };
    const { regions, openPoints } = sketchRegions(s, 'XY');
    expect(regions).toHaveLength(2);
    expect(openPoints).toEqual([]);
  });

  it('reports open outlines', () => {
    const { s, l } = rect();
    const { regions, openPoints } = sketchRegions(removeFromSketch(s, [l[2]!]), 'XY');
    expect(regions).toHaveLength(0);
    expect(openPoints).toHaveLength(2);
  });

  it('builds a slot from two lines and two arcs', () => {
    // Slot 20 long, 10 wide: centres at (0,0) and (20,0).
    let s = emptySketch();
    const ids: string[] = [];
    for (const [x, y] of [
      [0, 0],
      [20, 0],
      [0, -5],
      [20, -5],
      [20, 5],
      [0, 5],
    ] as const) {
      const r = addPoint(s, x, y);
      s = r.sketch;
      ids.push(r.ids[0]!);
    }
    const [c0, c1, a, b, c, d] = ids as [string, string, string, string, string, string];
    s = addLine(s, a, b).sketch;
    s = addArc(s, c1, b, c).sketch;
    s = addLine(s, c, d).sketch;
    s = addArc(s, c0, d, a).sketch;
    const { regions } = sketchRegions(s, 'XY');
    expect(regions).toHaveLength(1);
    const poly = sampleLoop(regions[0]!.outer);
    const xs = poly.map((p) => p[0]);
    expect(Math.max(...xs)).toBeCloseTo(25, 1);
    expect(Math.min(...xs)).toBeCloseTo(-5, 1);
  });
});

describe('removeFromSketch', () => {
  it('drops a line, its now-unused points and constraints on it', () => {
    const { s, l } = rect();
    const out = removeFromSketch(s, [l[0]!]);
    expect(out.geometry.filter((g) => g.kind === 'line')).toHaveLength(3);
    expect(out.geometry.filter((g) => g.kind === 'point')).toHaveLength(4);
    expect(out.constraints).toHaveLength(3);
  });
});
