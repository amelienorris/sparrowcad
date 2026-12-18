import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient, MeshData } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  IDENTITY,
  Rebuilder,
  addCircle,
  addPoint,
  applyPlacement,
  axisAngle,
  createAssembly,
  createDocument,
  explodeOffsets,
  extrude,
  faceFrame,
  newId,
  readSpcad,
  rectangleSketch,
  rotate,
  sketch,
  solveMates,
  writeSpcad,
  type Assembly,
  type Component,
  type FaceFrame,
  type Instance,
  type Mate,
  type Part,
  type V3,
} from './index.js';

/** A part with one extruded sketch, built by `draw`. */
function part(name: string, draw: (bus: CommandBus) => ReturnType<typeof sketch>, depth: number) {
  const bus = new CommandBus(createDocument(name));
  const s = draw(bus);
  bus.execute({ type: 'feature.add', feature: s });
  bus.execute({ type: 'feature.add', feature: extrude(bus.doc, s, depth) });
  return bus.doc;
}

const plate = () =>
  part(
    'Plate',
    (bus) => {
      const s = rectangleSketch(bus.doc, 'XY', 40, 20);
      const c = addPoint(s.sketch, 0, 0);
      return { ...s, sketch: addCircle(c.sketch, c.ids[0]!, 5).sketch };
    },
    10,
  );
const peg = () =>
  part(
    'Peg',
    (bus) => {
      const s = sketch(bus.doc, 'XY');
      const c = addPoint(s.sketch, 0, 0);
      return { ...s, sketch: addCircle(c.sketch, c.ids[0]!, 5).sketch };
    },
    20,
  );

const component = (doc: ReturnType<typeof createDocument>): Component => ({
  id: newId(),
  name: doc.name,
  part: doc.part,
});
const instance = (c: Component, name: string, extra: Partial<Instance> = {}): Instance => ({
  id: newId(),
  name,
  component: c.id,
  placement: IDENTITY,
  ...extra,
});
const near = (a: readonly number[], b: readonly number[], digits = 6) =>
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, digits));

describe('assembly commands', () => {
  it('inserts, moves, mates and removes parts, and undoes each step', () => {
    const bus = new CommandBus(createAssembly('Stand'));
    const c = component(plate());
    const a = instance(c, 'Plate 1', { fixed: true });
    const b = instance(c, 'Plate 2');
    bus.execute({ type: 'assembly.insert', component: c, instance: a });
    bus.execute({ type: 'assembly.insert', instance: b });
    expect(bus.doc.assembly!.components).toHaveLength(1);
    expect(bus.doc.assembly!.instances.map((i) => i.name)).toEqual(['Plate 1', 'Plate 2']);

    const placement = { position: [0, 0, 30] as V3, rotation: axisAngle([0, 0, 1], 90) };
    bus.execute({ type: 'instance.update', id: b.id, params: { placement } });
    expect(bus.doc.assembly!.instances[1]!.placement).toEqual(placement);

    const mate: Mate = {
      id: newId(),
      name: 'Mate 1',
      type: 'planar',
      a: { instance: a.id, face: 'x' },
      b: { instance: b.id, face: 'y' },
    };
    bus.execute({ type: 'mate.add', mate });
    expect(() => bus.execute({ type: 'instance.remove', id: b.id })).toThrow(/Mate 1 holds/);
    expect(() =>
      bus.execute({
        type: 'mate.add',
        mate: { ...mate, id: newId(), b: { instance: a.id, face: 'y' } },
      }),
    ).toThrow(/two different parts/);
    bus.execute({ type: 'mate.update', id: mate.id, params: { offset: 2, flip: true } });
    expect(bus.doc.assembly!.mates[0]).toMatchObject({ offset: 2, flip: true });
    bus.undo();
    expect(bus.doc.assembly!.mates[0]!.offset).toBeUndefined();

    bus.execute({ type: 'mate.remove', id: mate.id });
    bus.execute({ type: 'instance.remove', id: b.id });
    bus.execute({ type: 'instance.remove', id: a.id });
    // The last copy takes its component with it, and undo brings both back.
    expect(bus.doc.assembly!.components).toHaveLength(0);
    bus.undo();
    expect(bus.doc.assembly!.components).toHaveLength(1);
    expect(bus.doc.assembly!.instances[0]!.fixed).toBe(true);
    bus.undo();
    bus.undo();
    expect(bus.doc.assembly!.mates).toHaveLength(1);
    bus.redo();
    expect(bus.doc.assembly!.mates).toHaveLength(0);

    bus.execute({ type: 'assembly.explode', amount: 0.5 });
    expect(bus.doc.assembly!.explode).toBe(0.5);
    expect(() => bus.execute({ type: 'assembly.explode', amount: 2 })).toThrow(/0 to 1/);
    bus.undo();
    expect(bus.doc.assembly!.explode).toBeUndefined();
  });

  it('refuses assembly commands on a part and bad placements', () => {
    const c = component(plate());
    expect(() =>
      new CommandBus(createDocument()).execute({
        type: 'assembly.insert',
        component: c,
        instance: instance(c, 'Plate 1'),
      }),
    ).toThrow(/is a part, not an assembly/);
    const bus = new CommandBus(createAssembly());
    const bad = instance(c, 'Plate 1', {
      placement: { position: [0, 0, 0], rotation: [0, 0, 0, 2] },
    });
    expect(() => bus.execute({ type: 'assembly.insert', component: c, instance: bad })).toThrow(
      /placement/,
    );
  });

  it('saves and opens an assembly with its parts inside', () => {
    const bus = new CommandBus(createAssembly('Stand'));
    const c = component(plate());
    bus.execute({ type: 'assembly.insert', component: c, instance: instance(c, 'Plate 1') });
    const back = readSpcad(writeSpcad(bus.doc, bus.history)).doc;
    expect(back.assembly).toEqual(bus.doc.assembly);
  });
});

describe('mates', () => {
  let geometry: GeometryClient;
  const meshes = new Map<Part, MeshData>();
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });
  const mesh = async (doc: ReturnType<typeof createDocument>) => {
    const r = await new Rebuilder(geometry).rebuild(doc);
    meshes.set(doc.part, r.body!.mesh);
    return r.body!.mesh;
  };
  const find = (m: MeshData, test: (f: FaceFrame) => boolean) =>
    m.faceNames.find((n) => test(faceFrame(m, n)!))!;

  it('reads planes and cylinder axes from a part', async () => {
    const m = await mesh(plate());
    const top = find(m, (f) => f.kind === 'plane' && f.normal[2] > 0.99);
    expect(faceFrame(m, top)).toMatchObject({ kind: 'plane' });
    near((faceFrame(m, top) as { origin: V3 }).origin.slice(2), [10]);
    const bore = find(m, (f) => f.kind === 'cylinder');
    const f = faceFrame(m, bore) as Extract<FaceFrame, { kind: 'cylinder' }>;
    expect(f.radius).toBeCloseTo(5, 6);
    near([Math.abs(f.axis[2])], [1]);
    near(f.origin.slice(0, 2), [0, 0]);
    expect(faceFrame(m, 'nope')).toBeNull();
  });

  it('drops a peg into a plate with a concentric and a planar mate', async () => {
    const plateDoc = plate();
    const pegDoc = peg();
    const pm = await mesh(plateDoc);
    const gm = await mesh(pegDoc);
    const top = find(pm, (f) => f.kind === 'plane' && f.normal[2] > 0.99);
    const bore = find(pm, (f) => f.kind === 'cylinder');
    const bottom = find(gm, (f) => f.kind === 'plane' && f.normal[2] < -0.99);
    const side = find(gm, (f) => f.kind === 'cylinder');

    const cp = component(plateDoc);
    const cg = component(pegDoc);
    const a = instance(cp, 'Plate 1', { fixed: true });
    const b = instance(cg, 'Peg 1', {
      placement: { position: [100, 50, -30], rotation: axisAngle([1, 1, 0], 70) },
    });
    const asm: Assembly = {
      components: [cp, cg],
      instances: [a, b],
      mates: [
        {
          id: 'm1',
          name: 'Mate 1',
          type: 'concentric',
          a: { instance: a.id, face: bore },
          b: { instance: b.id, face: side },
        },
        {
          id: 'm2',
          name: 'Mate 2',
          type: 'planar',
          a: { instance: a.id, face: top },
          b: { instance: b.id, face: bottom },
        },
      ],
    };
    const meshOf = (id: string) => {
      const inst = asm.instances.find((i) => i.id === id)!;
      const comp = asm.components.find((c) => c.id === inst.component)!;
      return meshes.get(comp.part)!;
    };
    const solved = solveMates(asm, (r) => faceFrame(meshOf(r.instance), r.face));
    expect([...solved.status.values()]).toEqual(['ok', 'ok']);
    const p = solved.placements.get(b.id)!;
    near(applyPlacement(p, [0, 0, 0]), [0, 0, 10]);
    near(rotate(p.rotation, [0, 0, 1]), [0, 0, 1]);
    // The plate stays where it was.
    expect(solved.placements.get(a.id)).toEqual(IDENTITY);

    // An offset lifts the peg; a flat face can't be concentric.
    asm.mates[1] = { ...asm.mates[1]!, offset: 5 };
    const lifted = solveMates(asm, (r) => faceFrame(meshOf(r.instance), r.face));
    near(applyPlacement(lifted.placements.get(b.id)!, [0, 0, 0]), [0, 0, 15]);
    const wrong = solveMates(
      { ...asm, mates: [{ ...asm.mates[0]!, a: { instance: a.id, face: top } }] },
      (r) => faceFrame(meshOf(r.instance), r.face),
    );
    expect(wrong.status.get('m1')).toBe('wrong-face');
  });

  it('flags mates that fight each other', () => {
    const plane = (z: number, n: V3): FaceFrame => ({
      kind: 'plane',
      origin: [0, 0, z],
      normal: n,
    });
    const c: Component = { id: 'c', name: 'C', part: createDocument().part };
    const a = instance(c, 'A', { fixed: true });
    const b = instance(c, 'B');
    const frames: Record<string, FaceFrame> = {
      up: plane(0, [0, 0, 1]),
      down: plane(0, [0, 0, -1]),
      high: plane(10, [0, 0, 1]),
    };
    const asm = {
      components: [c],
      instances: [a, b],
      mates: [
        {
          id: 'm1',
          name: 'M1',
          type: 'planar' as const,
          a: { instance: a.id, face: 'up' },
          b: { instance: b.id, face: 'down' },
        },
        {
          id: 'm2',
          name: 'M2',
          type: 'planar' as const,
          a: { instance: a.id, face: 'high' },
          b: { instance: b.id, face: 'down' },
        },
      ],
    };
    const solved = solveMates(asm, (r) => frames[r.face]!);
    // The later mate wins; the one it pulls apart is reported.
    expect(solved.status.get('m1')).toBe('conflict');
    expect(solved.status.get('m2')).toBe('ok');
  });

  it('turns faces parallel, square or to an angle without moving them', () => {
    const c: Component = { id: 'c', name: 'C', part: createDocument().part };
    const a = instance(c, 'A', { fixed: true });
    const start: V3 = [30, 5, 7];
    const b = instance(c, 'B', {
      placement: { position: start, rotation: axisAngle([0, 1, 0], 25) },
    });
    // A's top faces up; B's face points along its own +X.
    const frames: Record<string, FaceFrame> = {
      top: { kind: 'plane', origin: [0, 0, 0], normal: [0, 0, 1] },
      side: { kind: 'plane', origin: [0, 0, 0], normal: [1, 0, 0] },
    };
    const solve = (type: Mate['type'], extra: Partial<Mate> = {}) => {
      const asm = {
        components: [c],
        instances: [a, b],
        mates: [
          {
            id: 'm',
            name: 'M',
            type,
            a: { instance: a.id, face: 'top' },
            b: { instance: b.id, face: 'side' },
            ...extra,
          },
        ],
      };
      const r = solveMates(asm, (ref) => frames[ref.face]!);
      expect(r.status.get('m')).toBe('ok');
      const p = r.placements.get(b.id)!;
      // Turned about its own face, so the face's point stays put.
      near(applyPlacement(p, [0, 0, 0]), start);
      const n = rotate(p.rotation, [1, 0, 0]);
      return (Math.acos(Math.max(-1, Math.min(1, -n[2]))) * 180) / Math.PI;
    };
    expect(solve('parallel')).toBeCloseTo(0, 4);
    expect(solve('perpendicular')).toBeCloseTo(90, 4);
    expect(solve('angle', { angle: 30 })).toBeCloseTo(30, 4);
    expect(180 - solve('parallel', { flip: true })).toBeCloseTo(0, 4);
  });

  it('pushes parts apart for an exploded view', () => {
    const c: Component = { id: 'c', name: 'C', part: createDocument().part };
    const a = instance(c, 'A', { fixed: true });
    const b = instance(c, 'B');
    const asm = { components: [c], instances: [a, b], mates: [], explode: 1 };
    const out = explodeOffsets(
      asm,
      new Map<string, V3>([
        [a.id, [0, 0, 0]],
        [b.id, [0, 0, 10]],
      ]),
      40,
    );
    expect(out.has(a.id)).toBe(false);
    near(out.get(b.id)!, [0, 0, 40]);
  });
});

describe('editing a part inside an assembly', () => {
  it('steps into the part and back, keeping the assembly undo, as one step', () => {
    const asm = createAssembly('Stand');
    const part = createDocument('Leg').part;
    const component: Component = { id: newId(), name: 'Leg', part };
    const bus = new CommandBus(asm);
    bus.execute(
      {
        type: 'assembly.insert',
        component,
        instance: { id: newId(), name: 'Leg 1', component: component.id, placement: IDENTITY },
      },
      { label: 'Insert Leg' },
    );
    const outside = bus.snapshot();

    // Inside: the part is its own document with its own undo.
    bus.reset({ ...createDocument('Leg'), part });
    const s = rectangleSketch(bus.doc, 'XY', 20, 10);
    bus.execute({ type: 'feature.add', feature: s });
    bus.execute({ type: 'feature.add', feature: extrude(bus.doc, s, 5) });
    const edited = bus.doc.part;

    // Back out: undo still reaches the insert, and the edit is one step.
    bus.restore(outside);
    expect(bus.undoLabel).toBe('Insert Leg');
    bus.execute(
      { type: 'component.update', id: component.id, part: edited },
      { label: 'Edit Leg' },
    );
    expect(bus.doc.assembly!.components[0]!.part.features).toHaveLength(2);
    bus.undo();
    expect(bus.doc.assembly!.components[0]!.part.features).toHaveLength(0);
    bus.undo();
    expect(bus.doc.assembly!.instances).toHaveLength(0);
  });
});
