import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  Rebuilder,
  createDocument,
  extrude,
  fillet,
  mirrorPart,
  mirroredPart,
  rectangleSketch,
} from './index.js';

/** A 40 × 20 × 10 block with a separate 10 × 10 × 30 post: not symmetric about any plane. */
function part() {
  const bus = new CommandBus(createDocument('Bracket'));
  const s = rectangleSketch(bus.doc, 'XY', 40, 20);
  bus.execute({ type: 'feature.add', feature: s });
  bus.execute({ type: 'feature.add', feature: extrude(bus.doc, s, 10) });
  const post = rectangleSketch(bus.doc, 'XY', 10, 10);
  bus.execute({ type: 'feature.add', feature: post });
  bus.execute({ type: 'feature.add', feature: { ...extrude(bus.doc, post, 30), merge: false } });
  return bus;
}

describe('mirror part', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });

  it('turns the part into its opposite hand and back on undo', async () => {
    const bus = part();
    const rb = new Rebuilder(geometry);
    const before = await rb.rebuild(bus.doc);
    const f = mirrorPart(bus.doc);
    expect(f).toMatchObject({ name: 'Mirror part 1', plane: 'YZ' });
    bus.execute({ type: 'feature.add', feature: f });
    let r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    const [lo, hi] = [before.body!.measure.bbox, r.body!.measure.bbox];
    expect(r.body!.measure.volume).toBeCloseTo(before.body!.measure.volume, 3);
    expect(hi.min[0]).toBeCloseTo(-lo.max[0], 6);
    expect(hi.max[0]).toBeCloseTo(-lo.min[0], 6);
    expect(hi.min[1]).toBeCloseTo(lo.min[1], 6);
    // Bodies and their names come through, so later features can pick them.
    expect(r.bodies.map((b) => b.id)).toEqual(before.bodies.map((b) => b.id));
    expect([...r.body!.mesh.faceNames].sort()).toEqual([...before.body!.mesh.faceNames].sort());
    bus.execute({ type: 'feature.add', feature: fillet(bus.doc, 1) });
    r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    bus.undo();

    bus.execute({ type: 'feature.update', id: f.id, params: { plane: 'XY' } });
    r = await rb.rebuild(bus.doc);
    expect(r.body!.measure.bbox.min[2]).toBeCloseTo(-30, 6);
    expect(() =>
      bus.execute({ type: 'feature.update', id: f.id, params: { plane: 'AB' as never } }),
    ).toThrow(/top, front or right/);
    bus.undo();
    bus.undo();
    r = await rb.rebuild(bus.doc);
    expect(r.body!.measure.bbox.min[0]).toBeCloseTo(lo.min[0], 6);
  });

  it('copies the part as a new mirrored part', () => {
    const bus = part();
    bus.execute({ type: 'part.rollback', position: 2 });
    const copy = mirroredPart(bus.doc);
    expect(copy.id).not.toBe(bus.doc.id);
    expect(copy.name).toBe('Bracket mirrored');
    expect(copy.part.rollback).toBeNull();
    expect(copy.part.features.map((f) => f.type)).toEqual(['sketch', 'extrude', 'mirrorPart']);
    expect(bus.doc.part.features).toHaveLength(4);
  });
});
