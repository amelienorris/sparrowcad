import { describe, expect, it } from 'vitest';
import { axisAngle } from '@sparrowcad/core';
import type { MeshData } from '@sparrowcad/protocol';
import { combine } from './components/AssemblyMode';

const tri = (): MeshData => ({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  indices: new Uint32Array([0, 1, 2]),
  edges: new Float32Array([0, 0, 0, 1, 0, 0]),
  faceRanges: new Uint32Array([0, 3]),
  faceNames: ['f/top'],
  edgeRanges: new Uint32Array([0, 1]),
  edgeNames: ['e'],
});

describe('combine', () => {
  it('places each part and prefixes its names', () => {
    const m = combine([
      { prefix: 'a|', mesh: tri(), placement: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } },
      {
        prefix: 'b|',
        mesh: tri(),
        placement: { position: [10, 0, 0], rotation: axisAngle([1, 0, 0], 180) },
      },
    ]);
    expect(m.faceNames).toEqual(['a|f/top', 'b|f/top']);
    expect(m.edgeNames).toEqual(['a|e', 'b|e']);
    expect([...m.indices]).toEqual([0, 1, 2, 3, 4, 5]);
    expect([...m.faceRanges]).toEqual([0, 3, 3, 3]);
    expect([...m.edgeRanges]).toEqual([0, 1, 1, 1]);
    // The second copy is turned over and moved along x.
    expect(m.positions[9]).toBeCloseTo(10);
    expect(m.positions[16]).toBeCloseTo(-1);
    expect(m.normals[11]).toBeCloseTo(-1);
  });
});
