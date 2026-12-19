import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  Rebuilder,
  createDocument,
  extrude,
  findRepairs,
  rectangleSketch,
} from './index.js';

describe('zero-thickness repair', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });

  it('catches blocks that touch only along an edge and offers a tiny gap', async () => {
    const bus = new CommandBus(createDocument('Steps'));
    const s = rectangleSketch(bus.doc, 'XY', 10, 10);
    bus.execute({ type: 'feature.add', feature: s });
    bus.execute({ type: 'feature.add', feature: extrude(bus.doc, s, 10) });
    // A second block on top, moved over by its width: it meets the first along one edge.
    const t0 = rectangleSketch(bus.doc, 'XY', 10, 10);
    const top = {
      ...t0,
      offset: 10,
      sketch: {
        ...t0.sketch,
        geometry: t0.sketch.geometry.map((g) => (g.kind === 'point' ? { ...g, x: g.x + 10 } : g)),
      },
    };
    bus.execute({ type: 'feature.add', feature: top });
    const ex = extrude(bus.doc, top, 10);
    bus.execute({ type: 'feature.add', feature: ex });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.failed).toBe(ex.id);
    expect(r.status.get(ex.id)).toMatchObject({
      state: 'error',
      message: 'This touches the part only along an edge, so it has no thickness there.',
      fix: { label: 'Leave a 0.01 mm gap', params: { gap: 0.01 } },
    });

    const repairs = await findRepairs(bus.doc, rb, r);
    const gap = repairs.find((x) => x.label === 'Leave a 0.01 mm gap')!;
    expect(gap).toMatchObject({ clean: true });
    bus.execute(gap.commands[0]!);
    r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect(r.body!.measure.thinEdges).toBe(0);
    // The top block lost 0.01 mm all round.
    expect(r.body!.measure.volume).toBeCloseTo(1000 + 9.98 ** 3, 1);
    bus.undo();
    expect((await rb.rebuild(bus.doc)).failed).toBe(ex.id);
    expect(() => bus.execute({ type: 'feature.update', id: ex.id, params: { gap: 2 } })).toThrow(
      /at most 1 mm/,
    );
  });
});
