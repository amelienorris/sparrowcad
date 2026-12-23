import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  Rebuilder,
  addCircle,
  addPoint,
  createDocument,
  cut,
  extrude,
  rectangleSketch,
  sketch as emptySketch,
} from './index.js';

describe('rebuild cache', () => {
  let geometry: GeometryClient;
  const ops: Record<string, number> = {};
  beforeAll(async () => {
    const { client } = await createNodeGeometryClient();
    // Counts the requests each rebuild sends.
    geometry = new Proxy(client, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver) as unknown;
        if (key === 'request')
          return (req: { op: string }) => {
            ops[req.op] = (ops[req.op] ?? 0) + 1;
            return client.request(req as Parameters<GeometryClient['request']>[0]);
          };
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  });

  it('keeps every shape of a part longer than the cache', async () => {
    const bus = new CommandBus(createDocument());
    const base = rectangleSketch(bus.doc, 'XY', 200, 200);
    bus.execute({ type: 'feature.add', feature: base });
    bus.execute({ type: 'feature.add', feature: extrude(bus.doc, base, 10) });
    let last = '';
    for (let i = 0; i < 40; i++) {
      const f = emptySketch(bus.doc, 'XY');
      const p = addPoint(f.sketch, -90 + (i % 10) * 20, -90 + Math.floor(i / 10) * 20);
      const sk = { ...f, sketch: addCircle(p.sketch, p.ids[0]!, 3).sketch };
      bus.execute({ type: 'feature.add', feature: sk });
      const c = cut(bus.doc, sk, 5);
      bus.execute({ type: 'feature.add', feature: c });
      last = c.id;
    }
    // 81 shapes, well over a cache of 16.
    const rb = new Rebuilder(geometry, 16);
    const rebuild = async () => {
      for (const k in ops) delete ops[k];
      const r = await rb.rebuild(bus.doc);
      expect(r.failed).toBeNull();
      return { ...ops };
    };
    const full = await rebuild();
    // The block and what each cut left: every body is measured once.
    expect(full.measure).toBe(41);
    // Nothing changed: nothing is built again.
    expect(await rebuild()).toEqual({});
    // Only the edited cut is built again, not the features above it.
    bus.execute({ type: 'feature.update', id: last, params: { depth: 6 } });
    const edit = await rebuild();
    expect(edit.cut).toBe(1);
    expect(edit.extrude).toBe(1);
    expect(edit.measure).toBe(1);
  }, 60_000);
});
