import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  CommandError,
  Rebuilder,
  createDocument,
  extrude,
  fillet,
  importStep,
  readSpcad,
  rectangleSketch,
  writeSpcad,
} from './index.js';

describe('STEP import', () => {
  let geometry: GeometryClient;
  let step: string;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
    // A 40 × 20 × 10 block, written out as STEP.
    const bus = new CommandBus(createDocument('Block'));
    const s = rectangleSketch(bus.doc, 'XY', 40, 20);
    bus.execute({ type: 'feature.add', feature: s });
    bus.execute({ type: 'feature.add', feature: extrude(bus.doc, s, 10) });
    const r = await new Rebuilder(geometry).rebuild(bus.doc);
    const file = await geometry.request({ op: 'export', shape: r.body!.shape, format: 'step' });
    step = new TextDecoder().decode(file.data);
  });

  it('builds a base body from the file, turns it, and undoes', async () => {
    const bus = new CommandBus(createDocument());
    const f = importStep(bus.doc, 'block.step', step);
    expect(f.name).toBe('block');
    bus.execute({ type: 'feature.add', feature: f });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeCloseTo(8000, 2);
    expect(r.body!.measure.bbox.max[2] - r.body!.measure.bbox.min[2]).toBeCloseTo(10, 4);
    expect(r.body!.mesh.faceNames.every((n) => n.startsWith(`${f.id}/face:`))).toBe(true);

    bus.execute({ type: 'feature.update', id: f.id, params: { up: 'Y' } });
    r = await rb.rebuild(bus.doc);
    expect(r.body!.measure.bbox.max[2] - r.body!.measure.bbox.min[2]).toBeCloseTo(20, 4);
    bus.undo();
    r = await rb.rebuild(bus.doc);
    expect(r.body!.measure.bbox.max[2] - r.body!.measure.bbox.min[2]).toBeCloseTo(10, 4);
    bus.undo();
    expect(bus.doc.part.features).toHaveLength(0);
  });

  it('takes later features on its named edges, and survives saving', async () => {
    const bus = new CommandBus(createDocument());
    const f = importStep(bus.doc, 'block.stp', step);
    bus.execute({ type: 'feature.add', feature: f });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    const edges = r.body!.mesh.edgeNames.slice(0, 4);
    const round = { ...fillet(bus.doc, 1), edges: { kind: 'names' as const, names: edges } };
    bus.execute({ type: 'feature.add', feature: round });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(round.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeLessThan(8000);

    const back = readSpcad(writeSpcad(bus.doc)).doc;
    const again = await new Rebuilder(geometry).rebuild(back);
    expect(again.status.get(round.id)).toEqual({ state: 'ok' });
    expect(again.body!.measure.volume).toBeCloseTo(r.body!.measure.volume, 4);
  });

  it('refuses a file that is not STEP, and explains one that will not read', async () => {
    const bus = new CommandBus(createDocument());
    expect(() =>
      bus.execute({ type: 'feature.add', feature: importStep(bus.doc, 'x.step', 'solid cube') }),
    ).toThrow(CommandError);
    const broken = importStep(bus.doc, 'broken.step', 'ISO-10303-21;\nHEADER;\nnot really\n');
    bus.execute({ type: 'feature.add', feature: broken });
    const r = await new Rebuilder(geometry).rebuild(bus.doc);
    expect(r.status.get(broken.id)).toMatchObject({
      state: 'error',
      message: expect.stringMatching(/broken\.step (could not be read|has surfaces but no solids)/),
    });
  });
});
