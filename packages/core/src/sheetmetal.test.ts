import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient, ProfileSegment, Vec2 } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  Rebuilder,
  addLine,
  addPoint,
  createDocument,
  flatPatternDxf,
  sheet,
  sheetProfile,
  sketch,
  type SketchFeature,
} from './index.js';

const path = (pts: Vec2[]): ProfileSegment[] =>
  pts.slice(1).map((to, i) => ({ kind: 'line', from: pts[i]!, to }));

/** An open line path through these points, on the Right plane. */
function side(doc: ReturnType<typeof createDocument>, pts: [number, number][]): SketchFeature {
  const f = sketch(doc, 'YZ');
  let s = f.sketch;
  const ids: string[] = [];
  for (const [x, y] of pts) {
    const p = addPoint(s, x, y);
    s = p.sketch;
    ids.push(p.ids[0]!);
  }
  for (let i = 1; i < ids.length; i++) s = addLine(s, ids[i - 1]!, ids[i]!).sketch;
  return { ...f, sketch: s };
}

describe('sheet metal', () => {
  it('unrolls an L with the bend allowance', () => {
    const { outline, flat } = sheetProfile(
      path([
        [0, 0],
        [40, 0],
        [40, 30],
      ]),
      { thickness: 2, radius: 2, kFactor: 0.5 },
    );
    // Outside 40 + 30, less a bend deduction of 2(r + t) - π/2(r + K t).
    expect(flat.length).toBeCloseTo(70 - (8 - (Math.PI / 2) * 3), 6);
    expect(flat.bends).toHaveLength(1);
    expect(flat.bends[0]!.angle).toBeCloseTo(90);
    expect(flat.bends[0]!.at).toBeCloseTo(36 + (Math.PI / 2) * 1.5, 6);
    // Two faces with a bend arc each, plus two end caps: a closed loop.
    expect(outline.filter((s) => s.kind === 'arc')).toHaveLength(2);
    outline.forEach((s, i) => {
      const next = outline[(i + 1) % outline.length]!;
      expect(s.to[0]).toBeCloseTo(next.from[0], 9);
      expect(s.to[1]).toBeCloseTo(next.from[1], 9);
    });
    // Flipped, the lines are the inside of the bend.
    const inside = sheetProfile(
      path([
        [0, 0],
        [40, 0],
        [40, 30],
      ]),
      { thickness: 2, radius: 2, kFactor: 0.5, flip: true },
    );
    expect(inside.flat.length).toBeCloseTo(38 + 28 + (Math.PI / 2) * 3, 6);
  });

  it('says what to change', () => {
    const o = { thickness: 2, radius: 2, kFactor: 0.4 };
    expect(() =>
      sheetProfile(
        path([
          [0, 0],
          [3, 0],
          [3, 20],
        ]),
        o,
      ),
    ).toThrow('A flange is too short for its bends.');
    expect(() => sheetProfile([{ kind: 'arc', from: [0, 0], mid: [1, 1], to: [2, 0] }], o)).toThrow(
      'Sheet metal takes straight lines.',
    );
    expect(() =>
      sheetProfile(
        path([
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 0],
        ]),
        o,
      ),
    ).toThrow('The side view is closed.');
  });

  it('writes the flat pattern as DXF', () => {
    const dxf = flatPatternDxf({ length: 66.5, bends: [{ at: 38, angle: 90 }] }, 40);
    expect(dxf).toContain('ENTITIES');
    expect(dxf.match(/\nLINE\n/g)).toHaveLength(5);
    expect(dxf).toContain('BEND');
    expect(dxf.trim().endsWith('EOF')).toBe(true);
  });

  describe('on real geometry', () => {
    let geometry: GeometryClient;
    beforeAll(async () => {
      ({ client: geometry } = await createNodeGeometryClient());
    });

    it('builds a U channel with the right volume, and undoes', async () => {
      const bus = new CommandBus(createDocument('Channel'));
      const s = side(bus.doc, [
        [0, 30],
        [0, 0],
        [50, 0],
        [50, 30],
      ]);
      bus.execute({ type: 'feature.add', feature: s });
      const f = { ...sheet(bus.doc, s), thickness: 2, radius: 2, width: 40 };
      bus.execute({ type: 'feature.add', feature: f });
      const r = await new Rebuilder(geometry).rebuild(bus.doc);
      expect(r.status.get(f.id)).toEqual({ state: 'ok' });
      // Volume = thickness × width × neutral length at K = 0.5.
      const { flat } = sheetProfile(
        path([
          [0, 30],
          [0, 0],
          [50, 0],
          [50, 30],
        ]),
        { ...f, kFactor: 0.5 },
      );
      expect(r.body!.measure.volume).toBeCloseTo(2 * 40 * flat.length, 0);
      bus.undo();
      expect(bus.doc.part.features).toHaveLength(1);
    });

    it('reports a closed side view on the feature', async () => {
      const bus = new CommandBus(createDocument('Box'));
      const s = side(bus.doc, [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
      ]);
      const closed = {
        ...s,
        sketch: addLine(
          s.sketch,
          s.sketch.geometry.filter((g) => g.kind === 'point').at(-1)!.id,
          s.sketch.geometry.find((g) => g.kind === 'point')!.id,
        ).sketch,
      };
      bus.execute({ type: 'feature.add', feature: closed });
      const f = sheet(bus.doc, closed);
      bus.execute({ type: 'feature.add', feature: f });
      const r = await new Rebuilder(geometry).rebuild(bus.doc);
      expect(r.status.get(f.id)).toMatchObject({
        state: 'error',
        message: 'The side view is closed.',
      });
    });
  });
});
