import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  Rebuilder,
  createDocument,
  extrude,
  fillet,
  rectangleSketch,
  shell,
} from './index.js';

describe('forgiving shell', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });

  it('leaves out rounds thinner than the wall, and says so', async () => {
    const bus = new CommandBus(createDocument('Box'));
    const s = rectangleSketch(bus.doc, 'XY', 40, 20);
    bus.execute({ type: 'feature.add', feature: s });
    const ex = extrude(bus.doc, s, 10);
    bus.execute({ type: 'feature.add', feature: ex });
    const round = fillet(bus.doc, 1);
    bus.execute({ type: 'feature.add', feature: round });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    const top = r.body!.mesh.faceNames.find((n) => n.startsWith(`${ex.id}/end`))!;
    const sh = { ...shell(bus.doc, 2), faces: [top] };
    bus.execute({ type: 'feature.add', feature: sh });
    r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect(r.status.get(sh.id)).toEqual({
      state: 'ok',
      note: expect.stringMatching(/^Left out \d+ rounds thinner than the wall \(Fillet 1\)\.$/),
    });
    // A hollow box with sharp edges: 8000 less the 36 × 16 × 8 inside.
    expect(r.body!.measure.volume).toBeCloseTo(8000 - 36 * 16 * 8, 1);

    // Rounds as thick as the wall are kept, and nothing is left out.
    bus.execute({ type: 'feature.update', id: round.id, params: { radius: 3 } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(sh.id)).toEqual({ state: 'ok' });
  });
});
