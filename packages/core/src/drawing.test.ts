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
  drawingViews,
  dropCovered,
  sketch as emptySketchFeature,
  hatch,
  thread,
  threadCallouts,
  threadName,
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

  it('hatches inside an outline and leaves holes clear', () => {
    // A 20 mm square with a 6 mm square hole in the middle.
    const sq = (a: number, b: number) => [a, a, b, a, b, a, b, b, b, b, a, b, a, b, a, a];
    const lines = hatch([...sq(0, 20), ...sq(7, 13)], 2);
    expect(lines.length).toBeGreaterThan(10);
    const inHole = (x: number, y: number) => x > 7.01 && x < 12.99 && y > 7.01 && y < 12.99;
    for (const l of lines) {
      for (let t = 0.05; t < 1; t += 0.1) {
        const x = l.a[0] + (l.b[0] - l.a[0]) * t;
        const y = l.a[1] + (l.b[1] - l.a[1]) * t;
        expect(inHole(x, y)).toBe(false);
        expect(x >= -1e-6 && x <= 20 + 1e-6 && y >= -1e-6 && y <= 20 + 1e-6).toBe(true);
      }
      // 45°.
      expect(Math.abs(l.b[0] - l.a[0] - (l.b[1] - l.a[1]))).toBeLessThan(1e-6);
    }
  });

  it('cuts the front view as a section through the hole, with a cutting line on the top view', async () => {
    const doc = plate();
    const rb = new Rebuilder(geometry);
    const target = await drawingShape(doc, rb, geometry);
    const plain = await projectViews(geometry, target!.shape);
    const r = await drawingViews(geometry, target!.shape, { view: 'front' });
    expect(r.section).toEqual({ view: 'front', at: 0 });
    expect(r.span![1] - r.span![0]).toBeCloseTo(40, 3);
    const cut = r.views.front.cut!;
    // The plate is cut in two by the 12 mm hole: material from x=-30..-6 and 6..30, z=0..8.
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < cut.length; i += 2) {
      lo = Math.min(lo, cut[i]!);
      hi = Math.max(hi, cut[i]!);
    }
    expect([lo, hi]).toEqual([expect.closeTo(-30, 3), expect.closeTo(30, 3)]);
    for (let i = 0; i < cut.length; i += 2) expect(Math.abs(cut[i]!) >= 6 - 1e-3).toBe(true);
    // The hole's sides now show as visible lines, where before they were hidden.
    expect(r.views.front.visible.length).toBeGreaterThan(plain.front.visible.length);
    const sheet = layoutDrawing({
      title: doc.name,
      size: 'A4',
      views: r.views,
      date: '2026-12-18',
      section: r.section,
    });
    const texts = sheet.texts.map((t) => t.text);
    expect(texts).toContain('SECTION A-A');
    expect(texts).not.toContain('FRONT');
    expect(texts.filter((t) => t === 'A')).toHaveLength(2);
    const plainSheet = layoutDrawing({
      title: doc.name,
      size: 'A4',
      views: plain,
      date: '2026-12-18',
    });
    // Hatching adds thin lines; the section view has no hidden ones.
    expect(sheet.lines.filter((l) => l.kind === 'thin').length).toBeGreaterThan(
      plainSheet.lines.filter((l) => l.kind === 'thin').length + 10,
    );
    expect(sheet.lines.filter((l) => l.kind === 'hidden').length).toBeLessThan(
      plainSheet.lines.filter((l) => l.kind === 'hidden').length,
    );
  });

  it('names threads the way a machinist reads them', () => {
    expect(threadName(8, 1.25, false)).toBe('M8×1.25 - 6g');
    expect(threadName(6.02, 1, true)).toBe('M6×1 - 6H');
  });

  it('calls out a threaded shaft and points at it', async () => {
    const bus = new CommandBus(createDocument('Stud'));
    const f = emptySketchFeature(bus.doc, 'XY');
    const p = addPoint(f.sketch, 0, 0);
    const s = { ...f, sketch: addCircle(p.sketch, p.ids[0]!, 4).sketch };
    bus.execute({ type: 'feature.add', feature: s });
    bus.execute({ type: 'feature.add', feature: extrude(bus.doc, s, 20) });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    const side = r.body!.mesh.faceNames.find((n) => n.includes('/side:'))!;
    const t = thread(bus.doc, 1.25);
    bus.execute({ type: 'feature.add', feature: { ...t, faces: [side] } });
    r = await rb.rebuild(bus.doc);
    const callouts = threadCallouts(bus.doc.part, r.body!.mesh);
    expect(callouts).toHaveLength(1);
    expect(callouts[0]).toMatchObject({ text: 'M8×1.25 - 6g', inside: false, diameter: 8 });
    expect(Math.abs(callouts[0]!.axis[2])).toBeCloseTo(1, 3);
    const views = await projectViews(geometry, r.body!.shape);
    const sheet = layoutDrawing({ title: 'Stud', size: 'A4', views, date: '2026-12-18', callouts });
    const label = sheet.texts.find((x) => x.text === 'M8×1.25 - 6g')!;
    expect(label).toBeDefined();
    // The axis is up, so the top view sees the thread end on, as a circle: the leader starts there.
    const lead = sheet.lines.find(
      (l) => Math.abs(l.b[1] - label.at[1] - 1.2) < 1e-6 && l.a[0] < label.at[0],
    )!;
    expect(lead).toBeDefined();
  }, 60_000);
});
