import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient, MeshData } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  Rebuilder,
  addCircle,
  addLine,
  addPoint,
  addRectangle,
  checkMakeable,
  createDocument,
  cut,
  extrude,
  rectangleSketch,
  sketch,
  type Finding,
  type Sketch,
  type SketchFeature,
} from './index.js';

let client: GeometryClient;
beforeAll(async () => {
  ({ client } = await createNodeGeometryClient());
});

async function build(bus: CommandBus): Promise<MeshData> {
  const r = await new Rebuilder(client).rebuild(bus.doc);
  expect(r.failed).toBeNull();
  return r.body!.mesh;
}

const kinds = (f: Finding[]) => f.map((x) => x.kind).sort();

/** A 40 × 20 × 10 block, returning the bus and its extrude. */
function block() {
  const bus = new CommandBus(createDocument());
  const s = rectangleSketch(bus.doc, 'XY', 40, 20);
  bus.execute({ type: 'feature.add', feature: s });
  const ex = extrude(bus.doc, s, 10);
  bus.execute({ type: 'feature.add', feature: ex });
  return { bus, ex };
}

/** A sketch on the block's top face, drawn by `draw`, cut `depth` down. */
function cutFromTop(bus: CommandBus, draw: (s: Sketch) => Sketch, depth: number) {
  const base = sketch(bus.doc, 'XY');
  const sk: SketchFeature = { ...base, offset: 10, sketch: draw(base.sketch) };
  bus.execute({ type: 'feature.add', feature: sk });
  const c = { ...cut(bus.doc, sk, depth), direction: 'reverse' as const };
  bus.execute({ type: 'feature.add', feature: c });
  return c;
}

const circleAt = (s: Sketch, x: number, y: number, r: number) => {
  const p = addPoint(s, x, y);
  return addCircle(p.sketch, p.ids[0]!, r).sketch;
};

describe('can I make this', () => {
  it('passes a plain block for both', async () => {
    const { bus } = block();
    const m = await build(bus);
    expect(checkMakeable(m, bus.doc.part, 'print')).toEqual([]);
    expect(checkMakeable(m, bus.doc.part, 'cnc')).toEqual([]);
  });

  it('finds a thin wall and a tiny hole for printing, on the cut that made them', async () => {
    const { bus } = block();
    const pocket = cutFromTop(bus, (s) => addRectangle(s, -19.6, -8, 15, 8).sketch, 6);
    const pin = cutFromTop(bus, (s) => circleAt(s, 17.5, 0, 0.6), 10);
    const m = await build(bus);
    const found = checkMakeable(m, bus.doc.part, 'print');
    expect(found.filter((f) => f.kind === 'thin-wall')).toHaveLength(1);
    const wall = found.find((f) => f.kind === 'thin-wall');
    expect(wall?.message).toBe('Wall 0.40 mm thick');
    expect(wall?.feature).toBe(pocket.id);
    const hole = found.find((f) => f.kind === 'tiny-hole');
    expect(hole?.message).toBe('Hole 1.2 mm across');
    expect(hole?.feature).toBe(pin.id);
    expect(found.some((f) => f.kind === 'overhang')).toBe(false);
  });

  it('finds an overhang under a T on its side', async () => {
    const bus = new CommandBus(createDocument());
    // A T in the XZ plane: a 4 mm stem up to a 30 mm bar at the top, pushed along Y.
    let s = sketch(bus.doc, 'XZ');
    const pts = [
      [-2, 0],
      [2, 0],
      [2, 20],
      [15, 20],
      [15, 25],
      [-15, 25],
      [-15, 20],
      [-2, 20],
    ];
    let g = s.sketch;
    const ids: string[] = [];
    for (const [x, y] of pts) {
      const p = addPoint(g, x!, y!);
      g = p.sketch;
      ids.push(p.ids[0]!);
    }
    for (let i = 0; i < ids.length; i++) g = addLine(g, ids[i]!, ids[(i + 1) % ids.length]!).sketch;
    s = { ...s, sketch: g };
    bus.execute({ type: 'feature.add', feature: s });
    const ex = extrude(bus.doc, s, 10);
    bus.execute({ type: 'feature.add', feature: ex });
    const m = await build(bus);
    const found = checkMakeable(m, bus.doc.part, 'print');
    expect(kinds(found)).toEqual(['overhang']);
    expect(found[0]!.message).toBe('Overhang 90° from upright');
    expect(found[0]!.faces).toHaveLength(2);
    expect(found[0]!.feature).toBe(ex.id);
  });

  it('finds sharp inside corners, small and deep holes for CNC', async () => {
    const { bus } = block();
    const pocket = cutFromTop(bus, (s) => addRectangle(s, -15, -6, 0, 6).sketch, 4);
    const holes = cutFromTop(bus, (s) => circleAt(circleAt(s, 8, 0, 1.5), 15, 0, 1), 10);
    const m = await build(bus);
    const found = checkMakeable(m, bus.doc.part, 'cnc', { cnc: { tool: 6 } });
    expect(kinds(found)).toEqual(['deep-hole', 'sharp-corner', 'small-hole']);
    const corner = found.find((f) => f.kind === 'sharp-corner')!;
    expect(corner.message).toBe('4 sharp inside corners');
    expect(corner.feature).toBe(pocket.id);
    const small = found.find((f) => f.kind === 'small-hole')!;
    expect(small.faces).toHaveLength(2);
    expect(small.feature).toBe(holes.id);
    expect(found.find((f) => f.kind === 'deep-hole')!.message).toBe(
      'Hole 5.0× as deep as it is wide',
    );
    // A smaller cutter fits the 3 mm hole; the 2 mm one still needs drilling.
    const fine = checkMakeable(m, bus.doc.part, 'cnc', { cnc: { tool: 2 } });
    expect(fine.find((f) => f.kind === 'small-hole')).toBeUndefined();
  });
});
