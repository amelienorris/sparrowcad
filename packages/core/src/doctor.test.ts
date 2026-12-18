import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  Rebuilder,
  addCircle,
  addLine,
  addPoint,
  closeGaps,
  createDocument,
  cut,
  emptySketch,
  extrude,
  fillet,
  findRepairs,
  rectangleSketch,
  sketch,
  tidy,
  floorTidy,
  type Sketch,
} from './index.js';

/** A 40×20 outline whose last corner misses by half a millimetre. */
function openOutline(): Sketch {
  let s = emptySketch();
  const ids: string[] = [];
  for (const [x, y] of [
    [0, 0],
    [40, 0],
    [40, 20],
    [0, 20],
    [0.5, 0.5],
  ] as const) {
    const a = addPoint(s, x, y);
    s = a.sketch;
    ids.push(a.ids[0]!);
  }
  for (let i = 0; i < 4; i++) s = addLine(s, ids[i]!, ids[i + 1]!).sketch;
  return s;
}

describe('fix my model', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });

  it('rounds suggested values the way people type them', () => {
    expect(tidy(4.5)).toBe(4.5);
    expect(tidy(7.5)).toBe(7.5);
    expect(tidy(0.123)).toBe(0.12);
    expect(tidy(23.7)).toBe(24);
    expect(tidy(0.01)).toBe(0.1);
    expect(tidy(1.875)).toBe(1.9);
    // Sizes that built are rounded down, never up.
    expect(floorTidy(4.96)).toBe(4.9);
    expect(floorTidy(0.237)).toBe(0.23);
    expect(floorTidy(123)).toBe(120);
  });

  it('joins loose ends that nearly meet, and leaves far ones', () => {
    const closed = closeGaps(openOutline())!;
    expect(closed.joined).toBe(1);
    expect(closed.sketch.geometry.filter((g) => g.kind === 'point')).toHaveLength(4);
    expect(closeGaps(closed.sketch)).toBeNull();
    // An L of two lines: the ends are 40 mm apart, too far to guess.
    let s = emptySketch();
    const pts = [
      [0, 0],
      [40, 0],
      [40, 40],
    ].map(([x, y]) => {
      const a = addPoint(s, x!, y!);
      s = a.sketch;
      return a.ids[0]!;
    });
    s = addLine(s, pts[0]!, pts[1]!).sketch;
    s = addLine(s, pts[1]!, pts[2]!).sketch;
    expect(closeGaps(s)).toBeNull();
  });

  it('offers a smaller fillet that it has checked builds', async () => {
    const bus = new CommandBus(createDocument('Block'));
    const s = rectangleSketch(bus.doc, 'XY', 40, 20);
    bus.execute({ type: 'feature.add', feature: s });
    bus.execute({ type: 'feature.add', feature: extrude(bus.doc, s, 10) });
    const f = fillet(bus.doc, 30);
    bus.execute({ type: 'feature.add', feature: f });
    const rebuilder = new Rebuilder(geometry);
    const r = await rebuilder.rebuild(bus.doc);
    const repairs = await findRepairs(bus.doc, rebuilder, r);
    expect(repairs.length).toBeGreaterThan(0);
    expect(repairs[0]).toMatchObject({ feature: f.id, label: 'Use 4.9 mm', clean: true });
    expect(repairs.some((x) => x.label.startsWith('Turn off'))).toBe(false);
    bus.execute(repairs[0]!.commands, { label: `Fix: ${repairs[0]!.label}` });
    expect((await rebuilder.rebuild(bus.doc)).failed).toBeNull();
    bus.undo();
    expect((await rebuilder.rebuild(bus.doc)).failed).toBe(f.id);
  });

  it('names the edges a fillet fails on and offers to leave them out', async () => {
    const bus = new CommandBus(createDocument('Post'));
    const s = rectangleSketch(bus.doc, 'XY', 40, 20);
    bus.execute({ type: 'feature.add', feature: s });
    const base = extrude(bus.doc, s, 10);
    bus.execute({ type: 'feature.add', feature: base });
    // A thin 2 × 2 post: a 3 mm round fits the base but not the post.
    const post = rectangleSketch(bus.doc, 'XY', 2, 2);
    bus.execute({ type: 'feature.add', feature: post });
    const tall = extrude(bus.doc, post, 30);
    bus.execute({ type: 'feature.add', feature: tall });
    const rebuilder = new Rebuilder(geometry);
    const plain = await rebuilder.rebuild(bus.doc);
    const onPost = (n: string) => n.split('|').every((p) => p.startsWith(`${tall.id}/side:`));
    const onBase = (n: string) => n.split('|').every((p) => p.startsWith(`${base.id}/`));
    const names = plain.body!.mesh.edgeNames.filter((n) => onPost(n) || onBase(n));
    const f = { ...fillet(bus.doc, 3), edges: { kind: 'names' as const, names } };
    bus.execute({ type: 'feature.add', feature: f });
    const r = await rebuilder.rebuild(bus.doc);
    const st = r.status.get(f.id);
    expect(st).toMatchObject({
      state: 'error',
      message: '4 edges can\u2019t take a 3 mm round.',
      hint: expect.stringMatching(/^Use .* mm or less, or leave them out\. Marked in red\.$/),
    });
    // Only the post's upright edges are blamed.
    const blamed = st?.state === 'error' ? st.edges! : [];
    expect(blamed).toHaveLength(4);
    expect(blamed.every(onPost)).toBe(true);

    const repairs = await findRepairs(bus.doc, rebuilder, r);
    const leave = repairs.find((x) => x.label === 'Leave out those 4 edges')!;
    expect(leave).toMatchObject({ clean: true });
    bus.execute(leave.commands);
    expect((await rebuilder.rebuild(bus.doc)).failed).toBeNull();
    expect(bus.doc.part.features.find((x) => x.id === f.id)).toMatchObject({
      radius: 3,
      edges: { names: names.filter((n) => !onPost(n)) },
    });
  });

  it('closes a sketch gap so the extrude builds', async () => {
    const bus = new CommandBus(createDocument('Open'));
    const s = { ...sketch(bus.doc, 'XY'), sketch: openOutline() };
    bus.execute({ type: 'feature.add', feature: s });
    const ex = extrude(bus.doc, s, 5);
    bus.execute({ type: 'feature.add', feature: ex });
    const rebuilder = new Rebuilder(geometry);
    const r = await rebuilder.rebuild(bus.doc);
    expect(r.failed).toBe(ex.id);
    const repairs = await findRepairs(bus.doc, rebuilder, r);
    expect(repairs[0]!.label).toBe('Close the gap in Sketch 1');
    bus.execute(repairs[0]!.commands);
    const fixed = await rebuilder.rebuild(bus.doc);
    expect(fixed.failed).toBeNull();
    expect(fixed.body!.measure.volume).toBeCloseTo(40 * 20 * 5, 0);
  });

  it('falls back to turning the feature off when nothing else works', async () => {
    const bus = new CommandBus(createDocument('Miss'));
    const s = rectangleSketch(bus.doc, 'XY', 40, 20);
    bus.execute({ type: 'feature.add', feature: s });
    bus.execute({ type: 'feature.add', feature: extrude(bus.doc, s, 10) });
    // A circle far away from the block: no direction or depth reaches it.
    let far = sketch(bus.doc, 'XY');
    const c = addPoint(far.sketch, 200, 200);
    far = { ...far, sketch: addCircle(c.sketch, c.ids[0]!, 3).sketch };
    bus.execute({ type: 'feature.add', feature: far });
    const k = cut(bus.doc, far, 5);
    bus.execute({ type: 'feature.add', feature: k });
    const rebuilder = new Rebuilder(geometry);
    const r = await rebuilder.rebuild(bus.doc);
    expect(r.failed).toBe(k.id);
    const repairs = await findRepairs(bus.doc, rebuilder, r);
    expect(repairs.map((x) => x.label)).toEqual([`Turn off ${k.name}`]);
    expect(repairs[0]!.clean).toBe(true);
  });

  it('has nothing to offer when the part builds', async () => {
    const bus = new CommandBus(createDocument('Fine'));
    const s = rectangleSketch(bus.doc, 'XY', 40, 20);
    bus.execute({ type: 'feature.add', feature: s });
    bus.execute({ type: 'feature.add', feature: extrude(bus.doc, s, 10) });
    const rebuilder = new Rebuilder(geometry);
    expect(await findRepairs(bus.doc, rebuilder, await rebuilder.rebuild(bus.doc))).toEqual([]);
  });
});
