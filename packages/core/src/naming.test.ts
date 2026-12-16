/**
 * Edit-then-rebuild regression suite for generated names.
 *
 * Each test picks edges by name, edits something upstream, rebuilds, and
 * checks that the fillet still lands on the same edges (by volume) or fails
 * with a message the user can act on.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import type { GeometryClient } from '@sparrowcad/protocol';
import {
  CommandBus,
  Rebuilder,
  addCircle,
  addLine,
  addPoint,
  createDocument,
  cut as cutFeature,
  extrude,
  fillet,
  sketch as emptySketchFeature,
  readSpcad,
  rectangleSketch,
  removeFromSketch,
  writeSpcad,
  type Sketch,
  type SketchFeature,
} from './index.js';

let client: GeometryClient;
beforeAll(async () => {
  ({ client } = await createNodeGeometryClient());
});

const R = 2;
/** Volume a fillet of radius R takes off a straight edge of length L. */
const cut = (L: number) => L * (1 - Math.PI / 4) * R * R;

async function part(w = 40, h = 20, depth = 10) {
  const bus = new CommandBus(createDocument());
  const sk = rectangleSketch(bus.doc, 'XY', w, h);
  bus.execute({ type: 'feature.add', feature: sk });
  const ex = extrude(bus.doc, sk, depth);
  bus.execute({ type: 'feature.add', feature: ex });
  const rb = new Rebuilder(client);
  const first = await rb.rebuild(bus.doc);
  const names = first.body!.mesh.edgeNames;
  const [bottom, right, top] = sk.sketch.geometry.filter((g) => g.kind === 'line').map((g) => g.id);
  /** The top edge above a sketch line. */
  const topEdge = (line: string) => {
    const found = names.find((n) => n === `${ex.id}/end:${capOf(n)}|${ex.id}/side:${line}`);
    if (!found) throw new Error(`no top edge for ${line} in ${names.join(', ')}`);
    return found;
  };
  const f = { ...fillet(bus.doc, R), edges: { kind: 'names' as const, names: [] as string[] } };
  f.edges.names = [topEdge(bottom!), topEdge(top!)];
  bus.execute({ type: 'feature.add', feature: f });
  return { bus, rb, sk, ex, f, lines: { bottom: bottom!, right: right!, top: top! } };
}

const capOf = (name: string) => /\/end:([^|]+)/.exec(name)?.[1] ?? '';

function sketchOf(bus: CommandBus, id: string): Sketch {
  return (bus.doc.part.features.find((f) => f.id === id) as SketchFeature).sketch;
}

/** Moves every rectangle corner to a new size, as solving a new dimension would. */
function resize(s: Sketch, w: number, h: number): Sketch {
  const pts = s.geometry.filter((g) => g.kind === 'point');
  const corners = [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ];
  return {
    ...s,
    geometry: s.geometry.map((g) => {
      const i = pts.indexOf(g as (typeof pts)[number]);
      return i >= 0 && i < 4 ? { ...g, x: corners[i]![0]!, y: corners[i]![1]! } : g;
    }),
    constraints: s.constraints.map((c) =>
      c.kind === 'length' ? { ...c, value: c.value > 25 || c.value === 40 ? w : h } : c,
    ),
  };
}

describe('generated names survive edits', () => {
  it('fillets the picked edges', async () => {
    const { bus, rb, f } = await part();
    const r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeCloseTo(8000 - 2 * cut(40), 3);
  });

  it('keeps them when a dimension changes', async () => {
    const { bus, rb, sk, f } = await part();
    bus.execute({ type: 'sketch.set', id: sk.id, sketch: resize(sketchOf(bus, sk.id), 60, 30) });
    const r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeCloseTo(60 * 30 * 10 - 2 * cut(60), 3);
  });

  it('keeps them when the depth or direction changes', async () => {
    const { bus, rb, ex, f } = await part();
    bus.execute({ type: 'feature.update', id: ex.id, params: { depth: 25 } });
    bus.execute({ type: 'feature.update', id: ex.id, params: { direction: 'symmetric' } });
    const r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeCloseTo(40 * 20 * 25 - 2 * cut(40), 3);
  });

  it('keeps them when a hole is added', async () => {
    const { bus, rb, sk, f } = await part();
    let s = sketchOf(bus, sk.id);
    const c = addPoint(s, 0, 0);
    s = addCircle(c.sketch, c.ids[0]!, 3).sketch;
    bus.execute({ type: 'sketch.set', id: sk.id, sketch: s });
    const r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeCloseTo(8000 - Math.PI * 90 - 2 * cut(40), 2);
  });

  it('keeps them when another body is joined on', async () => {
    const { bus, rb, f } = await part();
    // A second sketch and extrude that overlaps the right end.
    const sk2 = rectangleSketch(bus.doc, 'XY', 20, 10);
    sk2.sketch = resize(sk2.sketch, 20, 10);
    sk2.sketch.geometry = sk2.sketch.geometry.map((g) =>
      g.kind === 'point' ? { ...g, x: g.x + 25 } : g,
    );
    bus.execute({ type: 'feature.add', feature: sk2, index: 2 });
    bus.execute({ type: 'feature.add', feature: extrude(bus.doc, sk2, 10), index: 3 });
    const r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toEqual({ state: 'ok' });
    // 8000 + the 15 x 10 x 10 that sticks out, minus both 40 mm top edges.
    expect(r.body!.measure.volume).toBeCloseTo(8000 + 1500 - 2 * cut(40), 2);
  });

  it('keeps them when a hole is cut in front of them', async () => {
    const { bus, rb, f } = await part();
    const hole = emptySketchFeature(bus.doc, 'XY');
    const p = addPoint(hole.sketch, 0, 0);
    hole.sketch = addCircle(p.sketch, p.ids[0]!, 3).sketch;
    bus.execute({ type: 'feature.add', feature: hole, index: 2 });
    bus.execute({ type: 'feature.add', feature: cutFeature(bus.doc, hole, 10), index: 3 });
    const r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeCloseTo(8000 - Math.PI * 90 - 2 * cut(40), 2);
  });

  it('rounds the rim of a cut and keeps it when the hole grows', async () => {
    const bus = new CommandBus(createDocument());
    const sk = rectangleSketch(bus.doc, 'XY', 40, 20);
    bus.execute({ type: 'feature.add', feature: sk });
    bus.execute({ type: 'feature.add', feature: extrude(bus.doc, sk, 10) });
    const hole = emptySketchFeature(bus.doc, 'XY');
    const p = addPoint(hole.sketch, 0, 0);
    hole.sketch = addCircle(p.sketch, p.ids[0]!, 3).sketch;
    bus.execute({ type: 'feature.add', feature: hole });
    const c = cutFeature(bus.doc, hole, 10);
    bus.execute({ type: 'feature.add', feature: c });
    const rb = new Rebuilder(client);
    const plain = await rb.rebuild(bus.doc);
    const rim = plain.body!.mesh.edgeNames.filter(
      (n) => n.includes(`${c.id}/side:`) && n.includes('/end:'),
    );
    expect(rim).toHaveLength(1);
    const f = { ...fillet(bus.doc, 1), edges: { kind: 'names' as const, names: rim } };
    bus.execute({ type: 'feature.add', feature: f });
    const rounded = await rb.rebuild(bus.doc);
    expect(rounded.status.get(f.id)).toEqual({ state: 'ok' });
    expect(rounded.body!.measure.volume).toBeLessThan(plain.body!.measure.volume);

    const grown = sketchOf(bus, hole.id);
    bus.execute({
      type: 'sketch.set',
      id: hole.id,
      sketch: {
        ...grown,
        geometry: grown.geometry.map((g) => (g.kind === 'circle' ? { ...g, radius: 5 } : g)),
      },
    });
    const r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeLessThan(8000 - Math.PI * 25 * 10);
  });

  it('explains a deleted edge and offers to skip it', async () => {
    const { bus, rb, sk, f, lines } = await part();
    // Replace the top line with two lines meeting at a new point: its edge is gone.
    let s = sketchOf(bus, sk.id);
    const line = s.geometry.find((g) => g.id === lines.top)!;
    if (line.kind !== 'line') throw new Error('expected a line');
    const { a, b } = line;
    s = removeFromSketch(s, [lines.top]);
    const m = addPoint(s, 0, 10);
    s = addLine(m.sketch, a, m.ids[0]!).sketch;
    s = addLine(s, m.ids[0]!, b).sketch;
    bus.execute({ type: 'sketch.set', id: sk.id, sketch: s });
    const r = await rb.rebuild(bus.doc);
    const st = r.status.get(f.id);
    expect(st).toMatchObject({ state: 'error', message: '1 picked edge is gone.' });
    if (st?.state !== 'error' || !st.fix) throw new Error('expected a fix');
    bus.execute({ type: 'feature.update', id: f.id, params: st.fix.params });
    const fixed = await rb.rebuild(bus.doc);
    expect(fixed.status.get(f.id)).toEqual({ state: 'ok' });
    expect(fixed.body!.measure.volume).toBeCloseTo(8000 - cut(40), 3);
  });

  it('undoes an edge pick', async () => {
    const { bus, rb, f } = await part();
    const before = (await rb.rebuild(bus.doc)).body!.measure.volume;
    bus.execute({ type: 'feature.update', id: f.id, params: { edges: { kind: 'all' } } });
    const all = (await rb.rebuild(bus.doc)).body!.measure.volume;
    expect(all).toBeLessThan(before);
    bus.undo();
    expect((await rb.rebuild(bus.doc)).body!.measure.volume).toBeCloseTo(before, 6);
  });

  it('survives save and open', async () => {
    const { bus, rb } = await part();
    const a = await rb.rebuild(bus.doc);
    const { doc } = readSpcad(writeSpcad(bus.doc));
    const b = await new Rebuilder(client).rebuild(doc);
    expect(b.body!.measure.volume).toBeCloseTo(a.body!.measure.volume, 6);
    expect([...b.body!.mesh.edgeNames].sort()).toEqual([...a.body!.mesh.edgeNames].sort());
  });

  it('shows the body a fillet starts from', async () => {
    const { bus, rb, f } = await part();
    const r = await rb.rebuild(bus.doc);
    const mesh = await rb.mesh(r.before.get(f.id)!);
    expect(mesh.edgeNames).toHaveLength(12);
    expect(f.edges.names.every((n) => mesh.edgeNames.includes(n))).toBe(true);
  });
});
