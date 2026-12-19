import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient, MeshData } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  Rebuilder,
  addPoint,
  alignFace,
  createDocument,
  draft,
  extrude,
  hole,
  rectangleSketch,
  sketch,
  type SketchFeature,
} from './index.js';

/** How far a face's points spread along x. */
function spreadX(mesh: MeshData, face: string): number {
  const i = mesh.faceNames.indexOf(face);
  const [first, count] = [mesh.faceRanges[i * 2]!, mesh.faceRanges[i * 2 + 1]!];
  const xs: number[] = [];
  for (let t = first; t < first + count; t++) xs.push(mesh.positions[mesh.indices[t]! * 3]!);
  return Math.max(...xs) - Math.min(...xs);
}

/** The x of a face's first point. */
function firstX(mesh: MeshData, face: string): number {
  const i = mesh.faceNames.indexOf(face);
  return mesh.positions[mesh.indices[mesh.faceRanges[i * 2]!]! * 3]!;
}

describe('align face', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });

  it('turns a tilted face back square, waits for picks and explains misfits', async () => {
    const bus = new CommandBus(createDocument('Block'));
    const s = rectangleSketch(bus.doc, 'XY', 40, 20);
    bus.execute({ type: 'feature.add', feature: s });
    const ex = extrude(bus.doc, s, 10);
    bus.execute({ type: 'feature.add', feature: ex });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    const names = r.body!.mesh.faceNames;
    // The sides square to x: the one at the largest x moves, the other is the reference.
    const square = names.filter(
      (n) => n.startsWith(`${ex.id}/side`) && spreadX(r.body!.mesh, n) < 1e-6,
    );
    const [other, side] = square.sort(
      (p, q) => firstX(r.body!.mesh, p) - firstX(r.body!.mesh, q),
    ) as [string, string];
    expect(square).toHaveLength(2);

    const tilt = { ...draft(bus.doc, 10), faces: [side] };
    bus.execute({ type: 'feature.add', feature: tilt });
    r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect(spreadX(r.body!.mesh, side)).toBeGreaterThan(1);

    const f = alignFace(bus.doc);
    expect(f).toMatchObject({ name: 'Align face 1', to: 'parallel', reference: 'face', faces: [] });
    bus.execute({ type: 'feature.add', feature: f });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toMatchObject({
      state: 'skipped',
      message: 'Pick the face to move, then the one to line it up with.',
    });
    bus.execute({ type: 'feature.update', id: f.id, params: { faces: [side] } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toMatchObject({
      state: 'skipped',
      message: 'Pick the face to line it up with.',
    });

    bus.execute({ type: 'feature.update', id: f.id, params: { faces: [side, other] } });
    r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect(spreadX(r.body!.mesh, side)).toBeLessThan(1e-6);
    expect([...r.body!.mesh.faceNames].sort()).toEqual([...names].sort());

    // A standard plane works as the reference too.
    bus.execute({ type: 'feature.update', id: f.id, params: { reference: 'YZ', faces: [side] } });
    r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect(spreadX(r.body!.mesh, side)).toBeLessThan(1e-6);

    // Square to the top plane is fine; parallel to it is too far a turn.
    bus.execute({
      type: 'feature.update',
      id: f.id,
      params: { to: 'perpendicular', reference: 'XY' },
    });
    r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect(spreadX(r.body!.mesh, side)).toBeLessThan(1e-6);
    bus.execute({ type: 'feature.update', id: f.id, params: { to: 'parallel' } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toMatchObject({
      state: 'error',
      message: 'This face can’t turn that far.',
    });
    bus.undo();

    // Flat faces don't go concentric.
    bus.execute({ type: 'feature.update', id: f.id, params: { to: 'concentric', reference: 'Z' } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toMatchObject({
      state: 'error',
      message: 'Only round faces line up concentric.',
    });
    expect(() =>
      bus.execute({ type: 'feature.update', id: f.id, params: { reference: 'XY' } }),
    ).toThrow(/round face up with a face or the X, Y or Z axis/);

    // Undo walks back to the squared face.
    bus.undo();
    bus.undo();
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toMatchObject({ state: 'ok' });
    expect(spreadX(r.body!.mesh, side)).toBeLessThan(1e-6);
  });

  it('slides a hole onto the Z axis', async () => {
    const bus = new CommandBus(createDocument('Plate'));
    const s = rectangleSketch(bus.doc, 'XY', 40, 20);
    bus.execute({ type: 'feature.add', feature: s });
    bus.execute({ type: 'feature.add', feature: extrude(bus.doc, s, 10) });
    const f = sketch(bus.doc, 'XY');
    const pts: SketchFeature = { ...f, sketch: addPoint(f.sketch, 12, 4).sketch };
    bus.execute({ type: 'feature.add', feature: pts });
    const h = { ...hole(bus.doc, pts), diameter: 6, through: true };
    bus.execute({ type: 'feature.add', feature: h });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    const before = r.body!.measure.volume;
    const names = r.body!.mesh.faceNames;
    const bore = names.find((n) => n.startsWith(`${h.id}/`) && n.includes('bore'))!;
    expect(bore).toBeDefined();

    const a = { ...alignFace(bus.doc, 'concentric'), reference: 'Z' as const, faces: [bore] };
    bus.execute({ type: 'feature.add', feature: a });
    r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect(r.body!.measure.volume).toBeCloseTo(before, 3);
    expect([...r.body!.mesh.faceNames].sort()).toEqual([...names].sort());
    // Every point of the bore is now 3 mm from the Z axis.
    const m = r.body!.mesh;
    const i = m.faceNames.indexOf(bore);
    for (let t = m.faceRanges[i * 2]!; t < m.faceRanges[i * 2]! + m.faceRanges[i * 2 + 1]!; t++) {
      const v = m.indices[t]! * 3;
      expect(Math.hypot(m.positions[v]!, m.positions[v + 1]!)).toBeCloseTo(3, 3);
    }
  });
});
