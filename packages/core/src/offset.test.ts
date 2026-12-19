import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  Rebuilder,
  createDocument,
  extrude,
  fillet,
  offsetFace,
  rectangleSketch,
} from './index.js';

describe('offset face', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });

  it('moves a face out and in, keeps its name, and explains a move too far', async () => {
    const bus = new CommandBus(createDocument('Block'));
    const s = rectangleSketch(bus.doc, 'XY', 40, 20);
    bus.execute({ type: 'feature.add', feature: s });
    const ex = extrude(bus.doc, s, 10);
    bus.execute({ type: 'feature.add', feature: ex });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    const top = r.body!.mesh.faceNames.find((n) => n.startsWith(`${ex.id}/end`))!;
    expect(top).toBeDefined();

    const f = offsetFace(bus.doc, 3);
    expect(f).toMatchObject({ name: 'Offset face 1', faces: [] });
    bus.execute({ type: 'feature.add', feature: f });
    r = await rb.rebuild(bus.doc);
    // Waiting for faces: nothing breaks.
    expect(r.status.get(f.id)).toMatchObject({
      state: 'skipped',
      message: 'Pick the faces to move.',
    });

    bus.execute({ type: 'feature.update', id: f.id, params: { faces: [top] } });
    r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect(r.body!.measure.volume).toBeCloseTo(8000 * 1.3, 3);
    expect(r.body!.measure.bbox.max[2]).toBeCloseTo(13, 6);
    expect(r.body!.mesh.faceNames).toContain(top);

    // Later features still find the moved face's edges.
    bus.execute({ type: 'feature.add', feature: fillet(bus.doc, 1) });
    r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    bus.undo();

    bus.execute({ type: 'feature.update', id: f.id, params: { distance: -2 } });
    r = await rb.rebuild(bus.doc);
    expect(r.body!.measure.volume).toBeCloseTo(8000 * 0.8, 3);

    bus.execute({ type: 'feature.update', id: f.id, params: { distance: -12 } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toMatchObject({
      state: 'error',
      message: 'This face can’t move 12 mm.',
    });
    bus.undo();
    bus.undo();
    r = await rb.rebuild(bus.doc);
    expect(r.body!.measure.volume).toBeCloseTo(8000 * 1.3, 3);
    expect(() =>
      bus.execute({ type: 'feature.update', id: f.id, params: { distance: 0 } }),
    ).toThrow(/other than 0/);
  });
});
