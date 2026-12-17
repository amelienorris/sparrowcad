/**
 * Runs the conformance suite against the native C++ service, and checks that
 * both services give the same names and volumes for the same requests. Set
 * SPARROW_NATIVE_GEOMETRY to a built sparrow-geometry binary to enable it (CI
 * does). A binary built without Open CASCADE only gets the hello checks.
 */
import { describe, expect, it } from 'vitest';
import { GeometryClient, type GeometryRequest } from '@sparrowcad/protocol';
import { stdioTransport } from '@sparrowcad/protocol/stdio';
import { geometryConformance } from './conformance.js';
import { createNodeGeometryClient } from './node.js';

const bin = process.env.SPARROW_NATIVE_GEOMETRY;
const start = async () => new GeometryClient(stdioTransport(bin!));

let ops: string[] = [];
if (bin) {
  const probe = await start();
  ops = (await probe.hello()).ops;
  probe.close();
}
const modeling = ops.includes('extrude');

describe.skipIf(!bin)('native geometry service', () => {
  it('answers hello', async () => {
    const client = await start();
    try {
      await expect(client.hello()).resolves.toMatchObject({
        service: 'sparrowcad-geometry-native',
      });
      if (!modeling)
        await expect(client.request({ op: 'measure', shape: 's1' })).rejects.toMatchObject({
          code: 'UNSUPPORTED',
        });
    } finally {
      client.close();
    }
  });
});

if (bin && modeling) {
  geometryConformance('native service (Open CASCADE)', start);

  describe('native and WebAssembly services agree', () => {
    const steps: GeometryRequest[] = [
      {
        op: 'extrude',
        name: 'e1',
        depth: 10,
        direction: 'one',
        profile: {
          kind: 'region',
          plane: 'XZ',
          outer: {
            kind: 'segments',
            segments: [
              { kind: 'line', from: [0, 0], to: [30, 0], tag: 'b' },
              { kind: 'arc', from: [30, 0], mid: [37, 7], to: [30, 14], tag: 'a' },
              { kind: 'line', from: [30, 14], to: [0, 14], tag: 't' },
              { kind: 'line', from: [0, 14], to: [0, 0], tag: 'l' },
            ],
          },
          holes: [{ kind: 'circle', center: [12, 7], radius: 3, tag: 'h' }],
        },
      },
      {
        op: 'extrude',
        name: 'e2',
        depth: 6,
        direction: 'symmetric',
        profile: {
          kind: 'region',
          plane: 'XY',
          outer: { kind: 'circle', center: [30, 0], radius: 5, tag: 'c' },
          holes: [],
        },
      },
      {
        op: 'extrude',
        name: 'k1',
        depth: 4,
        direction: 'symmetric',
        profile: {
          kind: 'region',
          plane: 'XY',
          outer: {
            kind: 'segments',
            segments: [
              { kind: 'line', from: [4, -2], to: [8, -2], tag: 'b' },
              { kind: 'line', from: [8, -2], to: [8, 2], tag: 'r' },
              { kind: 'line', from: [8, 2], to: [4, 2], tag: 't' },
              { kind: 'line', from: [4, 2], to: [4, -2], tag: 'l' },
            ],
          },
          holes: [],
        },
      },
    ];

    const knob = {
      op: 'revolve',
      name: 'v1',
      angle: 270,
      axis: { origin: [0, 0], direction: [0, 1] },
      profile: {
        kind: 'region',
        plane: 'XZ',
        outer: {
          kind: 'segments',
          segments: [
            { kind: 'line', from: [2, 0], to: [6, 0], tag: 'b' },
            { kind: 'arc', from: [6, 0], mid: [8, 3], to: [6, 6], tag: 'a' },
            { kind: 'line', from: [6, 6], to: [2, 6], tag: 't' },
            { kind: 'line', from: [2, 6], to: [2, 0], tag: 'l' },
          ],
        },
        holes: [],
      },
    } as const;

    it('names a shell the same way', async () => {
      const wasm = (await createNodeGeometryClient()).client;
      const native = await start();
      try {
        const [a, b] = await Promise.all(
          [wasm, native].map(async (c) => {
            const { shape } = await c.request(knob);
            const s = await c.request({
              op: 'shell',
              shape,
              thickness: 0.5,
              faces: ['v1/start:a', 'v1/end:a'],
              name: 's1',
            });
            const mesh = await c.request({ op: 'tessellate', shape: s.shape });
            const m = await c.request({ op: 'measure', shape: s.shape });
            return {
              faces: [...mesh.faceNames].sort(),
              edges: [...mesh.edgeNames].sort(),
              v: m.volume,
            };
          }),
        );
        expect(b!.faces).toEqual(a!.faces);
        expect(b!.edges).toEqual(a!.edges);
        expect(b!.v).toBeCloseTo(a!.v, 2);
      } finally {
        native.close();
      }
    });

    it('names a revolve the same way', async () => {
      const wasm = (await createNodeGeometryClient()).client;
      const native = await start();
      try {
        const [a, b] = await Promise.all(
          [wasm, native].map(async (c) => {
            const { shape } = await c.request(knob);
            const mesh = await c.request({ op: 'tessellate', shape });
            const m = await c.request({ op: 'measure', shape });
            return {
              faces: [...mesh.faceNames].sort(),
              edges: [...mesh.edgeNames].sort(),
              v: m.volume,
            };
          }),
        );
        expect(b!.faces).toEqual(a!.faces);
        expect(b!.edges).toEqual(a!.edges);
        expect(b!.v).toBeCloseTo(a!.v, 3);
      } finally {
        native.close();
      }
    });

    it('names a loft the same way', async () => {
      const wasm = (await createNodeGeometryClient()).client;
      const native = await start();
      const req: GeometryRequest = {
        op: 'loft',
        name: 'L1',
        profiles: [knob.profile, { ...knob.profile, plane: 'XZ', offset: -12 }],
      };
      try {
        const [a, b] = await Promise.all(
          [wasm, native].map(async (c) => {
            const { shape } = await c.request(req);
            const mesh = await c.request({ op: 'tessellate', shape });
            const m = await c.request({ op: 'measure', shape });
            return { faces: [...mesh.faceNames].sort(), v: m.volume };
          }),
        );
        expect(a!.faces).toContain('L1/side:a');
        expect(b!.faces).toEqual(a!.faces);
        expect(b!.v).toBeCloseTo(a!.v, 3);
      } finally {
        native.close();
      }
    });

    it('names a sweep the same way', async () => {
      const wasm = (await createNodeGeometryClient()).client;
      const native = await start();
      const r45 = 10 * Math.SQRT1_2;
      const req: GeometryRequest = {
        op: 'sweep',
        name: 'S1',
        profile: {
          kind: 'region',
          plane: 'XZ',
          outer: {
            kind: 'segments',
            segments: [
              { kind: 'line', from: [-3, -3], to: [3, -3], tag: 'b' },
              { kind: 'line', from: [3, -3], to: [3, 3], tag: 'r' },
              { kind: 'line', from: [3, 3], to: [-3, 3], tag: 't' },
              { kind: 'line', from: [-3, 3], to: [-3, -3], tag: 'l' },
            ],
          },
          holes: [{ kind: 'circle', center: [0, 0], radius: 1.5, tag: 'h' }],
        },
        path: {
          plane: 'XY',
          segments: [
            { kind: 'line', from: [0, 0], to: [0, 20], tag: 'a' },
            { kind: 'arc', from: [0, 20], mid: [10 - r45, 20 + r45], to: [10, 30], tag: 'c' },
            { kind: 'line', from: [10, 30], to: [20, 30], tag: 'd' },
          ],
        },
      };
      try {
        const [a, b] = await Promise.all(
          [wasm, native].map(async (c) => {
            const { shape } = await c.request(req);
            const mesh = await c.request({ op: 'tessellate', shape });
            const m = await c.request({ op: 'measure', shape });
            return { faces: [...mesh.faceNames].sort(), v: m.volume };
          }),
        );
        expect(a!.faces).toContain('S1/side:r.c');
        expect(a!.faces).toContain('S1/side:h.d');
        expect(b!.faces).toEqual(a!.faces);
        // Pappus: area times path length.
        const exact = (36 - Math.PI * 2.25) * (30 + 5 * Math.PI);
        expect(a!.v).toBeCloseTo(exact, 0);
        expect(b!.v).toBeCloseTo(exact, 0);
      } finally {
        native.close();
      }
    });

    async function run(client: GeometryClient) {
      const a = await client.request(steps[0] as Extract<GeometryRequest, { op: 'extrude' }>);
      const b = await client.request(steps[1] as Extract<GeometryRequest, { op: 'extrude' }>);
      const k = await client.request(steps[2] as Extract<GeometryRequest, { op: 'extrude' }>);
      const joined = await client.request({ op: 'fuse', shapes: [a.shape, b.shape] });
      const fused = await client.request({ op: 'cut', shape: joined.shape, tools: [k.shape] });
      const before = await client.request({ op: 'tessellate', shape: fused.shape });
      const pick = before.edgeNames.filter((n) => n.includes('e1/end') && n.includes('side:b'));
      const filleted = await client.request({
        op: 'fillet',
        shape: fused.shape,
        radius: 1,
        edges: { kind: 'names', names: pick },
        name: 'f1',
      });
      const rounded = await client.request({ op: 'tessellate', shape: filleted.shape });
      const bevel = rounded.edgeNames.filter((n) => n.includes('e1/start') && n.includes('side:l'));
      const chamfered = await client.request({
        op: 'chamfer',
        shape: filleted.shape,
        distance: 1,
        edges: { kind: 'names', names: bevel },
        name: 'c1',
      });
      const mesh = await client.request({ op: 'tessellate', shape: chamfered.shape });
      const m = await client.request({ op: 'measure', shape: chamfered.shape });
      return {
        faces: [...mesh.faceNames].sort(),
        edges: [...mesh.edgeNames].sort(),
        volume: m.volume,
        pick: [...pick, ...bevel],
      };
    }

    it('names every face and edge the same way', async () => {
      const wasm = await run((await createNodeGeometryClient()).client);
      const native = await start();
      try {
        const out = await run(native);
        expect(out.pick).toEqual(wasm.pick);
        expect(out.faces).toEqual(wasm.faces);
        expect(out.edges).toEqual(wasm.edges);
        expect(out.volume).toBeCloseTo(wasm.volume, 3);
      } finally {
        native.close();
      }
    });
  });
}
