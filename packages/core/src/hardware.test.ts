import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient, MeshData } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  IDENTITY,
  METRIC_SIZES,
  Rebuilder,
  addCircle,
  addPoint,
  applyPlacement,
  createAssembly,
  createDocument,
  extrude,
  faceFrame,
  faceStarting,
  findHardware,
  seatPrefixOf,
  hardwareDescription,
  hardwarePart,
  insertHardware,
  newId,
  rectangleSketch,
  rotate,
  solveMates,
  type Component,
  type HardwareSpec,
  type Part,
} from './index.js';

let client: GeometryClient;
beforeAll(async () => {
  ({ client } = await createNodeGeometryClient());
});

async function mesh(part: Part): Promise<MeshData> {
  const r = await new Rebuilder(client).rebuild({ ...createDocument(), part });
  expect(r.failed).toBeNull();
  return r.body!.mesh;
}

async function volume(part: Part) {
  const r = await new Rebuilder(client).rebuild({ ...createDocument(), part });
  return r.body!.measure.volume;
}

describe('hardware library', () => {
  it('builds each kind to the table sizes', async () => {
    const t = METRIC_SIZES.M6!;
    const hexArea = (s: number) => (Math.sqrt(3) / 2) * s * s;
    const circ = (d: number) => (Math.PI * d * d) / 4;
    const cases: [HardwareSpec, number][] = [
      [{ kind: 'hex-bolt', size: 'M6', length: 20 }, hexArea(t.hexS) * t.hexK + circ(t.d) * 20],
      [{ kind: 'hex-nut', size: 'M6' }, (hexArea(t.hexS) - circ(t.d)) * t.nutM],
      [{ kind: 'washer', size: 'M6' }, (circ(t.washD2) - circ(t.washD1)) * t.washH],
      [
        { kind: 'socket-screw', size: 'M6', length: 20 },
        circ(t.capD) * t.capK + circ(t.d) * 20 - hexArea(t.capS) * t.capT,
      ],
    ];
    for (const [spec, want] of cases) {
      const v = await volume(hardwarePart(spec).part);
      expect(v).toBeCloseTo(want, 0);
    }
  });

  it('names the shank and seat faces it mates by', async () => {
    for (const kind of ['hex-bolt', 'socket-screw', 'hex-nut', 'washer'] as const) {
      const hw = hardwarePart({ kind, size: 'M8', length: 30 });
      const m = await mesh(hw.part);
      const axis = faceFrame(m, hw.axisFace);
      expect(axis?.kind).toBe('cylinder');
      if (axis?.kind === 'cylinder')
        expect(axis.radius).toBeCloseTo(kind === 'washer' ? 4.2 : 4, 3);
      const seat = faceFrame(m, faceStarting(m.faceNames, hw.seatFace)!);
      expect(seat?.kind).toBe('plane');
      if (seat?.kind === 'plane') {
        expect(seat.normal[2]).toBeCloseTo(-1, 6);
        expect(seat.origin[2]).toBeCloseTo(0, 6);
      }
    }
  });

  it('refuses sizes outside the table', () => {
    expect(() => hardwarePart({ kind: 'hex-nut', size: 'M7' })).toThrow(/M3 to M16/);
    expect(() => hardwarePart({ kind: 'hex-bolt', size: 'M6' })).toThrow(/length/);
    expect(hardwareDescription({ kind: 'hex-bolt', size: 'M6', length: 20 })).toBe(
      'Hex bolt ISO 4017 M6×20',
    );
  });

  it('drops a bolt into a hole with a concentric mate and seats it', async () => {
    // A 40 × 20 × 10 plate with a 6.4 mm clearance hole at x = 8.
    const bus = new CommandBus(createDocument('Plate'));
    const s = rectangleSketch(bus.doc, 'XY', 40, 20);
    const c = addPoint(s.sketch, 8, 0);
    const hole = addCircle(c.sketch, c.ids[0]!, 3.2);
    bus.execute({ type: 'feature.add', feature: { ...s, sketch: hole.sketch } });
    const ex = extrude(bus.doc, s, 10);
    bus.execute({ type: 'feature.add', feature: ex });
    const plateMesh = await mesh(bus.doc.part);

    const asm = new CommandBus(createAssembly());
    const plate: Component = { id: newId(), name: 'Plate', part: bus.doc.part };
    const plateInst = {
      id: newId(),
      name: 'Plate 1',
      component: plate.id,
      placement: IDENTITY,
      fixed: true,
    };
    asm.execute({ type: 'assembly.insert', component: plate, instance: plateInst });

    const spec: HardwareSpec = { kind: 'hex-bolt', size: 'M6', length: 20 };
    const built = hardwarePart(spec);
    const boltMesh = await mesh(built.part);
    const top = faceStarting(plateMesh.faceNames, `${ex.id}/end:`)!;
    const { commands, instance } = insertHardware(asm.doc.assembly!, spec, {
      built,
      placement: { ...IDENTITY, position: [30, 30, 30] },
      on: { instance: plateInst.id, face: `${ex.id}/side:${hole.ids[0]}` },
      seat: { instance: plateInst.id, face: top },
      seatFace: faceStarting(boltMesh.faceNames, built.seatFace)!,
    });
    asm.execute(commands);
    const a = asm.doc.assembly!;
    expect(a.instances.map((i) => i.name)).toEqual(['Plate 1', 'M6×20 hex bolt 1']);
    expect(a.mates.map((m) => m.type)).toEqual(['concentric', 'planar']);

    const meshes = new Map([
      [plateInst.id, plateMesh],
      [instance.id, boltMesh],
    ]);
    const solved = solveMates(a, (r) => faceFrame(meshes.get(r.instance)!, r.face));
    expect([...solved.status.values()]).toEqual(['ok', 'ok']);
    const p = solved.placements.get(instance.id)!;
    // Under the head sits on the top face, the shank goes down the hole.
    const head = applyPlacement(p, [0, 0, 0]);
    expect(head[0]).toBeCloseTo(8, 4);
    expect(head[1]).toBeCloseTo(0, 4);
    expect(head[2]).toBeCloseTo(10, 4);
    expect(rotate(p.rotation, [0, 0, 1])[2]).toBeCloseTo(1, 6);

    // A second bolt of the same size reuses the component, seated by that part's own face.
    const reused = findHardware(asm.doc.assembly!, spec)!;
    expect(reused.part).toBe(a.components[1]!.part);
    expect(faceStarting(boltMesh.faceNames, seatPrefixOf(reused.part)!)).toBe(
      faceStarting(boltMesh.faceNames, built.seatFace),
    );
    const again = insertHardware(asm.doc.assembly!, spec);
    asm.execute(again.commands);
    expect(asm.doc.assembly!.components).toHaveLength(2);
    expect(again.instance.name).toBe('M6×20 hex bolt 2');
    asm.undo();
    expect(asm.doc.assembly!.instances).toHaveLength(2);
    asm.undo();
    expect(asm.doc.assembly!.instances).toHaveLength(1);
    expect(asm.doc.assembly!.components).toHaveLength(1);
  });
});
