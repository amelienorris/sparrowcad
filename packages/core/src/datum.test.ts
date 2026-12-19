import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  Rebuilder,
  addCircle,
  addLine,
  addPoint,
  createDocument,
  extrude,
  hole,
  pattern,
  revolve,
  sketch,
  type SketchFeature,
} from './index.js';

/** A round disc, 20 mm radius and 10 mm thick, on the top plane. */
function disc() {
  const bus = new CommandBus(createDocument('Disc'));
  const f = sketch(bus.doc, 'XY');
  const c = addPoint(f.sketch, 0, 0);
  const s: SketchFeature = { ...f, sketch: addCircle(c.sketch, c.ids[0]!, 20).sketch };
  bus.execute({ type: 'feature.add', feature: s });
  bus.execute({ type: 'feature.add', feature: extrude(bus.doc, s, 10) });
  return bus;
}

describe('datum axes', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });

  it('patterns side holes round the Z axis', async () => {
    const bus = disc();
    const rb = new Rebuilder(geometry);
    const base = (await rb.rebuild(bus.doc)).body!.measure.volume;
    // One blind hole into the side, drawn on the front plane.
    const f = sketch(bus.doc, 'XZ');
    const s: SketchFeature = { ...f, sketch: addPoint(f.sketch, 0, 5).sketch };
    bus.execute({ type: 'feature.add', feature: s });
    const h = { ...hole(bus.doc, s), diameter: 4, depth: 8, through: false };
    bus.execute({ type: 'feature.add', feature: h });
    const one = (await rb.rebuild(bus.doc)).body!.measure.volume;
    const each = base - one;
    expect(each).toBeGreaterThan(40);

    const p = { ...pattern(bus.doc, [h]), kind: 'circular' as const, count: 6, axis: 'Z' as const };
    bus.execute({ type: 'feature.add', feature: p });
    const r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect(r.body!.measure.volume).toBeCloseTo(base - 6 * each, 2);
    // The copies went round, not into the same hole: four hole bottoms.
    const bottoms = r.body!.mesh.faceNames.filter((n) => n.includes('/side:bottom'));
    expect(bottoms).toHaveLength(6);

    // Round the sketch origin instead, the copies all turn about the front
    // plane's normal and land in the first hole.
    bus.execute({ type: 'feature.update', id: p.id, params: { axis: undefined } });
    expect((await rb.rebuild(bus.doc)).body!.measure.volume).toBeCloseTo(one, 2);
    bus.undo();
    expect((await rb.rebuild(bus.doc)).body!.measure.volume).toBeCloseTo(base - 6 * each, 2);
    expect(() =>
      bus.execute({ type: 'feature.update', id: p.id, params: { axis: 'W' as never } }),
    ).toThrow(/X, Y or Z/);
  });

  it('revolves round a datum axis in the sketch plane, and explains one that is not', async () => {
    const bus = new CommandBus(createDocument('Ring'));
    let f = sketch(bus.doc, 'XZ');
    // A 5 × 10 rectangle from x 10 to 15: a ring round Z.
    const ids: string[] = [];
    for (const [x, y] of [
      [10, 0],
      [15, 0],
      [15, 10],
      [10, 10],
    ] as const) {
      const a = addPoint(f.sketch, x, y);
      f = { ...f, sketch: a.sketch };
      ids.push(a.ids[0]!);
    }
    for (let i = 0; i < 4; i++)
      f = { ...f, sketch: addLine(f.sketch, ids[i]!, ids[(i + 1) % 4]!).sketch };
    bus.execute({ type: 'feature.add', feature: f });
    const rv = { ...revolve(bus.doc, f), axis: { kind: 'datum' as const, axis: 'Z' as const } };
    bus.execute({ type: 'feature.add', feature: rv });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect(r.body!.measure.volume).toBeCloseTo(Math.PI * (15 ** 2 - 10 ** 2) * 10, 1);
    bus.execute({
      type: 'feature.update',
      id: rv.id,
      params: { axis: { kind: 'datum', axis: 'Y' } },
    });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(rv.id)).toMatchObject({
      state: 'error',
      message: `The Y axis is not in ${f.name}'s plane.`,
    });
  });
});
