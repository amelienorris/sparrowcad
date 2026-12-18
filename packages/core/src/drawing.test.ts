import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  IDENTITY,
  Rebuilder,
  addCircle,
  addPoint,
  createAssembly,
  createDocument,
  drawingShape,
  dropCovered,
  extrude,
  layoutDrawing,
  partsList,
  projectViews,
  rectangleSketch,
  sheetToDxf,
  sheetToPdf,
  sheetToSvg,
} from './index.js';

function plate() {
  const bus = new CommandBus(createDocument('Plate'));
  let s = rectangleSketch(bus.doc, 'XY', 60, 40);
  const c = addPoint(s.sketch, 0, 0);
  s = { ...s, sketch: addCircle(c.sketch, c.ids[0]!, 6).sketch };
  bus.execute({ type: 'feature.add', feature: s });
  bus.execute({ type: 'feature.add', feature: extrude(bus.doc, s, 8) });
  return bus.doc;
}

describe('drawings', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });

  it('drops hidden lines that sit on visible ones', () => {
    const visible = [0, 0, 10, 0];
    expect(dropCovered(visible, [2, 0, 8, 0, 0, 5, 10, 5])).toEqual([0, 5, 10, 5]);
  });

  it('lays a part out with three views, an iso view, sizes and a title block', async () => {
    const doc = plate();
    const rb = new Rebuilder(geometry);
    const target = await drawingShape(doc, rb, geometry);
    const views = await projectViews(geometry, target!.shape);
    const sheet = layoutDrawing({ title: doc.name, size: 'A4', views, date: '2026-12-18' });
    expect(sheet.scale).toBe(1);
    const texts = sheet.texts.map((t) => t.text);
    expect(texts).toEqual(
      expect.arrayContaining([
        'FRONT',
        'TOP',
        'RIGHT',
        'ISOMETRIC',
        'Plate',
        'Scale 1:1',
        '60',
        '8',
        '40',
      ]),
    );
    // The bore shows as hidden lines in the front view.
    expect(sheet.lines.some((l) => l.kind === 'hidden')).toBe(true);
    for (const l of sheet.lines)
      for (const p of [l.a, l.b]) {
        expect(p[0]).toBeGreaterThanOrEqual(10 - 1e-6);
        expect(p[0]).toBeLessThanOrEqual(287 + 1e-6);
        expect(p[1]).toBeGreaterThanOrEqual(10 - 1e-6);
        expect(p[1]).toBeLessThanOrEqual(200 + 1e-6);
      }

    const svg = sheetToSvg(sheet);
    expect(svg).toMatch(/^<svg[^>]*width="297mm"/);
    expect(svg).toContain('stroke-dasharray');
    const pdf = new TextDecoder('latin1').decode(sheetToPdf(sheet));
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    const at = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(at, at + 4)).toBe('xref');
    const dxf = sheetToDxf(sheet);
    expect(dxf).toContain('\nHIDDEN\n');
    expect(dxf.trimEnd().endsWith('EOF')).toBe(true);
  });

  it('draws an assembly with a parts list', async () => {
    const part = plate();
    const asm = createAssembly('Stack');
    const comp = { id: 'c1', name: 'Plate', part: part.part };
    asm.assembly!.components.push(comp);
    asm.assembly!.instances.push(
      { id: 'a', name: 'Plate 1', component: 'c1', placement: IDENTITY, fixed: true },
      {
        id: 'b',
        name: 'Plate 2',
        component: 'c1',
        placement: { ...IDENTITY, position: [0, 0, 20] },
      },
    );
    expect(partsList(asm.assembly!)).toEqual([{ item: 1, name: 'Plate', qty: 2 }]);
    const rb = new Rebuilder(geometry);
    const target = await drawingShape(asm, rb, geometry);
    expect(target!.release).toHaveLength(1);
    const m = await geometry.request({ op: 'measure', shape: target!.shape });
    expect(m.bbox.max[2]).toBeCloseTo(28, 4);
    const views = await projectViews(geometry, target!.shape);
    const sheet = layoutDrawing({
      title: 'Stack',
      size: 'A3',
      views,
      bom: partsList(asm.assembly!),
      date: '2026-12-18',
    });
    expect(sheet.texts.map((t) => t.text)).toEqual(
      expect.arrayContaining(['ITEM', 'PART', 'QTY', 'Plate', '2', '28']),
    );
  });
});
