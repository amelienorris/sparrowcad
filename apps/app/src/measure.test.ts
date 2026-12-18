import { describe, expect, it } from 'vitest';
import type { MeshData } from '@sparrowcad/protocol';
import {
  choosePick,
  closestPoints,
  cornersOf,
  dist,
  mm,
  shapeOf,
  toSegment2D,
  type Candidate,
} from './measure';

const quad = (z: number, x0 = 0, x1 = 10) => [
  [x0, 0, z, x1, 0, z, x1, 10, z],
  [x0, 0, z, x1, 10, z, x0, 10, z],
];

describe('closestPoints', () => {
  it('finds the gap between two parallel squares, square to them', () => {
    const a = { tris: quad(0).flat() };
    const b = { tris: quad(7, 3, 20).flat() };
    const [p, q] = closestPoints(a, b, [5, 5, 0]);
    expect(dist(p, q)).toBeCloseTo(7, 6);
    // Starts where the first pick was clicked.
    expect(p[0]).toBeCloseTo(5, 6);
    expect(q[2]).toBeCloseTo(7, 6);
  });

  it('measures a point to a segment', () => {
    const [p, q] = closestPoints({ point: [5, 3, 0] }, { segs: [0, 0, 0, 10, 0, 0] });
    expect(q).toEqual([5, 0, 0]);
    expect(dist(p, q)).toBeCloseTo(3, 9);
  });

  it('leaves a poor click start for a clearly closer pair', () => {
    const a = { segs: [0, 0, 0, 100, 0, 0] };
    const b = { segs: [100, 1, 0, 100, 50, 0] };
    const [p, q] = closestPoints(a, b, [0, 0, 0]);
    expect(dist(p, q)).toBeCloseTo(1, 6);
  });
});

describe('choosePick', () => {
  const c = (kind: Candidate['kind'], px: number, name: string = kind): Candidate => ({
    kind,
    name,
    at: [0, 0, 0],
    px,
  });
  it('prefers a corner, then an edge, near the cursor over the face', () => {
    const face = c('face', 0);
    expect(choosePick(face, [c('edge', 3)], [c('point', 5)])!.kind).toBe('point');
    expect(choosePick(face, [c('edge', 3)], [c('point', 20)])!.kind).toBe('edge');
    expect(choosePick(face, [c('edge', 12)], [])!.kind).toBe('face');
    expect(choosePick(null, [c('edge', 4, 'a'), c('edge', 2, 'b')], [])!.name).toBe('b');
  });
});

describe('helpers', () => {
  it('measures to a 2D segment', () => {
    expect(toSegment2D([5, 2], [0, 0], [10, 0])).toEqual({ d: 2, t: 0.5 });
    expect(toSegment2D([-3, 4], [0, 0], [10, 0]).d).toBe(5);
  });
  it('formats millimetres', () => {
    expect(mm(40)).toBe('40 mm');
    expect(mm(12.3456)).toBe('12.35 mm');
  });

  const mesh: MeshData = {
    positions: new Float32Array(quad(0).flat()),
    normals: new Float32Array(18),
    indices: new Uint32Array([0, 1, 2, 3, 4, 5]),
    faceRanges: new Uint32Array([0, 6]),
    faceNames: ['top'],
    // One straight edge in two segments, and a closed square loop.
    edges: new Float32Array([
      0, 0, 0, 5, 0, 0, 5, 0, 0, 10, 0, 0, 0, 0, 5, 1, 0, 5, 1, 1, 5, 0, 0, 5,
    ]),
    edgeRanges: new Uint32Array([0, 2, 2, 2]),
    edgeNames: ['a|b', 'loop'],
  };
  it('finds corners at the ends of open edges only', () => {
    expect(cornersOf(mesh)).toEqual([
      [0, 0, 0],
      [10, 0, 0],
    ]);
  });
  it('turns picks into mesh pieces', () => {
    const f = shapeOf(mesh, { kind: 'face', name: 'top', at: [0, 0, 0] });
    expect('tris' in f && f.tris.length).toBe(18);
    const e = shapeOf(mesh, { kind: 'edge', name: 'a|b', at: [0, 0, 0] });
    expect('segs' in e && e.segs.length).toBe(12);
  });
});
