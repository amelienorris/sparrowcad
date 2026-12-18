import { describe, expect, it } from 'vitest';
import { DxfError, importDxf } from './dxf.js';
import { radiusOf } from './model.js';

/** A minimal ASCII DXF around the given entity lines. */
function dxf(entities: (string | number)[][], units?: number): string {
  const head =
    units === undefined ? [] : [0, 'SECTION', 2, 'HEADER', 9, '$INSUNITS', 70, units, 0, 'ENDSEC'];
  const body = entities.flat();
  return [...head, 0, 'SECTION', 2, 'ENTITIES', ...body, 0, 'ENDSEC', 0, 'EOF'].join('\n');
}
const line = (x1: number, y1: number, x2: number, y2: number) => [
  0,
  'LINE',
  8,
  '0',
  10,
  x1,
  20,
  y1,
  11,
  x2,
  21,
  y2,
];

describe('importDxf', () => {
  it('reads lines, arcs and circles and shares corner points', () => {
    const r = importDxf(
      dxf([
        line(0, 0, 40, 0),
        line(40, 0, 40, 20),
        [0, 'ARC', 10, 30, 20, 20, 40, 10, 50, 0, 51, 90],
        line(30, 30, 0, 30),
        line(0, 30, 0, 0),
        [0, 'CIRCLE', 10, 15, 20, 15, 40, 5],
        [0, 'TEXT', 1, 'hello'],
      ]),
    );
    expect([r.lines, r.arcs, r.circles]).toEqual([4, 1, 1]);
    expect(r.skipped).toEqual({ TEXT: 1 });
    const pts = r.sketch.geometry.filter((e) => e.kind === 'point');
    // 4 corners + 1 arc end shared + arc centre + circle centre.
    expect(pts.length).toBe(7);
    const arc = r.sketch.geometry.find((e) => e.kind === 'arc')!;
    expect(radiusOf(r.sketch, arc as never)).toBeCloseTo(10, 6);
  });

  it('turns polyline bulges into arcs', () => {
    // A 20×10 slot: two straight sides and two half-circle ends.
    const r = importDxf(
      dxf([
        [
          0,
          'LWPOLYLINE',
          90,
          4,
          70,
          1,
          10,
          0,
          20,
          0,
          10,
          20,
          20,
          0,
          42,
          1,
          10,
          20,
          20,
          10,
          10,
          0,
          20,
          10,
          42,
          1,
        ],
      ]),
    );
    expect([r.lines, r.arcs]).toEqual([2, 2]);
    for (const e of r.sketch.geometry)
      if (e.kind === 'arc') expect(radiusOf(r.sketch, e)).toBeCloseTo(5, 6);
  });

  it('fits a circle saved as many short lines back into one circle', () => {
    const n = 72;
    const seg = Array.from({ length: n }, (_, k) => {
      const a = (k / n) * Math.PI * 2;
      const b = ((k + 1) / n) * Math.PI * 2;
      return line(10 * Math.cos(a), 10 * Math.sin(a), 10 * Math.cos(b), 10 * Math.sin(b));
    });
    const r = importDxf(dxf(seg));
    expect([r.lines, r.arcs, r.circles]).toEqual([0, 0, 1]);
    expect(r.merged).toBe(n - 1);
    const c = r.sketch.geometry.find((e) => e.kind === 'circle')!;
    expect(c.kind === 'circle' && c.radius).toBeCloseTo(10, 3);
  });

  it('fits a rounded corner saved as segments into an arc between two lines', () => {
    const pts: [number, number][] = [
      [0, 0],
      [20, 0],
    ];
    for (let k = 1; k <= 12; k++) {
      const a = -Math.PI / 2 + (k / 12) * (Math.PI / 2);
      pts.push([20 + 5 * Math.cos(a), 5 + 5 * Math.sin(a)]);
    }
    pts.push([25, 30]);
    const segs = pts.slice(1).map((p, k) => line(pts[k]![0], pts[k]![1], p[0], p[1]));
    const r = importDxf(dxf(segs));
    expect([r.lines, r.arcs]).toEqual([2, 1]);
    const arc = r.sketch.geometry.find((e) => e.kind === 'arc')!;
    expect(radiusOf(r.sketch, arc as never)).toBeCloseTo(5, 3);
  });

  it('keeps a real polygon as straight lines', () => {
    const hex = Array.from({ length: 6 }, (_, k) => {
      const a = (k / 6) * Math.PI * 2;
      const b = ((k + 1) / 6) * Math.PI * 2;
      return line(10 * Math.cos(a), 10 * Math.sin(a), 10 * Math.cos(b), 10 * Math.sin(b));
    });
    const r = importDxf(dxf(hex));
    expect([r.lines, r.arcs, r.circles]).toEqual([6, 0, 0]);
  });

  it('scales inch drawings to mm', () => {
    const r = importDxf(dxf([line(0, 0, 2, 0)], 1));
    expect(r.scale).toBe(25.4);
    const xs = r.sketch.geometry.flatMap((e) => (e.kind === 'point' ? [e.x] : []));
    expect(Math.max(...xs)).toBeCloseTo(50.8, 6);
  });

  it('says what to do with a binary or empty file', () => {
    expect(() => importDxf('AutoCAD Binary DXF\r\n\u001a\u0000')).toThrow(DxfError);
    expect(() => importDxf(dxf([[0, 'TEXT', 1, 'x']]))).toThrow(/No lines/);
  });
});
