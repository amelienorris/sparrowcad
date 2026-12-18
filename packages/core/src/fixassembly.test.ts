import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient, MeshData } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  IDENTITY,
  Rebuilder,
  addCircle,
  addPoint,
  createAssembly,
  createDocument,
  extrude,
  faceStarting,
  fixAssembly,
  newId,
  rectangleSketch,
  sketch,
  type Assembly,
  type Component,
  type Mate,
  type Part,
  type SketchFeature,
  type SparrowDocument,
} from './index.js';

let client: GeometryClient;
beforeAll(async () => {
  ({ client } = await createNodeGeometryClient());
});

function part(name: string, draw: (bus: CommandBus) => SketchFeature, depth: number) {
  const bus = new CommandBus(createDocument(name));
  const s = draw(bus);
  bus.execute({ type: 'feature.add', feature: s });
  const ex = extrude(bus.doc, s, depth);
  bus.execute({ type: 'feature.add', feature: ex });
  return { part: bus.doc.part, ex, s };
}
const circle = (bus: CommandBus, r: number, at = 0) => {
  const s = sketch(bus.doc, 'XY');
  const c = addPoint(s.sketch, at, 0);
  return { ...s, sketch: addCircle(c.sketch, c.ids[0]!, r).sketch };
};

async function meshes(asm: Assembly) {
  const rb = new Rebuilder(client);
  const byPart = new Map<Part, MeshData>();
  for (const c of asm.components) {
    const r = await rb.rebuild({ ...createDocument(), part: c.part });
    byPart.set(c.part, r.body!.mesh);
  }
  return (instance: string) => {
    const inst = asm.instances.find((i) => i.id === instance);
    const c = asm.components.find((x) => x.id === inst?.component);
    return c && byPart.get(c.part);
  };
}

/** A plate with a hole, fixed, and a peg concentric in it. */
async function setup() {
  const plate = part(
    'Plate',
    (bus) => {
      const s = rectangleSketch(bus.doc, 'XY', 40, 20);
      const c = addPoint(s.sketch, 0, 0);
      return { ...s, sketch: addCircle(c.sketch, c.ids[0]!, 5).sketch };
    },
    10,
  );
  const peg = part('Peg', (bus) => circle(bus, 5), 20);
  const bus = new CommandBus(createAssembly());
  const pc: Component = { id: newId(), name: 'Plate', part: plate.part };
  const gc: Component = { id: newId(), name: 'Peg', part: peg.part };
  const a = { id: newId(), name: 'Plate 1', component: pc.id, placement: IDENTITY, fixed: true };
  const b = {
    id: newId(),
    name: 'Peg 1',
    component: gc.id,
    placement: { ...IDENTITY, position: [30, 0, 0] as [number, number, number] },
  };
  bus.execute({ type: 'assembly.insert', component: pc, instance: a });
  bus.execute({ type: 'assembly.insert', component: gc, instance: b });
  const hole = plate.s.sketch.geometry.find((g) => g.kind === 'circle')!.id;
  const shaft = peg.s.sketch.geometry.find((g) => g.kind === 'circle')!.id;
  const mate: Mate = {
    id: newId(),
    name: 'Mate 1',
    type: 'concentric',
    a: { instance: a.id, face: `${plate.ex.id}/side:${hole}` },
    b: { instance: b.id, face: `${peg.ex.id}/side:${shaft}` },
  };
  bus.execute({ type: 'mate.add', mate });
  return { bus, a, b, pc, gc, plate, peg, mate };
}

const doc = (bus: CommandBus) => bus.doc as SparrowDocument & { assembly: Assembly };

describe('fix my assembly', () => {
  it('finds nothing wrong when every mate holds', async () => {
    const { bus } = await setup();
    expect(fixAssembly(doc(bus), await meshes(bus.doc.assembly!))).toEqual([]);
  });

  it('re-points a mate whose face an edit renamed', async () => {
    const { bus, gc } = await setup();
    // Redraw the peg: same shape, new circle, so its side face has a new name.
    const redrawn = part('Peg', (b) => circle(b, 5), 20);
    bus.execute({ type: 'component.update', id: gc.id, part: redrawn.part });
    const found = fixAssembly(doc(bus), await meshes(bus.doc.assembly!));
    expect(found).toHaveLength(1);
    expect(found[0]!.status).toBe('missing-face');
    expect(found[0]!.why).toMatch(/on Peg 1 is gone/);
    expect(found[0]!.repairs[0]!.label).toBe('Use Extrude 1 side face');
    bus.execute(found[0]!.repairs[0]!.commands);
    expect(fixAssembly(doc(bus), await meshes(bus.doc.assembly!))).toEqual([]);
  });

  it('changes the mate type when the faces no longer suit it', async () => {
    const { bus, mate, plate, peg } = await setup();
    const m = await meshes(bus.doc.assembly!);
    const top = faceStarting(m(mate.a.instance)!.faceNames, `${plate.ex.id}/end:`)!;
    const bottom = faceStarting(m(mate.b.instance)!.faceNames, `${peg.ex.id}/start:`)!;
    bus.execute({
      type: 'mate.update',
      id: mate.id,
      params: { a: { ...mate.a, face: top }, b: { ...mate.b, face: bottom } },
    });
    const found = fixAssembly(doc(bus), m);
    expect(found[0]!.status).toBe('wrong-face');
    expect(found[0]!.why).toMatch(/Concentric needs two round faces/);
    expect(found[0]!.repairs[0]!.label).toBe('Make it planar');
  });

  it('offers a looser mate when two mates disagree', async () => {
    const { bus, mate, plate, peg } = await setup();
    const m = await meshes(bus.doc.assembly!);
    const top = faceStarting(m(mate.a.instance)!.faceNames, `${plate.ex.id}/end:`)!;
    const bottom = faceStarting(m(mate.b.instance)!.faceNames, `${peg.ex.id}/start:`)!;
    const seat = (name: string, offset: number): Mate => ({
      id: newId(),
      name,
      type: 'planar',
      a: { ...mate.a, face: top },
      b: { ...mate.b, face: bottom },
      offset,
    });
    bus.execute({ type: 'mate.add', mate: seat('Mate 2', 0) });
    bus.execute({ type: 'mate.add', mate: seat('Mate 3', 5) });
    const found = fixAssembly(doc(bus), m);
    const bad = found.find((f) => f.status === 'conflict')!;
    expect(bad.why).toMatch(/can't hold together with Mate 1, Mate [23]/);
    const loose = bad.repairs.find((r) => r.label === 'Only keep the faces parallel')!;
    bus.execute(loose.commands);
    expect(fixAssembly(doc(bus), m)).toEqual([]);
  });
});
