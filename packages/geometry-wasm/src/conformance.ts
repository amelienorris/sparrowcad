/**
 * Protocol conformance suite: every geometry service runs these same tests.
 * The WebAssembly service runs them in service.test.ts, the native service in
 * native.test.ts. Behaviour, volumes and generated names must match.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  GeometryServiceError,
  type GeometryClient,
  type HoleCenter,
  type HoleSpec,
  type MeasureResult,
  type MeasureTarget,
} from '@sparrowcad/protocol';

export function geometryConformance(label: string, start: () => Promise<GeometryClient>) {
  let client: GeometryClient;
  beforeAll(async () => {
    client = await start();
  });

  describe(label, () => {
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

    describe('ops', () => {
      it('says hello with the protocol version', async () => {
        const h = await client.hello();
        expect(h.kernel).toMatch(/occt/);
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

      it('boxes round faces exactly, whether or not they reach furthest', async () => {
        // A ring: nothing but round faces, which reach furthest every way.
        const ring = await client.request({
          op: 'revolve',
          angle: 360,
          axis: { origin: [0, 0], direction: [0, 1] },
          profile: {
            kind: 'region',
            plane: 'XZ',
            outer: { kind: 'circle', center: [10, 0], radius: 3 },
            holes: [],
          },
        });
        const r = await client.request({ op: 'measure', shape: ring.shape });
        [-13, -13, -3].forEach((v, i) => expect(r.bbox.min[i]).toBeCloseTo(v, 4));
        [13, 13, 3].forEach((v, i) => expect(r.bbox.max[i]).toBeCloseTo(v, 4));
        // A plate with every edge rounded: the flats still reach furthest.
        const plate = await client.request({
          op: 'extrude',
          profile: rect(40, 20),
          depth: 10,
          direction: 'one',
        });
        const soft = await client.request({
          op: 'fillet',
          shape: plate.shape,
          radius: 2,
          edges: { kind: 'all' },
        });
        const s = await client.request({ op: 'measure', shape: soft.shape });
        [0, 0, 0].forEach((v, i) => expect(s.bbox.min[i]).toBeCloseTo(v, 4));
        [40, 20, 10].forEach((v, i) => expect(s.bbox.max[i]).toBeCloseTo(v, 4));
        // A ring on top of it: now a round face reaches furthest up.
        const up = await client.request({
          op: 'move',
          shape: ring.shape,
          position: [20, 10, 9],
          rotation: [0, 0, 0, 1],
        });
        const both = await client.request({ op: 'fuse', shapes: [soft.shape, up.shape] });
        const b = await client.request({ op: 'measure', shape: both.shape });
        [0, -3, 0].forEach((v, i) => expect(b.bbox.min[i]).toBeCloseTo(v, 4));
        [40, 23, 12].forEach((v, i) => expect(b.bbox.max[i]).toBeCloseTo(v, 4));
      });

      it('extrudes and revolves on an offset plane', async () => {
        const up = await client.request({
          op: 'extrude',
          profile: { ...rect(40, 20), offset: 5 },
          depth: 10,
          direction: 'one',
        });
        const a = await client.request({ op: 'measure', shape: up.shape });
        expect(a.volume).toBeCloseTo(8000, 3);
        expect(a.bbox.min[2]).toBeCloseTo(5, 6);
        expect(a.bbox.max[2]).toBeCloseTo(15, 6);
        // Front's normal is -Y, so an offset of 3 moves the ring to y = -3.
        const ring = await client.request({
          op: 'revolve',
          profile: {
            kind: 'polygon',
            plane: 'XZ',
            offset: 3,
            points: [
              [10, 0],
              [20, 0],
              [20, 5],
              [10, 5],
            ],
          },
          axis: { origin: [0, 0], direction: [0, 1] },
          angle: 360,
        });
        const b = await client.request({ op: 'measure', shape: ring.shape });
        expect(b.volume).toBeCloseTo(Math.PI * 300 * 5, 1);
        expect((b.bbox.min[1] + b.bbox.max[1]) / 2).toBeCloseTo(-3, 4);
      });

      it('revolves a rectangle into a ring', async () => {
        const { shape } = await client.request({
          op: 'revolve',
          profile: {
            kind: 'polygon',
            plane: 'XZ',
            points: [
              [10, 0],
              [20, 0],
              [20, 5],
              [10, 5],
            ],
          },
          axis: { origin: [0, 0], direction: [0, 1] },
          angle: 360,
        });
        const m = await client.request({ op: 'measure', shape });
        expect(m.volume).toBeCloseTo(Math.PI * (400 - 100) * 5, 1);
        expect(m.bbox.min[0]).toBeCloseTo(-20, 4);
        expect(m.bbox.max[2]).toBeCloseTo(5, 4);
      });

      it('rejects a revolve with no angle', async () => {
        await expect(
          client.request({
            op: 'revolve',
            profile: rect(5, 5),
            axis: { origin: [0, 0], direction: [0, 1] },
            angle: 0,
          }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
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

      it('cuts a tool out of a body', async () => {
        const body = await client.request({
          op: 'extrude',
          profile: rect(40, 20),
          depth: 10,
          direction: 'one',
        });
        const tool = await client.request({
          op: 'extrude',
          profile: {
            kind: 'region',
            plane: 'XY',
            outer: { kind: 'circle', center: [20, 10], radius: 5 },
            holes: [],
          },
          depth: 20,
          direction: 'symmetric',
        });
        const c = await client.request({ op: 'cut', shape: body.shape, tools: [tool.shape] });
        const m = await client.request({ op: 'measure', shape: c.shape });
        expect(m.volume).toBeCloseTo(8000 - Math.PI * 25 * 10, 2);
        expect(m.bbox.max[2]).toBeCloseTo(10, 6);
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

      it('chamfers every edge and loses a little volume', async () => {
        const { shape } = await client.request({
          op: 'extrude',
          profile: rect(40, 20),
          depth: 10,
          direction: 'one',
        });
        const c = await client.request({
          op: 'chamfer',
          shape,
          distance: 1,
          edges: { kind: 'all' },
        });
        const m = await client.request({ op: 'measure', shape: c.shape });
        expect(m.volume).toBeLessThan(8000);
        expect(m.volume).toBeGreaterThan(7800);
      });

      it('reports a fillet that would leave an invalid solid as a construction failure', async () => {
        const base = await client.request({
          op: 'extrude',
          profile: rect(40, 20),
          depth: 10,
          direction: 'one',
        });
        const post = await client.request({
          op: 'extrude',
          profile: {
            kind: 'polygon',
            plane: 'XY',
            points: [
              [18, 8],
              [22, 8],
              [22, 12],
              [18, 12],
            ],
          },
          depth: 40,
          direction: 'one',
        });
        const { shape } = await client.request({ op: 'fuse', shapes: [base.shape, post.shape] });
        for (const radius of [2.5, 5]) {
          const p = client.request({ op: 'fillet', shape, radius, edges: { kind: 'all' } });
          await expect(p).rejects.toMatchObject({ code: 'CONSTRUCTION_FAILED' });
        }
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

      it('composes moved copies into one shape', async () => {
        const { shape } = await client.request({
          op: 'extrude',
          profile: rect(40, 20),
          depth: 10,
          direction: 'one',
        });
        const quarter = Math.SQRT1_2;
        const both = await client.request({
          op: 'compose',
          parts: [
            { shape, position: [0, 0, 0], rotation: [0, 0, 0, 1], prefix: 'a:' },
            { shape, position: [100, 0, 0], rotation: [0, 0, quarter, quarter], prefix: 'b:' },
          ],
        });
        const m = await client.request({ op: 'measure', shape: both.shape });
        expect(m.volume).toBeCloseTo(16000, 3);
        // Turned a quarter about z, the second box spans x 80 to 100 and y 0 to 40.
        expect(m.bbox.min[0]).toBeCloseTo(0, 6);
        expect(m.bbox.max[0]).toBeCloseTo(100, 6);
        expect(m.bbox.max[1]).toBeCloseTo(40, 6);
        const mesh = await client.request({ op: 'tessellate', shape: both.shape });
        expect(mesh.faceNames.filter((n) => n.startsWith('a:'))).toHaveLength(6);
        expect(mesh.faceNames.filter((n) => n.startsWith('b:'))).toHaveLength(6);
        expect(m.solids).toBe(2);
        expect((await client.request({ op: 'measure', shape })).solids).toBe(1);

        // Without prefixes, faces that share a name are numbered apart.
        const twins = await client.request({
          op: 'compose',
          parts: [0, 100].map((x) => ({ shape, position: [x, 0, 0], rotation: [0, 0, 0, 1] })),
        });
        const names = (await client.request({ op: 'tessellate', shape: twins.shape })).faceNames;
        expect(new Set(names).size).toBe(12);
        expect(names.every((n) => /#[12]$/.test(n))).toBe(true);
      });

      it('projects visible and hidden lines for drawings', async () => {
        // A 40 x 20 x 10 block with a round hole down through it.
        const { shape } = await client.request({
          op: 'extrude',
          profile: {
            kind: 'region',
            plane: 'XY',
            outer: {
              kind: 'segments',
              segments: [
                { kind: 'line', from: [0, 0], to: [40, 0] },
                { kind: 'line', from: [40, 0], to: [40, 20] },
                { kind: 'line', from: [40, 20], to: [0, 20] },
                { kind: 'line', from: [0, 20], to: [0, 0] },
              ],
            },
            holes: [{ kind: 'circle', center: [20, 10], radius: 5 }],
          },
          depth: 10,
          direction: 'one',
        });
        const extent = (s: Float32Array) => {
          const xs = [...s].filter((_, i) => i % 2 === 0);
          const ys = [...s].filter((_, i) => i % 2 === 1);
          return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        };
        // From the front (looking along +y): x is x and up is z.
        const front = await client.request({
          op: 'project',
          shape,
          toward: [0, -1, 0],
          right: [1, 0, 0],
        });
        const [x0, x1, y0, y1] = extent(front.visible);
        expect(x0).toBeCloseTo(0, 4);
        expect(x1).toBeCloseTo(40, 4);
        expect(y0).toBeCloseTo(0, 4);
        expect(y1).toBeCloseTo(10, 4);
        // The hole shows as two dashed lines at x 15 and 25.
        // The hole shows as hidden upright lines at x 15 and 25.
        const upright = (s: Float32Array, x: number) =>
          [...Array(s.length / 4).keys()].some(
            (i) =>
              Math.abs(s[i * 4]! - x) < 1e-3 &&
              Math.abs(s[i * 4 + 2]! - x) < 1e-3 &&
              Math.abs(s[i * 4 + 1]! - s[i * 4 + 3]!) > 9.99,
          );
        expect(upright(front.hidden, 15)).toBe(true);
        expect(upright(front.hidden, 25)).toBe(true);
        expect(upright(front.visible, 15)).toBe(false);
        // From the top, y runs along the model's y.
        const top = await client.request({
          op: 'project',
          shape,
          toward: [0, 0, 1],
          right: [1, 0, 0],
        });
        expect(extent(top.visible)[3]).toBeCloseTo(20, 4);
        await expect(
          client.request({ op: 'project', shape, toward: [0, 0, 1], right: [0, 0, 1] }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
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
        await expect(client.request({ op: 'release', shapes: [shape] })).resolves.toEqual({
          released: 1,
        });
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

    describe('generated names', () => {
      /** A w x h rectangle with corner (x, 0) and sides tagged b, r, t, l. */
      const tagged = (w: number, h: number, x = 0) =>
        ({
          kind: 'region',
          plane: 'XY',
          outer: {
            kind: 'segments',
            segments: [
              { kind: 'line', from: [x, 0], to: [x + w, 0], tag: 'b' },
              { kind: 'line', from: [x + w, 0], to: [x + w, h], tag: 'r' },
              { kind: 'line', from: [x + w, h], to: [x, h], tag: 't' },
              { kind: 'line', from: [x, h], to: [x, 0], tag: 'l' },
            ],
          },
          holes: [],
        }) as const;

      const box = (w: number, h: number, name = 'e1', x = 0) =>
        client.request({
          op: 'extrude',
          profile: tagged(w, h, x),
          depth: 10,
          direction: 'one',
          name,
        });

      const mesh = async (shape: string) => client.request({ op: 'tessellate', shape });

      it('counts edges where material only touches', async () => {
        const a = await box(10, 10, 'a');
        const b = await box(10, 10, 'b', 10);
        expect((await client.request({ op: 'measure', shape: a.shape })).thinEdges).toBe(0);
        // A third block on top of the second only, touching the first along one edge.
        const up = await client.request({
          op: 'move',
          shape: (await box(10, 10, 'c')).shape,
          position: [10, 0, 10],
          rotation: [0, 0, 0, 1],
        });
        const both = await client.request({ op: 'fuse', shapes: [a.shape, up.shape] });
        const m = await client.request({ op: 'measure', shape: both.shape });
        expect(m.thinEdges).toBeGreaterThan(0);
        const side = await client.request({ op: 'fuse', shapes: [a.shape, b.shape] });
        expect((await client.request({ op: 'measure', shape: side.shape })).thinEdges).toBe(0);
      });

      it('takes rounds out and keeps the other names', async () => {
        const { shape } = await box(40, 20);
        const round = await client.request({
          op: 'fillet',
          shape,
          radius: 2,
          edges: { kind: 'all' },
          name: 'f1',
        });
        const names = (await mesh(round.shape)).faceNames;
        const rounds = names.filter((n) => !n.startsWith('e1/'));
        expect(rounds.length).toBeGreaterThan(0);
        const plain = await client.request({ op: 'defeature', shape: round.shape, faces: rounds });
        const m = await client.request({ op: 'measure', shape: plain.shape });
        expect(m.volume).toBeCloseTo(8000, 3);
        const out = await mesh(plain.shape);
        expect([...out.faceNames].sort()).toEqual(names.filter((n) => !rounds.includes(n)).sort());
        // The top face is still the top: all its points are at z = 10.
        const i = out.faceNames.indexOf('e1/end:b');
        const [first, count] = [out.faceRanges[i * 2]!, out.faceRanges[i * 2 + 1]!];
        for (let t = first; t < first + count; t++)
          expect(out.positions[out.indices[t]! * 3 + 2]).toBeCloseTo(10, 6);
        await expect(
          client.request({ op: 'defeature', shape: round.shape, faces: ['nope'] }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      });

      it('offsets faces and keeps their names', async () => {
        const { shape } = await box(40, 20);
        const names = (await mesh(shape)).faceNames;
        const top = 'e1/end:b';
        expect(names).toContain(top);
        const up = await client.request({ op: 'offset', shape, faces: [top], distance: 3 });
        const m = await client.request({ op: 'measure', shape: up.shape });
        expect(m.volume).toBeCloseTo(8000 * 1.3, 3);
        const upMesh = await mesh(up.shape);
        expect([...upMesh.faceNames].sort()).toEqual([...names].sort());
        // The named face is the one that moved: all its points are at z = 13.
        const i = upMesh.faceNames.indexOf(top);
        const [first, count] = [upMesh.faceRanges[i * 2]!, upMesh.faceRanges[i * 2 + 1]!];
        for (let t = first; t < first + count; t++)
          expect(upMesh.positions[upMesh.indices[t]! * 3 + 2]).toBeCloseTo(13, 6);
        const down = await client.request({ op: 'offset', shape, faces: [top], distance: -2 });
        expect((await client.request({ op: 'measure', shape: down.shape })).volume).toBeCloseTo(
          8000 * 0.8,
          3,
        );
        // Into the solid past the far side is not a solid any more.
        await expect(
          client.request({ op: 'offset', shape, faces: [top], distance: -12 }),
        ).rejects.toMatchObject({ code: 'CONSTRUCTION_FAILED' });
        await expect(
          client.request({ op: 'offset', shape, faces: ['nope'], distance: 1 }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      });

      it('lines faces up and keeps their names', async () => {
        const { shape } = await box(40, 20);
        const names = (await mesh(shape)).faceNames;
        const right = names.find((n) => n.endsWith(':r'))!;
        expect(right).toBeDefined();
        const pointsOf = async (s: string, face: string) => {
          const m = await mesh(s);
          const i = m.faceNames.indexOf(face);
          expect(i).toBeGreaterThanOrEqual(0);
          const [first, count] = [m.faceRanges[i * 2]!, m.faceRanges[i * 2 + 1]!];
          const pts: [number, number, number][] = [];
          for (let t = first; t < first + count; t++) {
            const v = m.indices[t]! * 3;
            pts.push([m.positions[v]!, m.positions[v + 1]!, m.positions[v + 2]!]);
          }
          return { pts, names: m.faceNames };
        };
        const tilted = await client.request({
          op: 'draft',
          shape,
          faces: [right],
          angle: 10,
          plane: 'XY',
        });
        const xs = (await pointsOf(tilted.shape, right)).pts.map((p) => p[0]);
        expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(1);
        const square = async (to: 'parallel' | 'perpendicular', reference: object) => {
          const out = await client.request({
            op: 'align',
            shape: tilted.shape,
            face: right,
            to,
            reference: reference as { normal: [number, number, number] },
          });
          const { pts, names: after } = await pointsOf(out.shape, right);
          const x = pts.map((p) => p[0]);
          expect(Math.max(...x) - Math.min(...x)).toBeLessThan(1e-6);
          expect([...after].sort()).toEqual([...names].sort());
        };
        await square('parallel', { normal: [1, 0, 0] });
        await square('parallel', { face: names.find((n) => n.endsWith(':l'))! });
        await square('perpendicular', { face: 'e1/end:b' });
        await expect(
          client.request({
            op: 'align',
            shape: tilted.shape,
            face: right,
            to: 'parallel',
            reference: { face: 'e1/end:b' },
          }),
        ).rejects.toMatchObject({ code: 'CONSTRUCTION_FAILED' });
        await expect(
          client.request({
            op: 'align',
            shape,
            face: 'nope',
            to: 'parallel',
            reference: { normal: [1, 0, 0] },
          }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      });

      it('moves a hole onto another axis and keeps its names', async () => {
        const { shape } = await box(40, 20);
        const one = await client.request({
          op: 'hole',
          shape,
          plane: 'XY',
          start: 10,
          centers: [{ at: [10, 10], tag: 'p' }],
          hole: { diameter: 4, depth: 6, counterbore: { diameter: 8, depth: 2 } },
          name: 'k1',
        });
        const two = await client.request({
          op: 'hole',
          shape: one.shape,
          plane: 'XY',
          start: 10,
          centers: [{ at: [30, 10], tag: 'p' }],
          hole: { diameter: 6, depth: 10 },
          name: 'k2',
        });
        const before = await client.request({ op: 'measure', shape: two.shape });
        const names = (await mesh(two.shape)).faceNames;
        const bore = names.find((n) => n.startsWith('k1/side:bore'))!;
        const other = names.find((n) => n.startsWith('k2/side:bore'))!;
        expect(bore && other).toBeTruthy();
        const check = async (s: string, cx: number, cy: number) => {
          const m = await client.request({ op: 'measure', shape: s });
          expect(m.volume).toBeCloseTo(before.volume, 3);
          const out = await mesh(s);
          expect([...out.faceNames].sort()).toEqual([...names].sort());
          for (const [face, r] of [
            [bore, 2],
            [names.find((n) => n.startsWith('k1/side:cbore'))!, 4],
          ] as const) {
            const i = out.faceNames.indexOf(face);
            const [first, count] = [out.faceRanges[i * 2]!, out.faceRanges[i * 2 + 1]!];
            for (let t = first; t < first + count; t++) {
              const v = out.indices[t]! * 3;
              const d = Math.hypot(out.positions[v]! - cx, out.positions[v + 1]! - cy);
              expect(d).toBeCloseTo(r, 3);
            }
          }
        };
        const onto = await client.request({
          op: 'align',
          shape: two.shape,
          face: bore,
          to: 'concentric',
          reference: { axis: { origin: [20, 5, 0], direction: [0, 0, 1] } },
        });
        await check(onto.shape, 20, 5);
        // Onto another hole's axis it cuts into that hole, so the volume changes.
        const shared = await client.request({
          op: 'align',
          shape: onto.shape,
          face: bore,
          to: 'concentric',
          reference: { face: other },
        });
        const m = await client.request({ op: 'measure', shape: shared.shape });
        expect(m.volume).toBeGreaterThan(before.volume);
        await expect(
          client.request({
            op: 'align',
            shape: two.shape,
            face: bore,
            to: 'concentric',
            reference: { axis: { origin: [0, 0, 0], direction: [1, 0, 0] } },
          }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
        await expect(
          client.request({
            op: 'align',
            shape: two.shape,
            face: 'e1/end:b',
            to: 'concentric',
            reference: { face: other },
          }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      });

      it('moves a boss onto another axis', async () => {
        const { shape } = await box(40, 20);
        const peg = await client.request({
          op: 'extrude',
          profile: {
            kind: 'region',
            plane: 'XY',
            offset: 10,
            outer: { kind: 'circle', center: [10, 10], radius: 3, tag: 'c' },
            holes: [],
          },
          depth: 5,
          direction: 'one',
          name: 'p1',
        });
        const both = await client.request({ op: 'fuse', shapes: [shape, peg.shape] });
        const before = await client.request({ op: 'measure', shape: both.shape });
        const names = (await mesh(both.shape)).faceNames;
        const side = names.find((n) => n.startsWith('p1/side'))!;
        expect(side).toBeDefined();
        const out = await client.request({
          op: 'align',
          shape: both.shape,
          face: side,
          to: 'concentric',
          reference: { axis: { origin: [30, 10, 0], direction: [0, 0, -1] } },
        });
        const m = await client.request({ op: 'measure', shape: out.shape });
        expect(m.volume).toBeCloseTo(before.volume, 3);
        expect(m.bbox.max[2]).toBeCloseTo(15, 6);
        expect([...(await mesh(out.shape)).faceNames].sort()).toEqual([...names].sort());
      });

      it('reflects an opposite-hand copy that keeps its face names', async () => {
        const { shape } = await box(40, 20);
        const flipped = await client.request({ op: 'reflect', shape, plane: 'YZ' });
        const m = await client.request({ op: 'measure', shape: flipped.shape });
        // Still a proper solid: a mirror turned inside out would measure negative.
        expect(m.volume).toBeCloseTo(8000, 3);
        expect(m.bbox.min.map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual([-40, 0, 0]);
        expect(m.bbox.max.map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual([0, 20, 10]);
        expect([...(await mesh(flipped.shape)).faceNames].sort()).toEqual(
          [...(await mesh(shape)).faceNames].sort(),
        );
        // Features still work on it.
        const round = await client.request({
          op: 'fillet',
          shape: flipped.shape,
          radius: 1,
          edges: { kind: 'all' },
        });
        expect((await client.request({ op: 'measure', shape: round.shape })).volume).toBeLessThan(
          8000,
        );
      });

      it('moves a copy that keeps its face names', async () => {
        const { shape } = await box(40, 20);
        const s = Math.SQRT1_2;
        // A quarter turn round Z, then 5 mm up.
        const moved = await client.request({
          op: 'move',
          shape,
          position: [0, 0, 5],
          rotation: [0, 0, s, s],
        });
        const m = await client.request({ op: 'measure', shape: moved.shape });
        expect(m.volume).toBeCloseTo(8000, 3);
        expect(m.bbox.min.map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual([-20, 0, 5]);
        expect(m.bbox.max.map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual([0, 40, 15]);
        expect([...(await mesh(moved.shape)).faceNames].sort()).toEqual(
          [...(await mesh(shape)).faceNames].sort(),
        );
        // Features work on the moved copy, and turning it back lines it up again.
        const cut = await client.request({
          op: 'hole',
          shape: moved.shape,
          plane: 'XY',
          start: 15,
          centers: [{ at: [-10, 20], tag: 'p' }],
          hole: { diameter: 4, depth: 30 },
        });
        const back = await client.request({
          op: 'move',
          shape: cut.shape,
          position: [0, 0, -5],
          rotation: [0, 0, -s, s],
        });
        const b = await client.request({ op: 'measure', shape: back.shape });
        expect(b.bbox.max[0]).toBeCloseTo(40, 6);
        expect(b.volume).toBeCloseTo(8000 - Math.PI * 4 * 10, 1);
        await expect(
          client.request({ op: 'move', shape, position: [0, 0, 0], rotation: [0, 0, 0, 2] }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      });

      it('names extrude faces after the sketch curves and caps', async () => {
        const { shape } = await box(40, 20);
        const m = await mesh(shape);
        expect([...m.faceNames].sort()).toEqual([
          'e1/end:b',
          'e1/side:b',
          'e1/side:l',
          'e1/side:r',
          'e1/side:t',
          'e1/start:b',
        ]);
        expect(m.faceRanges.length).toBe(12);
        expect(m.edgeNames).toHaveLength(12);
        expect(new Set(m.edgeNames).size).toBe(12);
        expect(m.edgeNames).toContain('e1/end:b|e1/side:r');
        expect(m.edgeNames).toContain('e1/side:b|e1/side:l');
        // Ranges cover every segment exactly once.
        let total = 0;
        for (let i = 1; i < m.edgeRanges.length; i += 2) total += m.edgeRanges[i]!;
        expect(total).toBe(m.edges.length / 6);
      });

      it('keeps the same names when the sketch changes size', async () => {
        const a = await mesh((await box(40, 20)).shape);
        const b = await mesh((await box(15, 50)).shape);
        expect([...b.edgeNames].sort()).toEqual([...a.edgeNames].sort());
      });

      it('names a circle side and its seam', async () => {
        const { shape } = await client.request({
          op: 'extrude',
          profile: {
            kind: 'region',
            plane: 'XY',
            outer: { kind: 'circle', center: [0, 0], radius: 3, tag: 'c' },
            holes: [],
          },
          depth: 5,
          direction: 'symmetric',
          name: 'e2',
        });
        const m = await mesh(shape);
        expect([...m.faceNames].sort()).toEqual(['e2/end:c', 'e2/side:c', 'e2/start:c']);
        expect(m.edgeNames).toContain('e2/side:c|seam');
        expect(m.edgeNames).toContain('e2/end:c|e2/side:c');
      });

      it('names a partial revolve after its curves and caps', async () => {
        const { shape } = await client.request({
          op: 'revolve',
          profile: { ...tagged(10, 5, 10), plane: 'XZ' },
          axis: { origin: [0, 0], direction: [0, 1] },
          angle: 90,
          name: 'r1',
        });
        const v = await client.request({ op: 'measure', shape });
        expect(v.volume).toBeCloseTo((Math.PI * (400 - 100) * 5) / 4, 1);
        const m = await mesh(shape);
        expect([...m.faceNames].sort()).toEqual([
          'r1/end:b',
          'r1/side:b',
          'r1/side:l',
          'r1/side:r',
          'r1/side:t',
          'r1/start:b',
        ]);
        const full = await client.request({
          op: 'revolve',
          profile: { ...tagged(10, 5, 10), plane: 'XZ' },
          axis: { origin: [0, 0], direction: [0, 1] },
          angle: 360,
          name: 'r2',
        });
        const ring = await mesh(full.shape);
        expect(ring.faceNames.some((n) => n.includes('start') || n.includes('end'))).toBe(false);
        expect(ring.faceNames.filter((n) => n.startsWith('r2/side:'))).toHaveLength(4);
      });

      it('sweeps a circle along a bent path, and names it', async () => {
        const r45 = 10 * Math.SQRT1_2;
        const { shape } = await client.request({
          op: 'sweep',
          profile: {
            kind: 'region',
            plane: 'XZ',
            outer: { kind: 'circle', center: [0, 0], radius: 2, tag: 'c' },
            holes: [],
          },
          path: {
            plane: 'XY',
            segments: [
              { kind: 'line', from: [0, 0], to: [0, 20], tag: 'a' },
              { kind: 'arc', from: [0, 20], mid: [10 - r45, 20 + r45], to: [10, 30], tag: 'b' },
              { kind: 'line', from: [10, 30], to: [30, 30], tag: 'd' },
            ],
          },
          name: 'S1',
        });
        const v = await client.request({ op: 'measure', shape });
        // Pappus: area times path length.
        expect(v.volume).toBeCloseTo(Math.PI * 4 * (40 + 5 * Math.PI), 0);
        const m = await mesh(shape);
        expect([...m.faceNames].sort()).toEqual([
          'S1/end:c',
          'S1/side:c.a',
          'S1/side:c.b',
          'S1/side:c.d',
          'S1/start:c',
        ]);
      });

      it('sweeps a tube round a square corner, holes and all', async () => {
        const { shape } = await client.request({
          op: 'sweep',
          profile: {
            kind: 'region',
            plane: 'XZ',
            outer: { kind: 'circle', center: [0, 0], radius: 3, tag: 'o' },
            holes: [{ kind: 'circle', center: [0, 0], radius: 2, tag: 'i' }],
          },
          path: {
            plane: 'XY',
            segments: [
              { kind: 'line', from: [0, 0], to: [0, 20], tag: 'a' },
              { kind: 'line', from: [0, 20], to: [20, 20], tag: 'b' },
            ],
          },
          name: 'T1',
        });
        const v = await client.request({ op: 'measure', shape });
        expect(v.volume).toBeCloseTo(Math.PI * 5 * 40, 1);
        const m = await mesh(shape);
        expect([...m.faceNames].sort()).toEqual([
          'T1/end:o',
          'T1/side:i.a',
          'T1/side:i.b',
          'T1/side:o.a',
          'T1/side:o.b',
          'T1/start:o',
        ]);
        await expect(
          client.request({ op: 'sweep', profile: {}, path: {} } as never),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      });

      it('lofts a square into a smaller square and a circle, and names it', async () => {
        const small = {
          kind: 'polygon' as const,
          plane: 'XY' as const,
          offset: 20,
          points: [
            [5, 5],
            [15, 5],
            [15, 15],
            [5, 15],
          ] as [number, number][],
        };
        const { shape } = await client.request({
          op: 'loft',
          profiles: [tagged(20, 20), small],
          ruled: true,
          name: 'L1',
        });
        const v = await client.request({ op: 'measure', shape });
        // A frustum: h/3 (A1 + A2 + sqrt(A1 A2)).
        expect(v.volume).toBeCloseTo((20 / 3) * (400 + 100 + 200), 1);
        const m = await mesh(shape);
        expect([...m.faceNames].sort()).toEqual([
          'L1/end:b',
          'L1/side:b',
          'L1/side:l',
          'L1/side:r',
          'L1/side:t',
          'L1/start:b',
        ]);
        const round = await client.request({
          op: 'loft',
          profiles: [
            tagged(20, 20),
            {
              kind: 'region',
              plane: 'XY',
              offset: 30,
              outer: { kind: 'circle', center: [10, 10], radius: 6, tag: 'c' },
              holes: [],
            },
          ],
          name: 'L2',
        });
        const r = await client.request({ op: 'measure', shape: round.shape });
        expect(r.bbox.max[2]).toBeCloseTo(30, 4);
        expect(r.volume).toBeGreaterThan(30 * Math.PI * 36);
        expect(r.volume).toBeLessThan(30 * 400);
        await expect(
          client.request({ op: 'loft', profiles: [tagged(20, 20)] } as never),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      });

      it('fillets only the named edges', async () => {
        const { shape } = await box(40, 20);
        const f = await client.request({
          op: 'fillet',
          shape,
          radius: 2,
          edges: { kind: 'names', names: ['e1/end:b|e1/side:b'] },
          name: 'f1',
        });
        const v = await client.request({ op: 'measure', shape: f.shape });
        // One 40 mm edge loses (1 - pi/4) r^2 of cross section.
        expect(v.volume).toBeCloseTo(8000 - 40 * (1 - Math.PI / 4) * 4, 3);
        const m = await mesh(f.shape);
        expect(m.faceNames).toContain('f1/round:e1/end:b&e1/side:b');
        expect(m.faceNames).toContain('e1/side:b');
        expect(m.faceNames).toHaveLength(7);
      });

      it('chamfers only the named edges', async () => {
        const { shape } = await box(40, 20);
        const c = await client.request({
          op: 'chamfer',
          shape,
          distance: 2,
          edges: { kind: 'names', names: ['e1/end:b|e1/side:b'] },
          name: 'k1',
        });
        const v = await client.request({ op: 'measure', shape: c.shape });
        // One 40 mm edge loses a right triangle with legs of 2 mm.
        expect(v.volume).toBeCloseTo(8000 - 40 * 2, 3);
        const m = await mesh(c.shape);
        expect(m.faceNames).toContain('k1/bevel:e1/end:b&e1/side:b');
        expect(m.faceNames).toHaveLength(7);
        expect(m.edgeNames).toContain('e1/end:b|k1/bevel:e1/end:b&e1/side:b');
      });

      it('shells a box open at the top and names the inside', async () => {
        const { shape } = await box(40, 20);
        const s = await client.request({
          op: 'shell',
          shape,
          thickness: 2,
          faces: ['e1/end:b'],
          name: 'h1',
        });
        const v = await client.request({ op: 'measure', shape: s.shape });
        expect(v.volume).toBeCloseTo(8000 - 36 * 16 * 8, 3);
        const m = await mesh(s.shape);
        expect([...m.faceNames].sort()).toEqual([
          'e1/end:b',
          'e1/side:b',
          'e1/side:l',
          'e1/side:r',
          'e1/side:t',
          'e1/start:b',
          'h1/inner:e1/side:b',
          'h1/inner:e1/side:l',
          'h1/inner:e1/side:r',
          'h1/inner:e1/side:t',
          'h1/inner:e1/start:b',
        ]);
        await expect(
          client.request({ op: 'shell', shape, thickness: 2, faces: ['e1/end:x'] }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'missing faces: e1/end:x' });
      });

      it('measures distance and angle between faces, edges and points', async () => {
        const { shape } = await box(40, 20);
        const d = (a: MeasureTarget, b: MeasureTarget) =>
          client.request({ op: 'distance', shape, a, b });
        // Opposite sides: 40 apart, parallel.
        const sides = await d({ face: 'e1/side:l' }, { face: 'e1/side:r' });
        expect(sides.distance).toBeCloseTo(40, 6);
        expect(sides.angle).toBeCloseTo(0, 6);
        // Neighbouring sides touch at a corner, square to each other.
        const corner = await d({ face: 'e1/side:b' }, { face: 'e1/side:r' });
        expect(corner.distance).toBeCloseTo(0, 6);
        expect(corner.angle).toBeCloseTo(90, 6);
        // A vertical edge and the top: touching, line square to the plane.
        const edge = await d({ edge: 'e1/side:b|e1/side:l' }, { face: 'e1/end:b' });
        expect(edge.distance).toBeCloseTo(0, 6);
        expect(edge.angle).toBeCloseTo(90, 6);
        // Two parallel edges on the top, 20 apart.
        const edges = await d({ edge: 'e1/end:b|e1/side:b' }, { edge: 'e1/end:b|e1/side:t' });
        expect(edges.distance).toBeCloseTo(20, 6);
        expect(edges.angle).toBeCloseTo(0, 6);
        // A point above the top, 5 mm clear; no angle to a point.
        const point = await d({ point: [10, 10, 15] }, { face: 'e1/end:b' });
        expect(point.distance).toBeCloseTo(5, 6);
        expect(point.angle).toBeUndefined();
        await expect(d({ face: 'e1/end:x' }, { face: 'e1/end:b' })).rejects.toMatchObject({
          code: 'NOT_FOUND',
          message: 'missing faces: e1/end:x',
        });
        await expect(
          client.request({
            op: 'distance',
            shape,
            a: { face: 'x', edge: 'y' },
            b: { point: [0, 0, 0] },
          } as never),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      });

      it('measures wall thickness into the material', async () => {
        const { shape } = await box(40, 20);
        const s = await client.request({
          op: 'shell',
          shape,
          thickness: 2,
          faces: ['e1/end:b'],
          name: 'h1',
        });
        const t = (face: string, at: [number, number, number]) =>
          client.request({ op: 'thickness', shape: s.shape, face, at });
        const wall = await t('e1/side:l', [0, 10, 5]);
        expect(wall.thickness).toBeCloseTo(2, 4);
        expect(wall.exit![0]).toBeCloseTo(2, 4);
        const inner = await t('h1/inner:e1/side:r', [38, 10, 5]);
        expect(inner.thickness).toBeCloseTo(2, 4);
        const floor = await t('e1/start:b', [20, 10, 0]);
        expect(floor.thickness).toBeCloseTo(2, 4);
        // Solid box: straight through.
        const full = await client.request({
          op: 'thickness',
          shape,
          face: 'e1/end:b',
          at: [20, 10, 10],
        });
        expect(full.thickness).toBeCloseTo(10, 4);
      });

      it('drafts the sides of a box so it narrows upward, keeping their names', async () => {
        const { shape } = await box(20, 20);
        const sides = ['e1/side:b', 'e1/side:l', 'e1/side:r', 'e1/side:t'];
        const d = await client.request({
          op: 'draft',
          shape,
          faces: sides,
          angle: 5,
          plane: 'XY',
          name: 'd1',
        });
        const v = await client.request({ op: 'measure', shape: d.shape });
        const t = 20 - 2 * 10 * Math.tan((5 * Math.PI) / 180);
        // A frustum: h/3 (A1 + A2 + sqrt(A1 A2)).
        expect(v.volume).toBeCloseTo((10 / 3) * (400 + t * t + 20 * t), 2);
        expect(v.bbox.min[0]).toBeCloseTo(0, 4);
        expect(v.bbox.max[0]).toBeCloseTo(20, 4);
        const m = await mesh(d.shape);
        expect([...m.faceNames].sort()).toEqual(['e1/end:b', ...sides, 'e1/start:b']);
        // Neutral plane at the top: the top keeps its size and the bottom grows.
        const up = await client.request({
          op: 'draft',
          shape,
          faces: sides,
          angle: 5,
          plane: 'XY',
          offset: 10,
        });
        const u = await client.request({ op: 'measure', shape: up.shape });
        expect(u.bbox.max[0]).toBeCloseTo(20 + 10 * Math.tan((5 * Math.PI) / 180), 4);
        await expect(
          client.request({ op: 'draft', shape, faces: ['e1/side:x'], angle: 5, plane: 'XY' }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      });

      it('bulges a flat face out and in, keeping the edges where they are', async () => {
        const { shape } = await box(20, 20);
        const out = await client.request({
          op: 'bulge',
          shape,
          face: 'e1/end:b',
          height: 4,
          name: 'b1',
        });
        const up = await client.request({ op: 'measure', shape: out.shape });
        expect(up.volume).toBeGreaterThan(4000 + 0.25 * 400 * 4);
        expect(up.volume).toBeLessThan(4000 + 0.6 * 400 * 4);
        expect(up.bbox.max[2]).toBeGreaterThan(13.9);
        expect(up.bbox.max[2]).toBeLessThan(14.5);
        expect(up.bbox.max[0]).toBeCloseTo(20, 3);
        const m = await mesh(out.shape);
        expect([...m.faceNames].sort()).toEqual([
          'b1/top',
          'e1/side:b',
          'e1/side:l',
          'e1/side:r',
          'e1/side:t',
          'e1/start:b',
        ]);
        const dip = await client.request({ op: 'bulge', shape, face: 'e1/end:b', height: -3 });
        const down = await client.request({ op: 'measure', shape: dip.shape });
        expect(down.volume).toBeLessThan(4000 - 0.25 * 400 * 3);
        expect(down.volume).toBeGreaterThan(4000 - 0.6 * 400 * 3);
        expect(down.bbox.max[2]).toBeCloseTo(10, 3);
        expect([...(await mesh(dip.shape)).faceNames]).toContain('bulge/top');
        // A second face of the same body, as one feature with two picks asks for.
        const both = await client.request({
          op: 'bulge',
          shape: dip.shape,
          face: 'e1/start:b',
          height: -2,
        });
        expect(
          (await mesh(both.shape)).faceNames.filter((n) => /^bulge\/top#[12]$/.test(n)),
        ).toHaveLength(2);

        const tool = await client.request({
          op: 'extrude',
          profile: {
            kind: 'polygon',
            plane: 'XY',
            points: [
              [5, 5],
              [15, 5],
              [15, 15],
              [5, 15],
            ],
          },
          depth: 30,
          direction: 'symmetric',
        });
        const holed = await client.request({ op: 'cut', shape, tools: [tool.shape] });
        await expect(
          client.request({ op: 'bulge', shape: holed.shape, face: 'e1/end:b', height: 2 }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
        await expect(
          client.request({ op: 'bulge', shape, face: 'e1/end:x', height: 2 }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'missing faces: e1/end:x' });
      });

      it('threads a shaft and a bore, where the service can', async () => {
        if (!(await client.hello()).ops.includes('thread')) {
          await expect(
            client.request({ op: 'thread', shape: 'x', face: 'f', pitch: 1 }),
          ).rejects.toMatchObject({ code: 'UNSUPPORTED' });
          return;
        }
        const rod = await client.request({
          op: 'extrude',
          profile: {
            kind: 'region',
            plane: 'XY',
            outer: { kind: 'circle', center: [0, 0], radius: 5, tag: 'c' },
            holes: [],
          },
          depth: 20,
          direction: 'one',
          name: 's1',
        });
        const t = await client.request({
          op: 'thread',
          shape: rod.shape,
          face: 's1/side:c',
          pitch: 1,
          name: 't1',
        });
        const v = await client.request({ op: 'measure', shape: t.shape });
        // Pappus, turn by turn: the groove's area round its centroid, 20 turns.
        const d = (5 / 16) * Math.sqrt(3);
        const area = (9 / 16) * d;
        const rc = 5 - (d * (0.25 * 2 + 0.875)) / (3 * 1.125);
        const groove = area * 2 * Math.PI * rc * 20;
        expect(Math.abs(v.volume - (Math.PI * 25 * 20 - groove))).toBeLessThan(groove * 0.01);
        expect(v.bbox.max[2]).toBeCloseTo(20, 4);
        const m = await mesh(t.shape);
        const kinds = new Set(m.faceNames.map((n) => n.replace(/#\d+$/, '')));
        expect(kinds).toEqual(
          new Set([
            's1/end:c',
            's1/side:c',
            's1/start:c',
            't1/root',
            't1/flank:lower',
            't1/flank:upper',
          ]),
        );

        const { shape } = await box(20, 20);
        const holed = await client.request({
          op: 'hole',
          shape,
          plane: 'XY',
          start: 10,
          centers: [{ at: [10, 10], tag: 'p1' }],
          hole: { diameter: 8, depth: 10 },
          name: 'k1',
        });
        const before = await client.request({ op: 'measure', shape: holed.shape });
        const tapped = await client.request({
          op: 'thread',
          shape: holed.shape,
          face: 'k1/side:bore.p1',
          pitch: 1.25,
        });
        const after = await client.request({ op: 'measure', shape: tapped.shape });
        expect(after.volume).toBeLessThan(before.volume);
        expect(before.volume - after.volume).toBeGreaterThan(10);
        await expect(
          client.request({ op: 'thread', shape: holed.shape, face: 'e1/end:b', pitch: 1 }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'e1/end:b is not round' });
        // Two threads, a few seconds each on a slow runner.
      }, 60_000);

      it('leads threads in at open ends only', async () => {
        if (!(await client.hello()).ops.includes('thread')) return;
        /** Lowest and highest z of the faces whose names start with `prefix`. */
        const zRange = async (shape: string, prefix: string) => {
          const m = await mesh(shape);
          const zs: number[] = [];
          m.faceNames.forEach((n, i) => {
            if (!n.startsWith(prefix)) return;
            const [first, count] = [m.faceRanges[i * 2]!, m.faceRanges[i * 2 + 1]!];
            for (let k = first; k < first + count; k++)
              zs.push(m.positions[m.indices[k]! * 3 + 2]!);
          });
          return zs.length ? [Math.min(...zs), Math.max(...zs)] : null;
        };
        // A rod standing on a plate: its tip is open, its foot meets a shoulder.
        const plate = await box(20, 20);
        const rod = await client.request({
          op: 'extrude',
          profile: {
            kind: 'region',
            plane: 'XY',
            offset: 10,
            outer: { kind: 'circle', center: [10, 10], radius: 5, tag: 'c' },
            holes: [],
          },
          depth: 20,
          direction: 'one',
          name: 's1',
        });
        const stud = await client.request({ op: 'fuse', shapes: [plate.shape, rod.shape] });
        const plain = await client.request({
          op: 'thread',
          shape: stud.shape,
          face: 's1/side:c',
          pitch: 1,
          name: 't1',
        });
        const led = await client.request({
          op: 'thread',
          shape: stud.shape,
          face: 's1/side:c',
          pitch: 1,
          leadIn: true,
          name: 't1',
        });
        const depth = (5 / 16) * Math.sqrt(3);
        const lead = await zRange(led.shape, 't1/lead');
        expect(lead).not.toBeNull();
        expect(lead![0]).toBeGreaterThan(30 - depth - 0.05);
        expect(lead![1]).toBeCloseTo(30, 3);
        const [a, b] = (await Promise.all(
          [plain, led].map((x) => client.request({ op: 'measure', shape: x.shape })),
        )) as [MeasureResult, MeasureResult];
        // The tip loses a small ring; the foot keeps its full thread.
        expect(a.volume - b.volume).toBeGreaterThan(0.5);
        expect(a.volume - b.volume).toBeLessThan(Math.PI * 2 * 5 * depth * depth);
        expect(b.bbox.max[2]).toBeCloseTo(30, 4);

        // A blind hole: its mouth is open, its floor is not.
        const { shape } = await box(20, 20);
        const holed = await client.request({
          op: 'hole',
          shape,
          plane: 'XY',
          start: 10,
          centers: [{ at: [10, 10], tag: 'p1' }],
          hole: { diameter: 8, depth: 7 },
          name: 'k1',
        });
        const tapped = await client.request({
          op: 'thread',
          shape: holed.shape,
          face: 'k1/side:bore.p1',
          pitch: 1.25,
          leadIn: true,
          name: 't2',
        });
        const mouth = await zRange(tapped.shape, 't2/lead');
        const deep = ((5 / 8) * Math.sqrt(3) * 1.25) / 2;
        expect(mouth).not.toBeNull();
        expect(mouth![0]).toBeGreaterThan(10 - deep - 0.05);
        expect(mouth![1]).toBeCloseTo(10, 3);
        await expect(
          client.request({
            op: 'thread',
            shape: holed.shape,
            face: 'k1/side:bore.p1',
            pitch: 1,
            leadIn: 1 as unknown as boolean,
          }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      }, 60_000);

      it('drills plain, counterbored and countersunk holes from the top', async () => {
        const { shape } = await box(40, 20);
        const drill = (
          hole: Partial<HoleSpec>,
          centers: HoleCenter[] = [{ at: [10, 10], tag: 'p1' }],
        ) =>
          client.request({
            op: 'hole',
            shape,
            plane: 'XY',
            start: 10,
            centers,
            hole: { diameter: 4, depth: 6, ...hole },
            name: 'k1',
          });
        const plain = await drill({}, [
          { at: [10, 10], tag: 'p1' },
          { at: [30, 10], tag: 'p2' },
        ]);
        const pv = await client.request({ op: 'measure', shape: plain.shape });
        expect(pv.volume).toBeCloseTo(8000 - 2 * Math.PI * 4 * 6, 2);
        const pm = await mesh(plain.shape);
        expect(pm.faceNames).toContain('k1/side:bore.p1');
        expect(pm.faceNames).toContain('k1/side:bottom.p2');
        expect(pm.faceNames).toContain('e1/end:b');
        expect(pm.faceNames.some((n) => n.includes('lead'))).toBe(false);

        const cb = await drill({ counterbore: { diameter: 8, depth: 2 } });
        const cbv = await client.request({ op: 'measure', shape: cb.shape });
        expect(cbv.volume).toBeCloseTo(8000 - Math.PI * (16 * 2 + 4 * 4), 2);
        const cbm = await mesh(cb.shape);
        expect(cbm.faceNames).toEqual(
          expect.arrayContaining(['k1/side:cbore.p1', 'k1/side:seat.p1']),
        );

        // A 90 degree countersink 8 across reaches 2 mm down.
        const cs = await drill({ countersink: { diameter: 8, angle: 90 } });
        const csv = await client.request({ op: 'measure', shape: cs.shape });
        const cone = (Math.PI * 2 * (16 + 8 + 4)) / 3;
        expect(csv.volume).toBeCloseTo(8000 - cone - Math.PI * 4 * 4, 2);
        expect((await mesh(cs.shape)).faceNames).toContain('k1/side:csink.p1');
        await expect(drill({ counterbore: { diameter: 3, depth: 2 } })).rejects.toMatchObject({
          code: 'BAD_REQUEST',
          message: 'hole.hole.counterbore must be wider than the hole',
        });
      });

      it('drills with the plane normal when flipped, and through', async () => {
        const { shape } = await box(40, 20);
        const up = await client.request({
          op: 'hole',
          shape,
          plane: 'XY',
          start: 0,
          flip: true,
          centers: [{ at: [20, 10], tag: 'c' }],
          hole: { diameter: 6, depth: 11 },
          name: 'k2',
        });
        const v = await client.request({ op: 'measure', shape: up.shape });
        expect(v.volume).toBeCloseTo(8000 - Math.PI * 9 * 10, 2);
        const m = await mesh(up.shape);
        expect(m.faceNames).toContain('k2/side:bore.c');
        expect(m.faceNames).not.toContain('k2/side:bottom.c');
      });

      it('reports named edges that no longer exist', async () => {
        const { shape } = await box(40, 20);
        await expect(
          client.request({
            op: 'fillet',
            shape,
            radius: 1,
            edges: { kind: 'names', names: ['e1/side:x|e1/end:b'] },
          }),
        ).rejects.toMatchObject({
          code: 'NOT_FOUND',
          message: 'missing edges: e1/side:x|e1/end:b',
        });
      });

      it('names the faces a cut leaves after the cutting tool', async () => {
        const { shape } = await box(40, 20);
        const tool = await client.request({
          op: 'extrude',
          profile: {
            kind: 'region',
            plane: 'XY',
            outer: { kind: 'circle', center: [20, 10], radius: 4, tag: 'h' },
            holes: [],
          },
          depth: 4,
          direction: 'reverse',
          name: 'c1',
        });
        // Move the tool's start to the top face: a blind pocket 4 mm deep.
        const top = await client.request({
          op: 'extrude',
          profile: {
            kind: 'region',
            plane: 'XY',
            outer: { kind: 'circle', center: [20, 10], radius: 4, tag: 'h' },
            holes: [],
          },
          depth: 8,
          direction: 'symmetric',
          name: 'c2',
        });
        const through = await client.request({ op: 'cut', shape, tools: [tool.shape] });
        // The reverse tool sits below the box, so nothing is removed.
        const same = await client.request({ op: 'measure', shape: through.shape });
        expect(same.volume).toBeCloseTo(8000, 3);
        const pocket = await client.request({ op: 'cut', shape, tools: [top.shape] });
        const m = await mesh(pocket.shape);
        expect(m.faceNames).toContain('c2/side:h');
        expect(m.faceNames).toContain('c2/end:h');
        expect(m.faceNames).toContain('e1/start:b');
        expect(m.edgeNames).toContain('c2/end:h|c2/side:h');
        const v = await client.request({ op: 'measure', shape: pocket.shape });
        expect(v.volume).toBeCloseTo(8000 - Math.PI * 16 * 4, 2);
      });

      it('carries names through a fuse and numbers split faces', async () => {
        const a = await box(40, 20, 'e1');
        const b = await client.request({
          op: 'extrude',
          profile: {
            kind: 'polygon',
            plane: 'XY',
            points: [
              [30, 5],
              [60, 5],
              [60, 15],
              [30, 15],
            ],
          },
          depth: 10,
          direction: 'one',
          name: 'e2',
        });
        const f = await client.request({ op: 'fuse', shapes: [a.shape, b.shape] });
        const m = await mesh(f.shape);
        // The right side of the first box is split in two by the second.
        expect(m.faceNames).toContain('e1/side:r#1');
        expect(m.faceNames).toContain('e1/side:r#2');
        // Merged caps keep the first body's name.
        expect(m.faceNames).toContain('e1/end:b');
        expect(m.faceNames.some((n) => n.startsWith('e2/'))).toBe(true);
        // A name split later still finds every piece.
        const r = await client.request({
          op: 'fillet',
          shape: f.shape,
          radius: 1,
          edges: { kind: 'names', names: ['e1/end:b|e1/side:r'] },
        });
        expect(r.shape).toBeTruthy();
      });

      it('imports a STEP file, turned so its Y axis points up, with faces named in file order', async () => {
        const box = await client.request({
          op: 'extrude',
          profile: rect(40, 20),
          depth: 10,
          direction: 'one',
        });
        const file = await client.request({ op: 'export', shape: box.shape, format: 'step' });
        const data = new TextDecoder().decode(file.data);
        const asIs = await client.request({ op: 'import', format: 'step', data, name: 'imp' });
        const m0 = await client.request({ op: 'measure', shape: asIs.shape });
        expect(m0.volume).toBeCloseTo(8000, 3);
        expect(m0.bbox.max).toEqual([
          expect.closeTo(40, 4),
          expect.closeTo(20, 4),
          expect.closeTo(10, 4),
        ]);
        const turned = await client.request({
          op: 'import',
          format: 'step',
          data,
          up: 'Y',
          name: 'imp',
        });
        const m1 = await client.request({ op: 'measure', shape: turned.shape });
        // The file's y (0..20) now runs up z; its z (0..10) runs down -y.
        expect(m1.bbox.min[1]).toBeCloseTo(-10, 4);
        expect(m1.bbox.max[2]).toBeCloseTo(20, 4);
        const sideways = await client.request({ op: 'import', format: 'step', data, up: 'X' });
        expect(
          (await client.request({ op: 'measure', shape: sideways.shape })).bbox.max[2],
        ).toBeCloseTo(40, 4);
        const t = await client.request({ op: 'tessellate', shape: turned.shape });
        expect([...new Set(t.faceNames)].sort()).toEqual(
          [1, 2, 3, 4, 5, 6].map((n) => `imp/face:${n}`).sort(),
        );
        // Named edges work on it like any other body.
        const edge = t.edgeNames[0]!;
        const r = await client.request({
          op: 'fillet',
          shape: turned.shape,
          radius: 1,
          edges: { kind: 'names', names: [edge] },
        });
        expect(r.shape).toBeTruthy();
        await client.request({
          op: 'release',
          shapes: [box.shape, asIs.shape, turned.shape, sideways.shape, r.shape],
        });
      });

      it('refuses a file that is not STEP', async () => {
        await expect(
          client.request({ op: 'import', format: 'step', data: 'hello, not a model' }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      });
    });
  });
}
