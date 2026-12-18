import { describe, expect, it } from 'vitest';
import type { MeshData } from '@sparrowcad/protocol';
import { CamError, makeToolpaths } from './index.js';

type Box = [number, number, number, number, number, number];

/** Triangles for some boxes; the height map only needs their union. */
function boxes(...list: Box[]): MeshData {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of list) {
    const b = positions.length / 3;
    for (const z of [z0, z1])
      for (const [x, y] of [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ])
        positions.push(x!, y!, z);
    const quads = [
      [0, 3, 2, 1],
      [4, 5, 6, 7],
      [0, 1, 5, 4],
      [1, 2, 6, 5],
      [2, 3, 7, 6],
      [3, 0, 4, 7],
    ];
    for (const [a, c, d, e] of quads) indices.push(b + a!, b + c!, b + d!, b + a!, b + d!, b + e!);
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(positions.length),
    indices: new Uint32Array(indices),
    edges: new Float32Array(),
    faceRanges: new Uint32Array(),
    faceNames: [],
    edgeRanges: new Uint32Array(),
    edgeNames: [],
  };
}

/** Distance from a point to an axis-aligned rectangle (0 inside). */
const toRect = (x: number, y: number, [x0, y0, x1, y1]: number[]) =>
  Math.hypot(Math.max(x0! - x, 0, x - x1!), Math.max(y0! - y, 0, y - y1!));

/** Every point along the cuts, a few per segment. */
function along(cuts: Float32Array, each = 4): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = 0; i < cuts.length; i += 6)
    for (let k = 0; k < each; k++) {
      const s = k / each;
      out.push([
        cuts[i]! + (cuts[i + 3]! - cuts[i]!) * s,
        cuts[i + 1]! + (cuts[i + 4]! - cuts[i + 1]!) * s,
        cuts[i + 2]!,
      ]);
    }
  return out;
}

describe('CNC toolpaths', () => {
  it('cuts a block out without touching it, climbing clockwise round the outside', () => {
    const r = makeToolpaths(boxes([0, 0, 0, 40, 20, 8]), { tool: 3, stepdown: 2 });
    expect(r.levels).toBe(5); // 6, 4, 2, 0 and 0.3 mm through
    const pts = along(r.cuts);
    let closest = Infinity;
    for (const [x, y] of pts) closest = Math.min(closest, toRect(x, y, [0, 0, 40, 20]));
    expect(closest).toBeGreaterThan(1.5 - 0.06);
    expect(closest).toBeLessThan(1.5 + 0.06);
    expect(Math.min(...pts.map((p) => p[2]))).toBeCloseTo(-0.3, 6);

    // The ring hugging the part at the top pass goes clockwise (negative area).
    const top = pts.filter((p) => p[2] === 6 && toRect(p[0], p[1], [0, 0, 40, 20]) < 2);
    let area = 0;
    for (let i = 0; i < top.length; i++) {
      const a = top[i]!;
      const b = top[(i + 1) % top.length]!;
      area += a[0] * b[1] - b[0] * a[1];
    }
    expect(area).toBeLessThan(0);
    const conventional = makeToolpaths(boxes([0, 0, 0, 40, 20, 8]), {
      tool: 3,
      stepdown: 2,
      climb: false,
    });
    expect(conventional.gcode).not.toBe(r.gcode);

    expect(r.gcode.startsWith('(SparrowCAD toolpath)')).toBe(true);
    expect(r.gcode).toContain('G21 G90');
    expect(r.gcode.trim().endsWith('M2')).toBe(true);
    const zs = [...r.gcode.matchAll(/Z(-?[\d.]+)/g)].map((m) => Number(m[1]));
    expect(Math.min(...zs)).toBeCloseTo(-8.3, 6);
    expect(r.origin).toEqual([0, 0, 8]);
  });

  it('clears a pocket to its floor and stays off the walls', () => {
    // A 40 × 40 × 8 plate with a 20 × 20 pocket 3 mm deep, as a base and four walls.
    const mesh = boxes(
      [0, 0, 0, 40, 40, 5],
      [0, 0, 5, 10, 40, 8],
      [30, 0, 5, 40, 40, 8],
      [10, 0, 5, 30, 10, 8],
      [10, 30, 5, 30, 40, 8],
    );
    const r = makeToolpaths(mesh, { tool: 4, stepdown: 2, stepover: 0.5, cutOut: false });
    const pts = along(r.cuts);
    expect(new Set(pts.map((p) => p[2]))).toEqual(new Set([6, 5]));
    for (const [x, y] of pts) {
      expect(x).toBeGreaterThan(12 - 0.06);
      expect(x).toBeLessThan(28 + 0.06);
      expect(y).toBeGreaterThan(12 - 0.06);
      expect(y).toBeLessThan(28 + 0.06);
    }
    // Every spot on the floor away from the corners is under the tool at some point.
    const floor: number[][] = [];
    for (let i = 0; i < r.cuts.length; i += 6)
      if (r.cuts[i + 2] === 5) floor.push([...r.cuts.slice(i, i + 6)]);
    const toSeg = (x: number, y: number, [ax, ay, , bx, by]: number[]) => {
      const dx = bx! - ax!;
      const dy = by! - ay!;
      const t = Math.max(
        0,
        Math.min(1, ((x - ax!) * dx + (y - ay!) * dy) / (dx * dx + dy * dy || 1)),
      );
      return Math.hypot(ax! + dx * t - x, ay! + dy * t - y);
    };
    for (let x = 10.2; x < 30; x += 0.5)
      for (let y = 10.2; y < 30; y += 0.5) {
        const corner = (x < 12 || x > 28) && (y < 12 || y > 28);
        if (corner) continue;
        const near = floor.some((sg) => toSeg(x, y, sg) <= 2 + 0.05);
        expect(near, `${x}, ${y}`).toBe(true);
      }
  });

  // Each toolpath run takes a moment, so these are split to keep every test well inside its time limit.
  const slot = () => boxes([0, 0, 0, 20, 20, 5], [0, 0, 5, 9, 20, 8], [11, 0, 5, 20, 20, 8]);

  it('says when the tool is too big for a pocket', () => {
    let error: unknown;
    try {
      makeToolpaths(slot(), { tool: 6, cutOut: false });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(CamError);
    expect((error as CamError).message).toMatch(/doesn.t fit/);
  });

  it('still cuts the outside when the tool misses a slot, and says how much it missed', () => {
    expect(makeToolpaths(slot(), { tool: 6 }).missed).toBeGreaterThan(20 * 1.5);
    expect(makeToolpaths(boxes([0, 0, 0, 40, 20, 8]), { tool: 3 }).missed).toBe(0);
  });

  it('says which setting is off', () => {
    expect(() => makeToolpaths(slot(), { stepdown: 0 })).toThrow(/Depth per pass/);
    expect(() => makeToolpaths(slot(), { tool: -1 })).toThrow(/tool needs a size/);
    expect(() => makeToolpaths(slot(), { stepover: 0.8 })).toThrow(/Stepover/);
  });
});
