import { describe, expect, it } from 'vitest';
import { geometryConformance } from './conformance.js';
import { createNodeGeometryClient } from './node.js';

const started = createNodeGeometryClient();
geometryConformance('OCCT WebAssembly service', async () => (await started).client);

describe('WebAssembly service internals', () => {
  it('frees kernel handles on release', async () => {
    const { client, service } = await started;
    const { shape } = await client.request({
      op: 'extrude',
      profile: {
        kind: 'polygon',
        plane: 'XY',
        points: [
          [0, 0],
          [5, 0],
          [5, 5],
        ],
      },
      depth: 5,
      direction: 'one',
    });
    const before = service.liveShapes;
    await client.request({ op: 'release', shapes: [shape] });
    expect(service.liveShapes).toBe(before - 1);
  });
});
