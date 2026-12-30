import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient, PlaneId } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  Rebuilder,
  addPoint,
  createDocument,
  extrude,
  hole,
  mirror,
  pattern,
  rectangleSketch,
  sketch,
  type HoleFeature,
  type SketchFeature,
} from './index.js';

const disc = (d: number, h: number) => (Math.PI * d * d * h) / 4;

/** A 60 × 60 × 10 plate, with a 20 × 60 block on its middle up to z = 40. */
function stepped() {
  const bus = new CommandBus(createDocument('Step'));
  const plate = rectangleSketch(bus.doc, 'XY', 60, 60);
  bus.execute({ type: 'feature.add', feature: plate });
  bus.execute({ type: 'feature.add', feature: extrude(bus.doc, plate, 10) });
  const block = { ...rectangleSketch(bus.doc, 'XY', 20, 60), offset: 10 };
  bus.execute({ type: 'feature.add', feature: block });
  bus.execute({ type: 'feature.add', feature: extrude(bus.doc, block, 30) });
  return bus;
}

function drill(
  bus: CommandBus,
  offset: number,
  points: [number, number][],
  params: Partial<HoleFeature> = {},
  plane: PlaneId = 'XY',
) {
  let s: SketchFeature = { ...sketch(bus.doc, plane), offset };
  for (const [x, y] of points) s = { ...s, sketch: addPoint(s.sketch, x, y).sketch };
  bus.execute({ type: 'feature.add', feature: s });
  const h: HoleFeature = {
    ...hole(bus.doc, s),
    diameter: 4,
    kind: 'counterbore',
    counterbore: { diameter: 8, depth: 3 },
    ...params,
  };
  bus.execute({ type: 'feature.add', feature: h });
  return h;
}

describe('where holes start', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });
  const full = 60 * 60 * 10 + 20 * 60 * 30;
  const removed = async (bus: CommandBus) => {
    const r = await new Rebuilder(geometry).rebuild(bus.doc);
    expect(r.failed).toBeNull();
    return full - r.body!.measure.volume;
  };
  const inPlate = disc(8, 3) + disc(4, 7);
  const throughBlock = disc(8, 3) + disc(4, 37);

  it('starts at the face the sketch is on, not at the top of the part', async () => {
    const bus = stepped();
    drill(bus, 10, [[20, 0]]);
    expect(await removed(bus)).toBeCloseTo(inPlate, 2);
  });

  it('keeps the depth of a blind hole from that face', async () => {
    const bus = stepped();
    drill(bus, 10, [[20, 0]], { kind: 'simple', through: false, depth: 6 });
    expect(await removed(bus)).toBeCloseTo(disc(4, 6), 2);
  });

  it('leaves what hangs over the face alone', async () => {
    const bus = stepped();
    // A shelf from the block out over the plate, z 25 to 30.
    const shelf = { ...rectangleSketch(bus.doc, 'XY', 60, 60), offset: 25 };
    bus.execute({ type: 'feature.add', feature: shelf });
    bus.execute({ type: 'feature.add', feature: extrude(bus.doc, shelf, 5) });
    drill(bus, 10, [[20, 0]]);
    expect(await removed(bus)).toBeCloseTo(inPlate - 40 * 60 * 5, 2);
  });

  it('still drills from the top when the sketch is not on a face', async () => {
    for (const offset of [0, 5, 60]) {
      const bus = stepped();
      drill(bus, offset, [[0, 0]]);
      expect(await removed(bus)).toBeCloseTo(throughBlock, 2);
    }
  });

  it('decides for each point: one on the plate, one under the block', async () => {
    const bus = stepped();
    drill(bus, 10, [
      [20, 0],
      [0, 0],
    ]);
    expect(await removed(bus)).toBeCloseTo(inPlate + throughBlock, 2);
  });

  it('starts at the underside when flipped', async () => {
    const bus = stepped();
    // A foot under the plate, so the bottom of the part is lower than the plate's.
    const foot = rectangleSketch(bus.doc, 'XY', 20, 60);
    bus.execute({ type: 'feature.add', feature: foot });
    bus.execute({
      type: 'feature.add',
      feature: { ...extrude(bus.doc, foot, 10), direction: 'reverse' },
    });
    drill(bus, 0, [[20, 0]], { flip: true });
    expect(await removed(bus)).toBeCloseTo(inPlate - 20 * 60 * 10, 2);
  });

  it('works on side planes', async () => {
    const bus = stepped();
    // The block's right side, x = 10, while the plate reaches x = 30.
    drill(bus, 10, [[0, 25]], {}, 'YZ');
    expect(await removed(bus)).toBeCloseTo(disc(8, 3) + disc(4, 17), 2);
    // The front face is y = -30 and the front plane's normal is -y.
    const front = stepped();
    drill(front, 30, [[20, 5]], { through: false, depth: 9 }, 'XZ');
    expect(await removed(front)).toBeCloseTo(disc(8, 3) + disc(4, 6), 2);
  });

  it('widens a hole that is already there', async () => {
    const bus = stepped();
    drill(bus, 10, [[20, 0]], { kind: 'simple' });
    drill(bus, 10, [[20, 0]]);
    expect(await removed(bus)).toBeCloseTo(inPlate, 2);
  });

  it('carries over to pattern and mirror copies', async () => {
    const bus = stepped();
    const h = drill(bus, 10, [[20, -20]]);
    bus.execute({
      type: 'feature.add',
      feature: { ...pattern(bus.doc, [h]), count: 3, spacing: 20, direction: 90 },
    });
    expect(await removed(bus)).toBeCloseTo(3 * inPlate, 2);
    bus.undo();
    bus.execute({ type: 'feature.add', feature: { ...mirror(bus.doc, [h]), across: 'vertical' } });
    expect(await removed(bus)).toBeCloseTo(2 * inPlate, 2);
  });

  it('starts at the face with several bodies', async () => {
    const bus = stepped();
    // A separate lid floating over the plate.
    const lid = { ...rectangleSketch(bus.doc, 'XY', 60, 60), offset: 50 };
    bus.execute({ type: 'feature.add', feature: lid });
    bus.execute({
      type: 'feature.add',
      feature: { ...extrude(bus.doc, lid, 5), merge: false },
    });
    drill(bus, 10, [[20, 0]]);
    expect(await removed(bus)).toBeCloseTo(inPlate - 60 * 60 * 5, 2);
  });
});
