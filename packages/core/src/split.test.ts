import { strFromU8, unzipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient, MeshData, ShapeId } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  MATERIALS,
  PEG_DEFAULTS,
  Rebuilder,
  addRectangle,
  createDocument,
  cutPieces,
  cutWords,
  extrude,
  rotation,
  sketch,
  solveStatic,
  suggestSplits,
  type IndexedMesh,
  write3mfObjects,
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

function volume(m: IndexedMesh): number {
  const P = m.vertices;
  let v = 0;
  for (let t = 0; t < m.triangles.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((q) => m.triangles[t + q]! * 3) as [number, number, number];
    v +=
      (P[a]! * (P[b + 1]! * P[c + 2]! - P[b + 2]! * P[c + 1]!) -
        P[a + 1]! * (P[b]! * P[c + 2]! - P[b + 2]! * P[c]!) +
        P[a + 2]! * (P[b]! * P[c + 1]! - P[b + 1]! * P[c]!)) /
      6;
  }
  return Math.abs(v);
}

describe('split for printing', () => {
  let geometry: GeometryClient;
  /** A bar along X, w × d × h mm. */
  const bar = async (w: number, d: number, hgt: number) => {
    const bus = new CommandBus(createDocument('Bar'));
    const s = sketch(bus.doc, 'XY');
    const r = { ...s, sketch: addRectangle(s.sketch, 0, 0, w, d).sketch };
    bus.execute({ type: 'feature.add', feature: r });
    bus.execute({ type: 'feature.add', feature: extrude(bus.doc, r, hgt) });
    const rebuilder = new Rebuilder(geometry);
    const built = await rebuilder.rebuild(bus.doc);
    const shape: ShapeId = built.body!.shape;
    return { shape, mesh: await rebuilder.mesh({ shape, key: `bar${w}x${d}x${hgt}` }) };
  };
  let long: { shape: ShapeId; mesh: MeshData };
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
    long = await bar(300, 40, 20);
  });

  it('leaves a part whole when it fits, turning it if it must', async () => {
    const { mesh } = await bar(100, 40, 20);
    expect(suggestSplits({ mesh, bed: [220, 220, 250] }).whole?.onBed).toEqual([0, 1, 2]);
    // 230 long only fits a 250 tall printer standing up.
    const tall = await bar(230, 30, 20);
    const advice = suggestSplits({ mesh: tall.mesh, bed: [200, 200, 250] });
    expect(advice.whole?.onBed[0]).toBe(2);
    expect(advice.plans).toEqual([]);
  });

  it('cuts a long bar once, near the middle, into pieces that fit', () => {
    const advice = suggestSplits({ mesh: long.mesh, bed: [220, 220, 220] });
    expect(advice.whole).toBeNull();
    const best = advice.plans[0]!;
    expect(best.pieces).toBe(2);
    expect(cutWords(best)).toBe('1 cut across X');
    expect(best.cuts[0]!.at).toBeGreaterThan(110);
    expect(best.cuts[0]!.at).toBeLessThan(190);
    expect(best.cuts[0]!.area).toBeCloseTo(800, -1);
    for (const b of best.boxes) expect(b.max[0] - b.min[0]).toBeLessThanOrEqual(216);
    // Other patterns are offered too, each different.
    const shapes = advice.plans.map(cutWords);
    expect(new Set(shapes).size).toBe(shapes.length);
  });

  it('moves the cut away from where the strength check found stress', () => {
    const r = solveStatic({
      mesh: long.mesh,
      fixed: [faceAt(long.mesh, 0, 0)],
      loaded: [faceAt(long.mesh, 0, 300)],
      force: [0, 0, -20],
      material: MATERIALS[0]!,
      cells: 6000,
    });
    const plain = suggestSplits({ mesh: long.mesh, bed: [250, 250, 250] }).plans[0]!;
    const aware = suggestSplits({ mesh: long.mesh, bed: [250, 250, 250], stress: r.cellStress });
    const cut = aware.plans[0]!.cuts[0]!;
    expect(aware.usedStress).toBe(true);
    // A cantilever is most stressed at the held end, so the cut moves toward the free end.
    expect(cut.at).toBeGreaterThan(plain.cuts[0]!.at + 30);
    expect(cut.stress).toBeLessThan(0.5);
  });

  it('says when no printer room is left', () => {
    expect(() => suggestSplits({ mesh: long.mesh, bed: [3, 3, 3] })).toThrow(
      'The printer has no room to print in.',
    );
  });

  it('builds pegs on one piece and sockets in the other', async () => {
    const advice = suggestSplits({
      mesh: long.mesh,
      bed: [220, 220, 220],
      pegs: PEG_DEFAULTS,
    });
    const plan = advice.plans[0]!;
    expect(plan.pegs).toHaveLength(2);
    expect(plan.unpegged).toBe(0);
    for (const p of plan.pegs) {
      expect(p.axis).toBe(0);
      expect(p.at[0]).toBeCloseTo(plan.cuts[0]!.at);
      expect(plan.boxes[p.low]!.max[0]).toBeCloseTo(p.at[0]);
    }
    const pieces = await cutPieces(geometry, long.shape, plan, 'Bar');
    expect(pieces.map((p) => p.name)).toEqual(['Bar piece 1', 'Bar piece 2']);
    const cut = plan.cuts[0]!.at;
    const peg = Math.PI * 2.5 ** 2 * 6;
    const socket = Math.PI * 2.7 ** 2 * 6.5;
    expect(volume(pieces[0]!.mesh)).toBeCloseTo(cut * 800 + 2 * peg, -1);
    expect(volume(pieces[1]!.mesh)).toBeCloseTo((300 - cut) * 800 - 2 * socket, -1);
    // Laid side by side on the bed, sitting on it.
    expect(pieces[0]!.transform.slice(9)).toEqual([0, 0, 0]);
    // The second starts past the first and its pegs, with a gap.
    expect(pieces[1]!.transform[9]! + cut).toBeCloseTo(cut + 6 + 10, 0);
    // One 3MF, one object per piece, each placed on the bed.
    const file = unzipSync(write3mfObjects(pieces, 'Bar'));
    const model = strFromU8(file['3D/3dmodel.model']!);
    expect(model.match(/<object /g)).toHaveLength(2);
    expect(model).toContain('<item objectid="2" transform="1 0 0 0 1 0 0 0 1 ');
  });

  it('only turns parts, never mirrors them', () => {
    for (const p of [
      [0, 1, 2],
      [1, 0, 2],
      [2, 1, 0],
      [1, 2, 0],
    ] as const) {
      const R = rotation(p);
      const det =
        R[0]![0]! * (R[1]![1]! * R[2]![2]! - R[1]![2]! * R[2]![1]!) -
        R[0]![1]! * (R[1]![0]! * R[2]![2]! - R[1]![2]! * R[2]![0]!) +
        R[0]![2]! * (R[1]![0]! * R[2]![1]! - R[1]![1]! * R[2]![0]!);
      expect(det).toBe(1);
    }
  });
});
