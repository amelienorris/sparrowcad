import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient, MeshData } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  MATERIALS,
  Rebuilder,
  addRectangle,
  createDocument,
  extrude,
  safetyWords,
  sketch,
  solveStatic,
} from './index.js';

/** The face whose vertices all sit at this value on one axis. */
function faceAt(mesh: MeshData, axis: number, value: number): string {
  for (let f = 0; f < mesh.faceNames.length; f++) {
    const first = mesh.faceRanges[f * 2]!;
    const count = mesh.faceRanges[f * 2 + 1]!;
    let all = true;
    for (let t = first; t < first + count && all; t++)
      all = Math.abs(mesh.positions[mesh.indices[t]! * 3 + axis]! - value) < 1e-6;
    if (all) return mesh.faceNames[f]!;
  }
  throw new Error('no such face');
}

describe('strength check', () => {
  let geometry: GeometryClient;
  let mesh: MeshData;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
    // A 100 × 10 × 10 mm bar along X.
    const bus = new CommandBus(createDocument('Bar'));
    const s = sketch(bus.doc, 'XY');
    const bar = { ...s, sketch: addRectangle(s.sketch, 0, 0, 100, 10).sketch };
    bus.execute({ type: 'feature.add', feature: bar });
    bus.execute({ type: 'feature.add', feature: extrude(bus.doc, bar, 10) });
    const rebuilder = new Rebuilder(geometry);
    const r = await rebuilder.rebuild(bus.doc);
    mesh = await rebuilder.mesh({ shape: r.body!.shape, key: 'bar' });
  });

  it('bends a cantilever about as beam theory says', () => {
    const pla = MATERIALS.find((m) => m.id === 'pla')!;
    const r = solveStatic({
      mesh,
      fixed: [faceAt(mesh, 0, 0)],
      loaded: [faceAt(mesh, 0, 100)],
      force: [0, 0, -10],
      material: pla,
      cells: 6000,
    });
    const I = (10 * 10 ** 3) / 12;
    const deflection = (10 * 100 ** 3) / (3 * pla.E * I); // 1.14 mm
    const stress = (10 * 100 * 5) / I; // 6 MPa at the root
    expect(r.maxDisplacement).toBeGreaterThan(0.9 * deflection);
    expect(r.maxDisplacement).toBeLessThan(1.1 * deflection);
    expect(r.maxStress).toBeGreaterThan(0.7 * stress);
    expect(r.maxStress).toBeLessThan(1.5 * stress);
    expect(r.safety).toBeCloseTo(pla.yield / r.maxStress);
    expect(r.vertexStress).toHaveLength(mesh.positions.length / 3);
    expect(safetyWords(r.safety)).toMatch(/stronger than this load needs/);
  });

  it('pulls a bar in tension evenly', () => {
    const steel = MATERIALS.find((m) => m.id === 'steel')!;
    const r = solveStatic({
      mesh,
      fixed: [faceAt(mesh, 0, 0)],
      loaded: [faceAt(mesh, 0, 100)],
      force: [1000, 0, 0],
      material: steel,
      cells: 4000,
    });
    // σ = F/A = 10 MPa; δ = FL/(EA) = 0.005 mm. Held ends stiffen it a little.
    expect(r.maxDisplacement).toBeCloseTo(0.005, 3);
    expect(r.maxStress).toBeGreaterThan(8);
    expect(r.maxStress).toBeLessThan(16);
  });

  it('says what is missing', () => {
    const m = MATERIALS[0]!;
    expect(() =>
      solveStatic({ mesh, fixed: [], loaded: ['x'], force: [0, 0, -1], material: m }),
    ).toThrow('Nothing holds the part still.');
    const end = faceAt(mesh, 0, 0);
    expect(() =>
      solveStatic({ mesh, fixed: [end], loaded: [end], force: [0, 0, -1], material: m }),
    ).toThrow('The loaded faces are all held still.');
  });
});
