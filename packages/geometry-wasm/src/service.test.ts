import { beforeAll, describe, expect, it } from 'vitest';
import { GeometryServiceError, type GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from './node.js';
import type { OcctGeometryService } from './service.js';

let client: GeometryClient;
let service: OcctGeometryService;

beforeAll(async () => {
  ({ client, service } = await createNodeGeometryClient());
});

const rect = (w: number, h: number) =>
  ({
    kind: 'polygon',
    plane: 'XY',
    points: [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ],
  }) as const;

describe('OCCT geometry service', () => {
  it('says hello with the protocol version', async () => {
    const h = await client.hello();
    expect(h.kernel).toBe('occt-wasm');
    expect(h.ops).toContain('extrude');
  });

  it('extrudes a rectangle into a box of the right volume', async () => {
    const { shape } = await client.request({
      op: 'extrude',
      profile: rect(40, 20),
      depth: 10,
      direction: 'one',
    });
    const m = await client.request({ op: 'measure', shape });
    expect(m.volume).toBeCloseTo(8000, 3);
    expect(m.bbox.max[2]).toBeCloseTo(10, 6);
  });

  it('extrudes symmetric about the sketch plane', async () => {
    const { shape } = await client.request({
      op: 'extrude',
      profile: rect(10, 10),
      depth: 10,
      direction: 'symmetric',
    });
    const m = await client.request({ op: 'measure', shape });
    expect(m.bbox.min[2]).toBeCloseTo(-5, 6);
    expect(m.bbox.max[2]).toBeCloseTo(5, 6);
  });

  it('extrudes along each plane normal', async () => {
    const front = await client.request({
      op: 'extrude',
      profile: { ...rect(10, 10), plane: 'XZ' },
      depth: 4,
      direction: 'one',
    });
    const m = await client.request({ op: 'measure', shape: front.shape });
    expect(m.bbox.min[1]).toBeCloseTo(-4, 6);
  });

  it('extrudes a region with an arc edge and a round hole', async () => {
    const { shape } = await client.request({
      op: 'extrude',
      profile: {
        kind: 'region',
        plane: 'XY',
        // 20 x 10 rectangle whose right end is a half circle of radius 5.
        outer: {
          kind: 'segments',
          segments: [
            { kind: 'line', from: [0, 0], to: [20, 0] },
            { kind: 'arc', from: [20, 0], mid: [25, 5], to: [20, 10] },
            { kind: 'line', from: [20, 10], to: [0, 10] },
            { kind: 'line', from: [0, 10], to: [0, 0] },
          ],
        },
        holes: [{ kind: 'circle', center: [10, 5], radius: 2 }],
      },
      depth: 4,
      direction: 'one',
    });
    const m = await client.request({ op: 'measure', shape });
    const area = 200 + (Math.PI * 25) / 2 - Math.PI * 4;
    expect(m.volume).toBeCloseTo(area * 4, 1);
    expect(m.bbox.max[0]).toBeCloseTo(25, 4);
  });

  it('extrudes a full circle', async () => {
    const { shape } = await client.request({
      op: 'extrude',
      profile: {
        kind: 'region',
        plane: 'YZ',
        outer: { kind: 'circle', center: [0, 0], radius: 3 },
        holes: [],
      },
      depth: 10,
      direction: 'one',
    });
    const m = await client.request({ op: 'measure', shape });
    expect(m.volume).toBeCloseTo(Math.PI * 9 * 10, 2);
    expect(m.bbox.max[0]).toBeCloseTo(10, 4);
  });

  it('fuses two solids into one body', async () => {
    const a = await client.request({
      op: 'extrude',
      profile: rect(10, 10),
      depth: 10,
      direction: 'one',
    });
    const b = await client.request({
      op: 'extrude',
      profile: {
        kind: 'polygon',
        plane: 'XY',
        points: [
          [5, 0],
          [15, 0],
          [15, 10],
          [5, 10],
        ],
      },
      depth: 10,
      direction: 'one',
    });
    const f = await client.request({ op: 'fuse', shapes: [a.shape, b.shape] });
    const m = await client.request({ op: 'measure', shape: f.shape });
    expect(m.volume).toBeCloseTo(1500, 3);
  });

  it('fillets every edge and loses a little volume', async () => {
    const { shape } = await client.request({
      op: 'extrude',
      profile: rect(40, 20),
      depth: 10,
      direction: 'one',
    });
    const f = await client.request({ op: 'fillet', shape, radius: 2, edges: { kind: 'all' } });
    const m = await client.request({ op: 'measure', shape: f.shape });
    expect(m.volume).toBeLessThan(8000);
    expect(m.volume).toBeGreaterThan(7500);
  });

  it('reports a too-large fillet as a construction failure', async () => {
    const { shape } = await client.request({
      op: 'extrude',
      profile: rect(40, 20),
      depth: 10,
      direction: 'one',
    });
    const p = client.request({ op: 'fillet', shape, radius: 30, edges: { kind: 'all' } });
    await expect(p).rejects.toBeInstanceOf(GeometryServiceError);
    await expect(p).rejects.toMatchObject({ code: 'CONSTRUCTION_FAILED' });
  });

  it('tessellates into triangles and edge segments', async () => {
    const { shape } = await client.request({
      op: 'extrude',
      profile: rect(40, 20),
      depth: 10,
      direction: 'one',
    });
    const mesh = await client.request({ op: 'tessellate', shape });
    expect(mesh.indices.length % 3).toBe(0);
    expect(mesh.indices.length).toBeGreaterThanOrEqual(36);
    // A box has 12 straight edges: 12 segments of 2 points of 3 floats.
    expect(mesh.edges.length).toBe(12 * 6);
  });

  it('exports STEP and binary STL', async () => {
    const { shape } = await client.request({
      op: 'extrude',
      profile: rect(5, 5),
      depth: 5,
      direction: 'one',
    });
    const step = await client.request({ op: 'export', shape, format: 'step' });
    expect(new TextDecoder().decode(step.data.slice(0, 13))).toBe('ISO-10303-21;');
    const stl = await client.request({ op: 'export', shape, format: 'stl' });
    expect(stl.data.byteLength).toBeGreaterThan(84);
  });

  it('releases shapes and rejects unknown ids', async () => {
    const { shape } = await client.request({
      op: 'extrude',
      profile: rect(5, 5),
      depth: 5,
      direction: 'one',
    });
    const before = service.liveShapes;
    await expect(client.request({ op: 'release', shapes: [shape] })).resolves.toEqual({
      released: 1,
    });
    expect(service.liveShapes).toBe(before - 1);
    await expect(client.request({ op: 'measure', shape })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('rejects malformed requests', async () => {
    // @ts-expect-error deliberately malformed
    await expect(client.request({ op: 'extrude', depth: 3 })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });
});
