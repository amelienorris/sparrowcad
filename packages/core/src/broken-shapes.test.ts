import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient, PlaneId } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  Rebuilder,
  addCircle,
  addPoint,
  addRectangle,
  addSlot,
  bulge,
  createDocument,
  cut,
  draft,
  emptySketch,
  extrude,
  pattern,
  sketch,
  thread,
  type Feature,
  type Sketch,
} from './index.js';

/** Shapes the kernel hands back as fine when they are not, or not all there. */
describe('broken and half-done shapes', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });

  const start = () => {
    const bus = new CommandBus(createDocument());
    const add = <F extends Feature>(feature: F): F => {
      bus.execute({ type: 'feature.add', feature });
      return feature;
    };
    const draw = (s: Sketch, offset = 0, plane: PlaneId = 'XY') =>
      add({ ...sketch(bus.doc, plane), offset, sketch: s });
    return { bus, add, draw, rb: new Rebuilder(geometry) };
  };
  const circle = (r: number, s = emptySketch(), x = 0, y = 0) => {
    const c = addPoint(s, x, y);
    return addCircle(c.sketch, c.ids[0]!, r).sketch;
  };
  const rectangle = (x0: number, y0: number, x1: number, y1: number) =>
    addRectangle(emptySketch(), x0, y0, x1, y1).sketch;

  it('stops a draft that tilts a wall into a pocket', async () => {
    const { bus, add, draw, rb } = start();
    const disc = add(extrude(bus.doc, draw(circle(25)), 20));
    const pocket = draw(rectangle(-20.7, -9.1, -12.4, -3.3), 20);
    add({ ...cut(bus.doc, pocket, 12), direction: 'reverse' });
    const wall = (await rb.rebuild(bus.doc)).body!.mesh.faceNames.find((n) =>
      n.startsWith(`${disc.id}/side:`),
    )!;
    const f = add({ ...draft(bus.doc, 7), faces: [wall] });
    expect((await rb.rebuild(bus.doc)).status.get(f.id)).toMatchObject({
      state: 'error',
      message: 'These faces could not be tilted.',
    });
    // At a smaller angle the wall stays clear of the pocket.
    bus.execute({ type: 'feature.update', id: f.id, params: { angle: 1 } });
    expect((await rb.rebuild(bus.doc)).failed).toBeNull();
  });

  it('threads every piece of a shaft that a later groove splits', async () => {
    const { bus, add, draw, rb } = start();
    const shaft = add(extrude(bus.doc, draw(circle(5)), 30));
    const side = (await rb.rebuild(bus.doc)).body!.mesh.faceNames.find((n) =>
      n.startsWith(`${shaft.id}/side:`),
    )!;
    add(cut(bus.doc, draw(circle(8, circle(3)), 13), 4));
    const plain = (await rb.rebuild(bus.doc)).body!.measure.volume;
    const f = add({ ...thread(bus.doc, 1), faces: [side] });
    const r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    const names = r.body!.mesh.faceNames;
    expect(new Set(names).size).toBe(names.length);

    // As much comes off as when both halves are picked by hand.
    bus.execute({
      type: 'feature.update',
      id: f.id,
      params: { faces: [`${side}#1`, `${side}#2`] },
    });
    const both = (await rb.rebuild(bus.doc)).body!.measure.volume;
    expect(r.body!.measure.volume).toBeCloseTo(both, 6);
    bus.execute({ type: 'feature.update', id: f.id, params: { faces: [`${side}#1`] } });
    const one = (await rb.rebuild(bus.doc)).body!.measure.volume;
    expect(plain - both).toBeCloseTo(2 * (plain - one), 0);
  }, 30000);

  it('bulges every piece of a face that a later slot splits', async () => {
    const { bus, add, draw, rb } = start();
    const block = add(extrude(bus.doc, draw(rectangle(-20, -10, 20, 10)), 10));
    const top = (await rb.rebuild(bus.doc)).body!.mesh.faceNames.find((n) =>
      n.startsWith(`${block.id}/end:`),
    )!;
    const slot = draw(rectangle(-2, -20, 2, 20), 10);
    add({ ...cut(bus.doc, slot, 3), direction: 'reverse' });
    const f = add({ ...bulge(bus.doc, 1), faces: [top] });
    const r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect(r.body!.mesh.faceNames.filter((n) => n.startsWith(`${f.id}/top`))).toHaveLength(2);
  });

  it('bulges two picked faces at once', async () => {
    const { bus, add, draw, rb } = start();
    const block = add(extrude(bus.doc, draw(rectangle(-20, -10, 20, 10)), 10));
    const faces = (await rb.rebuild(bus.doc)).body!.mesh.faceNames;
    const volume = async (at: RegExp) => {
      const picked = faces.filter((n) => at.test(n.slice(block.id.length)));
      add({ ...bulge(bus.doc, 1), faces: picked });
      const r = await rb.rebuild(bus.doc);
      bus.undo();
      expect(r.failed).toBeNull();
      return r.body!.measure.volume - 8000;
    };
    const top = await volume(/^\/end:/);
    expect(top).toBeGreaterThan(100);
    expect(await volume(/^\/(start|end):/)).toBeCloseTo(2 * top, 3);
  });

  it('says when a thread cuts nothing', async () => {
    const { bus, add, draw, rb } = start();
    add(extrude(bus.doc, draw(rectangle(-30, -20, 30, 20)), 12));
    const slot = addSlot(emptySketch(), -10, 0, 10, 0, 5);
    const c = add(cut(bus.doc, draw(slot.sketch), 12));
    const end = slot.ids.at(-1)!;
    const f = add({ ...thread(bus.doc, 1), faces: [`${c.id}/side:${end}`] });
    expect((await rb.rebuild(bus.doc)).status.get(f.id)).toMatchObject({
      state: 'error',
      message: 'The thread cuts nothing here.',
    });
  }, 30000);

  it('notes copies that only touch along an edge', async () => {
    const { bus, add, draw, rb } = start();
    const block = add(extrude(bus.doc, draw(rectangle(0, 0, 10, 10)), 10));
    const f = add({
      ...pattern(bus.doc, [block]),
      count: 2,
      spacing: 10 * Math.SQRT2,
      direction: 45,
    });
    const status = async () => (await rb.rebuild(bus.doc)).status.get(f.id);
    expect(await status()).toEqual({
      state: 'ok',
      note: 'Leaves edges with no thickness. Move the copies a little.',
    });
    bus.execute({ type: 'feature.update', id: f.id, params: { spacing: 15 } });
    expect(await status()).toEqual({ state: 'ok' });
  });
});
