import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  Rebuilder,
  createDocument,
  cut,
  extrude,
  fillet,
  rectangleSketch,
} from './index.js';

/** A 40 × 20 × 10 block. */
function block() {
  const bus = new CommandBus(createDocument('Block'));
  const s = rectangleSketch(bus.doc, 'XY', 40, 20);
  bus.execute({ type: 'feature.add', feature: s });
  bus.execute({ type: 'feature.add', feature: extrude(bus.doc, s, 10) });
  return bus;
}

describe('multi-body parts', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });

  it('keeps an extrude as its own body when merge is off', async () => {
    const bus = block();
    const post = rectangleSketch(bus.doc, 'XY', 10, 10);
    bus.execute({ type: 'feature.add', feature: post });
    const ex = { ...extrude(bus.doc, post, 30), merge: false };
    bus.execute({ type: 'feature.add', feature: ex });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    // Two bodies: the post's bottom 10 mm sits inside the block and is not merged away.
    expect(r.body!.measure.volume).toBeCloseTo(8000 + 3000, 3);
    expect(r.body!.mesh.faceNames).toHaveLength(12);

    bus.execute({ type: 'feature.update', id: ex.id, params: { merge: true } });
    r = await rb.rebuild(bus.doc);
    expect(r.body!.measure.volume).toBeCloseTo(8000 + 2000, 3);
    bus.undo();
    expect((await rb.rebuild(bus.doc)).body!.measure.volume).toBeCloseTo(11000, 3);
    expect(() =>
      bus.execute({ type: 'feature.update', id: ex.id, params: { merge: 'no' as never } }),
    ).toThrow(/Merge/);

    // A cut goes through every body, and a fillet rounds them all.
    const hole = rectangleSketch(bus.doc, 'XY', 4, 4);
    bus.execute({ type: 'feature.add', feature: hole });
    bus.execute({
      type: 'feature.add',
      feature: { ...cut(bus.doc, hole, 40), direction: 'symmetric' },
    });
    r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect(r.body!.measure.volume).toBeCloseTo(11000 - 16 * 10 - 16 * 20, 3);
    bus.execute({ type: 'feature.add', feature: fillet(bus.doc, 0.5) });
    r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
  });

  it('keeps what a cut takes off as its own body', async () => {
    const bus = block();
    // A lid: the top 3 mm of the block, cut down from above.
    const top = { ...rectangleSketch(bus.doc, 'XY', 50, 30), offset: 10 };
    bus.execute({ type: 'feature.add', feature: top });
    const c = { ...cut(bus.doc, top, 3), direction: 'reverse' as const, keep: true };
    bus.execute({ type: 'feature.add', feature: c });
    const rb = new Rebuilder(geometry);
    const r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    // Nothing is lost: block and lid together.
    expect(r.body!.measure.volume).toBeCloseTo(8000, 3);
    // Two boxes: six faces each.
    expect(r.body!.mesh.faceNames).toHaveLength(12);
    bus.execute({ type: 'feature.update', id: c.id, params: { keep: false } });
    const plain = await rb.rebuild(bus.doc);
    expect(plain.body!.measure.volume).toBeCloseTo(40 * 20 * 7, 3);
  });

  it('merges new material only into the bodies it touches', async () => {
    const bus = block();
    // A separate block off to the side, then a bar that touches only it.
    const far = { ...rectangleSketch(bus.doc, 'XY', 10, 10), offset: 0 };
    const sk = far.sketch;
    const moved = {
      ...far,
      sketch: {
        ...sk,
        geometry: sk.geometry.map((g) => (g.kind === 'point' ? { ...g, x: g.x + 60 } : g)),
      },
    };
    bus.execute({ type: 'feature.add', feature: moved });
    bus.execute({ type: 'feature.add', feature: { ...extrude(bus.doc, moved, 10), merge: false } });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.body!.measure.solids).toBe(2);
    const bar = { ...moved, id: 'bar-sketch', name: 'Bar', offset: 10 };
    bus.execute({ type: 'feature.add', feature: bar });
    const barEx = extrude(bus.doc, bar, 5);
    bus.execute({ type: 'feature.add', feature: barEx });
    r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    // The bar joined the side block; the big block is still its own body.
    expect(r.body!.measure.solids).toBe(2);
    expect(r.body!.measure.volume).toBeCloseTo(8000 + 1000 + 500, 3);

    // A fillet on one picked edge of the side block leaves the big block alone.
    const edge =
      r.body!.mesh.edgeNames.find((n) => n.split('|').every((x) => x.startsWith(`${barEx.id}/`))) ??
      r.body!.mesh.edgeNames.find((n) => n.includes(barEx.id))!;
    const f = { ...fillet(bus.doc, 1), edges: { kind: 'names' as const, names: [edge] } };
    bus.execute({ type: 'feature.add', feature: f });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.solids).toBe(2);
    expect(r.body!.measure.volume).toBeLessThan(9500);
    bus.execute({
      type: 'feature.update',
      id: f.id,
      params: { edges: { kind: 'names', names: [edge, 'gone|nowhere'] } },
    });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toMatchObject({ message: '1 picked edge is gone.' });
  });
});
