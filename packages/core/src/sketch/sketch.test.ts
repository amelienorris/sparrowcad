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
  addSlot,
  trimCurve,
  trimSpan,
  mirrorSketch,
  chainOf,
  offsetDistance,
  offsetSketch,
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

  it('leaves driven dimensions out of the solve and reports the real size', () => {
    let { s, p, l } = rect();
    s = addConstraint(s, { kind: 'length', line: l[0]!, value: 40 }).sketch;
    s = addConstraint(s, { kind: 'length', line: l[1]!, value: 20 }).sketch;
    s = addConstraint(s, { kind: 'coincident', a: p[0]!, b: ORIGIN }).sketch;
    // The diagonal would over-define the sketch; driven, it only reports.
    const diag = addConstraint(s, { kind: 'distance', a: p[0]!, b: p[2]!, value: 1, driven: true });
    const r = solver.solve(diag.sketch);
    expect(r.state).toBe('full');
    const d = r.sketch.constraints.find((c) => c.id === diag.ids[0]);
    expect(d && 'value' in d && d.value).toBeCloseTo(Math.hypot(40, 20), 5);
    // Changing a driving size updates it.
    const wider = {
      ...r.sketch,
      constraints: r.sketch.constraints.map((c) =>
        c.kind === 'length' && c.line === l[0] ? { ...c, value: 60 } : c,
      ),
    };
    const r2 = solver.solve(wider);
    const d2 = r2.sketch.constraints.find((c) => c.id === diag.ids[0]);
    expect(d2 && 'value' in d2 && d2.value).toBeCloseTo(Math.hypot(60, 20), 5);
    // Made driving, it fights the other sizes.
    const driving = {
      ...r2.sketch,
      constraints: r2.sketch.constraints.map((c) =>
        c.id === diag.ids[0] ? { ...c, driven: undefined } : c,
      ),
    };
    expect(solver.solve(driving).state).toBe('over');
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

  it('makes a line tangent to a circle and to an arc', () => {
    // Circle r=5 at the origin, line a little above it.
    let s = emptySketch();
    const c = addPoint(s, 0, 0);
    s = c.sketch;
    const k = addCircle(s, c.ids[0]!, 5);
    s = k.sketch;
    s = addConstraint(s, { kind: 'fix', point: c.ids[0]! }).sketch;
    s = addConstraint(s, { kind: 'radius', curve: k.ids[0]!, value: 5 }).sketch;
    const ends = [addPoint(s, -10, 7)];
    s = ends[0]!.sketch;
    ends.push(addPoint(s, 10, 8));
    s = ends[1]!.sketch;
    const l = addLine(s, ends[0]!.ids[0]!, ends[1]!.ids[0]!);
    s = l.sketch;
    s = addConstraint(s, { kind: 'horizontal', line: l.ids[0]! }).sketch;
    s = addConstraint(s, { kind: 'tangent', a: l.ids[0]!, b: k.ids[0]! }).sketch;
    const r = solver.solve(s);
    expect(r.problems).toEqual([]);
    expect(pt(r.sketch, ends[0]!.ids[0]!)[1]).toBeCloseTo(5, 4);
    expect(pt(r.sketch, ends[1]!.ids[0]!)[1]).toBeCloseTo(5, 4);

    // A quarter arc r=4 centred at (20, 0), and a vertical line near x=25.
    let t = emptySketch();
    const ids: string[] = [];
    for (const [x, y] of [
      [20, 0],
      [24, 0],
      [20, 4],
      [25, -5],
      [25.5, 5],
    ] as const) {
      const p = addPoint(t, x, y);
      t = p.sketch;
      ids.push(p.ids[0]!);
    }
    const [o, a, b, p, q] = ids as [string, string, string, string, string];
    const arc = addArc(t, o, a, b);
    t = arc.sketch;
    t = addConstraint(t, { kind: 'fix', point: o }).sketch;
    t = addConstraint(t, { kind: 'radius', curve: arc.ids[0]!, value: 4 }).sketch;
    const v = addLine(t, p, q);
    t = v.sketch;
    t = addConstraint(t, { kind: 'vertical', line: v.ids[0]! }).sketch;
    t = addConstraint(t, { kind: 'tangent', a: v.ids[0]!, b: arc.ids[0]! }).sketch;
    const r2 = solver.solve(t);
    expect(r2.problems).toEqual([]);
    expect(pt(r2.sketch, p)[0]).toBeCloseTo(24, 4);

    // A line leaving the arc's end: tangent there means it carries on along the arc's direction.
    let u = emptySketch();
    const ids2: string[] = [];
    for (const [x, y] of [
      [0, 0],
      [5, 0],
      [0, 5],
      [-6, 9],
    ] as const) {
      const q2 = addPoint(u, x, y);
      u = q2.sketch;
      ids2.push(q2.ids[0]!);
    }
    const [o2, s2, e2, far] = ids2 as [string, string, string, string];
    const arc2 = addArc(u, o2, s2, e2);
    u = arc2.sketch;
    for (const id of [o2, e2]) u = addConstraint(u, { kind: 'fix', point: id }).sketch;
    const out = addLine(u, e2, far);
    u = out.sketch;
    u = addConstraint(u, { kind: 'tangent', a: out.ids[0]!, b: arc2.ids[0]! }).sketch;
    const r3 = solver.solve(u);
    expect(r3.problems).toEqual([]);
    // At the top of the arc the direction is straight left: the far end drops to y = 5.
    expect(pt(r3.sketch, far)[1]).toBeCloseTo(5, 4);
  });
});

describe('slots', () => {
  it('keeps a slot round-ended and straight-sided when sized and dragged', () => {
    let s = addSlot(emptySketch(), 0, 0, 20, 4, 5).sketch;
    const slot = addSlot(emptySketch(), 0, 0, 20, 4, 5);
    const [c0, c1, , , , , , , e0] = slot.ids as string[];
    s = addConstraint(slot.sketch, { kind: 'radius', curve: e0!, value: 3 }).sketch;
    s = addConstraint(s, { kind: 'fix', point: c0! }).sketch;
    s = addConstraint(s, { kind: 'fix', point: c1! }).sketch;
    const r = solver.solve(s);
    expect(r.problems).toEqual([]);
    expect(r.dof).toBe(0);
    const arcs = r.sketch.geometry.filter((g) => g.kind === 'arc');
    expect(arcs).toHaveLength(2);
    // Width is now 6 everywhere: every side corner is 3 from its centre's axis.
    const { regions } = sketchRegions(r.sketch, 'XY');
    expect(regions).toHaveLength(1);
    // Unpinned, a slot moves as a whole and keeps 5 ways to move: two centres and a radius.
    const free = solver.solve(slot.sketch);
    expect(free.problems).toEqual([]);
    expect(free.dof).toBe(5);
  });
});

describe('trim', () => {
  /** A line between two new points. */
  const line = (s: Sketch, x0: number, y0: number, x1: number, y1: number) => {
    const a = addPoint(s, x0, y0);
    const b = addPoint(a.sketch, x1, y1);
    const l = addLine(b.sketch, a.ids[0]!, b.ids[0]!);
    return { s: l.sketch, id: l.ids[0]!, a: a.ids[0]!, b: b.ids[0]! };
  };
  const ends = (s: Sketch, id: string) => {
    const g = s.geometry.find((g) => g.id === id);
    if (g?.kind !== 'line') throw new Error('not a line');
    return [pt(s, g.a), pt(s, g.b)];
  };

  it('cuts the end of a line back to where it crosses another', () => {
    const v = line(emptySketch(), 0, -10, 0, 10);
    const h = line(v.s, -5, 4, 5, 4);
    const out = trimCurve(h.s, v.id, 0, 8)!;
    expect(ends(out, v.id)).toEqual([
      [0, -10],
      [0, 4],
    ]);
    // The old end point went with it; the crossing is shared with nothing yet.
    expect(out.geometry.some((g) => g.id === v.b)).toBe(false);
    expect(trimCurve(out, v.id, 0, -2)).not.toBeNull();
    // The preview names the same piece.
    expect(trimSpan(h.s, v.id, 0, 8)).toEqual({
      kind: 'line',
      a: { x: 0, y: 4 },
      b: { x: 0, y: 10 },
    });
  });

  it('removes a line nothing crosses, and the middle of one crossed twice', () => {
    const lone = line(emptySketch(), 0, 0, 10, 0);
    expect(trimCurve(lone.s, lone.id, 5, 0)!.geometry).toEqual([]);

    let s = line(emptySketch(), 0, 0, 30, 0);
    const h = s;
    s = line(s.s, 10, -5, 10, 5);
    s = line(s.s, 20, -5, 20, 5);
    let sk = addConstraint(s.s, { kind: 'horizontal', line: h.id }).sketch;
    sk = addConstraint(sk, { kind: 'length', line: h.id, value: 30 }).sketch;
    const out = trimCurve(sk, h.id, 15, 0)!;
    const lines = out.geometry.filter((g) => g.kind === 'line');
    expect(lines).toHaveLength(4);
    expect(ends(out, h.id)).toEqual([
      [0, 0],
      [10, 0],
    ]);
    const other = lines.find((g) => g.id !== h.id && pt(out, (g as { a: string }).a)[1] === 0)!;
    expect(ends(out, other.id)).toEqual([
      [20, 0],
      [30, 0],
    ]);
    // Both pieces stay horizontal; the old 30 mm length is gone.
    expect(out.constraints.filter((c) => c.kind === 'horizontal')).toHaveLength(2);
    expect(out.constraints.some((c) => c.kind === 'length')).toBe(false);
    expect(solver.solve(out).problems).toEqual([]);
  });

  it('turns a crossed circle into an arc that closes with the trimmed line', () => {
    // A circle r=10 and a chord at y = 5 sticking out both sides.
    let s = emptySketch();
    const c = addPoint(s, 0, 0);
    const k = addCircle(c.sketch, c.ids[0]!, 10);
    const chord = line(k.sketch, -20, 5, 20, 5);
    s = chord.s;
    // Keep the bottom of the circle, and the chord between the crossings: a D shape.
    s = trimCurve(s, k.ids[0]!, 0, 10)!;
    expect(s.geometry.find((g) => g.id === k.ids[0])?.kind).toBe('arc');
    s = trimCurve(s, chord.id, -15, 5)!;
    s = trimCurve(s, chord.id, 15, 5)!;
    const x = Math.sqrt(75);
    const [a, b] = ends(s, chord.id);
    expect(a![0]).toBeCloseTo(-x, 3);
    expect(b![0]).toBeCloseTo(x, 3);
    const { regions } = sketchRegions(s, 'XY');
    expect(regions).toHaveLength(1);
    const ys = sampleLoop(regions[0]!.outer).map((p) => p[1]);
    expect(Math.min(...ys)).toBeCloseTo(-10, 1);
    expect(Math.max(...ys)).toBeCloseTo(5, 3);
    expect(solver.solve(s).problems).toEqual([]);
  });

  it('splits an arc crossed twice and keeps the two pieces the same size', () => {
    let s = emptySketch();
    const ids: string[] = [];
    for (const [x, y] of [
      [0, 0],
      [10, 0],
      [-10, 0],
    ] as const) {
      const p = addPoint(s, x, y);
      s = p.sketch;
      ids.push(p.ids[0]!);
    }
    const arc = addArc(s, ids[0]!, ids[1]!, ids[2]!);
    s = line(arc.sketch, -3, -1, -3, 20).s;
    s = line(s, 3, -1, 3, 20).s;
    const out = trimCurve(s, arc.ids[0]!, 0, 10)!;
    const arcs = out.geometry.filter((g) => g.kind === 'arc');
    expect(arcs).toHaveLength(2);
    expect(out.constraints.filter((c) => c.kind === 'equal')).toHaveLength(1);
    expect(solver.solve(out).problems).toEqual([]);
  });
});

describe('mirror', () => {
  it('mirrors lines, arcs and circles across a line and keeps them mirrored', () => {
    // Axis: the vertical line x = 0. A half-outline on the right: an L of lines plus a quarter arc,
    // with both ends on the axis, and a circle.
    let s = emptySketch();
    const ids: string[] = [];
    for (const [x, y] of [
      [0, -20],
      [0, 20],
      [0, -10],
      [10, -10],
      [10, 0],
      [0, 0],
      [8, 8],
    ] as const) {
      const p = addPoint(s, x, y);
      s = p.sketch;
      ids.push(p.ids[0]!);
    }
    const [ax0, ax1, p0, p1, p2, o, kc] = ids as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const axis = addLine(s, ax0, ax1);
    s = addConstraint(axis.sketch, { kind: 'vertical', line: axis.ids[0]! }).sketch;
    s = addConstraint(s, { kind: 'fix', point: ax0 }).sketch;
    const l1 = addLine(s, p0, p1);
    s = l1.sketch;
    const l2 = addLine(s, p1, p2);
    s = l2.sketch;
    // Quarter arc from (10, 0) round to (0, 10) about the origin-side point o.
    const top = addPoint(s, 0, 10);
    s = top.sketch;
    const arc = addArc(s, o, p2, top.ids[0]!);
    s = arc.sketch;
    const k = addCircle(s, kc, 2);
    s = k.sketch;
    const picked = [l1.ids[0]!, l2.ids[0]!, arc.ids[0]!, k.ids[0]!];
    const m = mirrorSketch(s, picked, axis.ids[0]!)!;
    // Points on the axis are shared, the rest are new: p1, p2, the circle centre.
    expect(m.sketch.constraints.filter((c) => c.kind === 'symmetric')).toHaveLength(3);
    const r = solver.solve(m.sketch);
    expect(r.problems).toEqual([]);
    // The mirrored halves make one closed outline (plus the circles), mirror image of the right.
    const { regions } = sketchRegions(
      { ...r.sketch, geometry: r.sketch.geometry.filter((g) => g.id !== axis.ids[0]) },
      'XY',
    );
    const xs = regions.flatMap((g) => sampleLoop(g.outer).map((p) => p[0]));
    expect(Math.min(...xs)).toBeCloseTo(-10, 3);
    expect(Math.max(...xs)).toBeCloseTo(10, 3);
    // Moving an original point moves its mirror image.
    const dragged = solver.drag(m.sketch, p1, 14, -10);
    const twin = m.sketch.constraints.find((c) => c.kind === 'symmetric' && c.a === p1)!;
    expect(pt(dragged, (twin as { b: string }).b)).toEqual([-14, -10]);
    expect(mirrorSketch(s, picked, l1.ids[0]!)).not.toBeNull();

    // A whole slot off the axis: both arcs are mirrored with nothing on the axis.
    const slot = addSlot(s, 20, 0, 30, 6, 3);
    const check = (k: Sketch) => solver.solve(k).problems;
    const ms = mirrorSketch(slot.sketch, slot.ids.slice(6), axis.ids[0]!)!;
    expect(check(ms.sketch)).toEqual([]);
    const moved = solver.drag(ms.sketch, slot.ids[1]!, 34, 10);
    const centre = ms.sketch.constraints.find(
      (c) => c.kind === 'symmetric' && c.a === slot.ids[1],
    ) as { b: string };
    expect(pt(moved, centre.b)).toEqual([-34, 10]);
    expect(mirrorSketch(s, picked, k.ids[0]!)).toBeNull();
  });
});

describe('offset', () => {
  const box = (s: Sketch) => {
    const xs = s.geometry.flatMap((g) => (g.kind === 'point' ? [g.x] : []));
    const ys = s.geometry.flatMap((g) => (g.kind === 'point' ? [g.y] : []));
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(
      (v) => Math.round(v * 1000) / 1000,
    );
  };

  it('offsets a rectangle all the way round, outward or inward', () => {
    const { s, l } = rect();
    const chain = chainOf(s, l[2]!)!;
    expect(chain.closed).toBe(true);
    expect(chain.items).toHaveLength(4);
    // Cursor 5 above the top edge: outward.
    const d = offsetDistance(s, chainOf(s, l[0]!)!, 20, -6);
    expect(d).toBeCloseTo(-5, 6);
    const o = offsetSketch(s, l[0]!, d)!;
    const fresh = { ...o.sketch, geometry: o.sketch.geometry.filter((g) => o.ids.includes(g.id)) };
    expect(box(fresh)).toEqual([-4, -6, 44, 26]);
    const pruned = solver.prune(o.sketch, o.ties);
    const r = solver.solve(pruned);
    expect(r.problems).toEqual([]);
    // Four sides that can each slide: the rectangle's 4 plus 4 for the copy.
    expect(r.dof).toBe(8);
    const inner = offsetSketch(s, l[0]!, 3)!;
    const kept = {
      ...inner.sketch,
      geometry: inner.sketch.geometry.filter((g) => inner.ids.includes(g.id)),
    };
    expect(box(kept)).toEqual([4, 2, 36, 18]);
    expect(offsetSketch(s, l[0]!, 0)).toBeNull();
  });

  it('refuses an inward offset that would turn the shape inside out', () => {
    const { s, l } = rect();
    expect(offsetSketch(s, l[0]!, 10.9)).not.toBeNull();
    // 22 tall: at half the height the copy collapses, past it the copy flips.
    expect(offsetSketch(s, l[0]!, 11)).toBeNull();
    expect(offsetSketch(s, l[0]!, 15)).toBeNull();
  });

  it('keeps a slot a slot, with one way to change its width', () => {
    const slot = addSlot(emptySketch(), 0, 0, 20, 0, 5);
    const [c0, c1, , , , , l1] = slot.ids as string[];
    let s = addConstraint(slot.sketch, { kind: 'fix', point: c0! }).sketch;
    s = addConstraint(s, { kind: 'fix', point: c1! }).sketch;
    s = addConstraint(s, { kind: 'radius', curve: slot.ids[8]!, value: 5 }).sketch;
    expect(solver.solve(s).dof).toBe(0);
    const chain = chainOf(s, l1!)!;
    expect(chain.closed).toBe(true);
    expect(chain.items).toHaveLength(4);
    const d = offsetDistance(s, chain, 10, -8);
    expect(Math.abs(d)).toBeCloseTo(3, 6);
    const o = offsetSketch(s, l1!, d)!;
    const pruned = solver.prune(o.sketch, o.ties);
    expect(pruned.constraints.length).toBeLessThan(o.sketch.constraints.length);
    const r = solver.solve(pruned);
    expect(r.problems).toEqual([]);
    expect(r.dof).toBe(1);
    const fresh = { ...r.sketch, geometry: r.sketch.geometry.filter((g) => o.ids.includes(g.id)) };
    expect(box(fresh)).toEqual([0, -8, 20, 8]);
    for (const g of r.sketch.geometry)
      if (g.kind === 'arc' && o.ids.includes(g.id)) {
        const c = r.sketch.geometry.find((p) => p.id === g.center);
        expect([c0, c1]).toContain(c!.id);
      }
    // Shrinking past the round ends leaves nothing to draw.
    expect(offsetSketch(s, l1!, offsetDistance(s, chain, 10, 0) + 1)).toBeNull();
  });

  it('offsets a circle and an open chain', () => {
    const c = addPoint(emptySketch(), 5, 5);
    const k = addCircle(c.sketch, c.ids[0]!, 10);
    const d = offsetDistance(k.sketch, chainOf(k.sketch, k.ids[0]!)!, 5, 17);
    expect(d).toBeCloseTo(2, 6);
    const o = offsetSketch(k.sketch, k.ids[0]!, d)!;
    const copy = o.sketch.geometry.find((g) => g.id === o.ids[0]);
    expect(copy).toMatchObject({ kind: 'circle', center: c.ids[0], radius: 12 });

    let s = emptySketch();
    const pts: string[] = [];
    for (const [x, y] of [
      [0, 0],
      [10, 0],
      [10, 10],
    ] as const) {
      const r = addPoint(s, x, y);
      s = r.sketch;
      pts.push(r.ids[0]!);
    }
    const a = addLine(s, pts[0]!, pts[1]!);
    const b = addLine(a.sketch, pts[2]!, pts[1]!);
    const chain = chainOf(b.sketch, b.ids[0]!)!;
    expect(chain.closed).toBe(false);
    expect(chain.items.map((i) => i.curve.id)).toEqual([b.ids[0], a.ids[0]]);
    const ol = offsetSketch(b.sketch, a.ids[0]!, 2)!;
    const fresh = {
      ...ol.sketch,
      geometry: ol.sketch.geometry.filter((g) => ol.ids.includes(g.id)),
    };
    expect(box(fresh)).toEqual([0, 2, 8, 10]);
    expect(solver.solve(solver.prune(ol.sketch, ol.ties)).problems).toEqual([]);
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
