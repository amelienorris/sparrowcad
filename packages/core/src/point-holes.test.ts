import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  Rebuilder,
  createDocument,
  extrude,
  holeOnPoints,
  pattern,
  pointCandidates,
  pointOnBody,
  rectangleSketch,
} from './index.js';

describe('holes on picked points', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });

  it('drills at edge middles and corners, from where the points lie', async () => {
    const bus = new CommandBus(createDocument('Plate'));
    const s = rectangleSketch(bus.doc, 'XY', 40, 20);
    bus.execute({ type: 'feature.add', feature: s });
    const ex = extrude(bus.doc, s, 10);
    bus.execute({ type: 'feature.add', feature: ex });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    const mesh = r.body!.mesh;

    // A box has 8 corners and 12 edge middles to pick from.
    const spots = pointCandidates(mesh);
    expect(spots.filter((p) => p.ref.at !== 'mid')).toHaveLength(8);
    expect(spots.filter((p) => p.ref.at === 'mid')).toHaveLength(12);
    // The middle of a long top edge.
    const mid = spots.find(
      (p) => p.ref.at === 'mid' && Math.abs(p.at[2] - 10) < 1e-6 && Math.abs(p.at[0]) < 1e-6,
    )!;
    expect(mid).toBeDefined();

    const h = holeOnPoints(bus.doc);
    bus.execute({ type: 'feature.add', feature: h });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(h.id)).toEqual({ state: 'skipped', message: 'Pick the points to drill.' });

    bus.execute({
      type: 'feature.update',
      id: h.id,
      params: { at: { plane: 'XY', points: [mid.ref] }, through: false, depth: 4 },
    });
    r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    // Half a ⌀5.5 hole, 4 mm deep, on the edge.
    const half = (Math.PI * 2.75 ** 2 * 4) / 2;
    expect(r.body!.measure.volume).toBeCloseTo(8000 - half, 0);
    expect(pointOnBody(r.body!.mesh, { edge: 'nope', at: 'mid' })).toBeNull();

    bus.execute({
      type: 'feature.update',
      id: h.id,
      params: { at: { plane: 'XY', points: [{ edge: 'gone|edge', at: 'start' }] } },
    });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(h.id)).toMatchObject({
      state: 'error',
      message: '1 picked point is gone.',
    });
    bus.undo();
    bus.undo();
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(h.id)).toMatchObject({ state: 'skipped' });

    // Picked-point holes have no sketch to move, so patterns refuse them.
    expect(() => bus.execute({ type: 'feature.add', feature: pattern(bus.doc, [h]) })).toThrow(
      /picked points/,
    );
    expect(() =>
      bus.execute({
        type: 'feature.update',
        id: h.id,
        params: { at: { plane: 'XY', points: [{ edge: 'a', at: 'top' as never }] } },
      }),
    ).toThrow(/Points are picked/);
  });
});
