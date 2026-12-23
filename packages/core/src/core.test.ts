import { beforeAll, describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  CommandError,
  Rebuilder,
  createDocument,
  chamfer,
  cut,
  extrude,
  fillet,
  readSpcad,
  sketch as emptySketchFeature,
  rectangleSketch,
  revolve,
  sweep,
  draft,
  thread,
  bulge,
  loft,
  shell,
  hole,
  pattern,
  mirror,
  addArc,
  addLine,
  addRectangle,
  removeFromSketch,
  addCircle,
  addPoint,
  writeSpcad,
  readStl,
  stlTo3mf,
  type SketchFeature,
} from './index.js';

function startPart() {
  const bus = new CommandBus(createDocument());
  const sketch = rectangleSketch(bus.doc, 'XY', 40, 20);
  bus.execute({ type: 'feature.add', feature: sketch });
  const ex = extrude(bus.doc, sketch, 10);
  bus.execute({ type: 'feature.add', feature: ex });
  return { bus, sketch, ex };
}

/** A sketch on a plane holding one circle. */
function circleSketch(bus: CommandBus, x: number, y: number, r: number, plane: 'XY' | 'XZ' = 'XY') {
  const f = emptySketchFeature(bus.doc, plane);
  const p = addPoint(f.sketch, x, y);
  return { ...f, sketch: addCircle(p.sketch, p.ids[0]!, r).sketch };
}

describe('command bus', () => {
  it('adds features with default names', () => {
    const { bus } = startPart();
    expect(bus.doc.part.features.map((f) => f.name)).toEqual(['Sketch 1', 'Extrude 1']);
  });

  it('undoes and redoes edits', () => {
    const { bus, ex } = startPart();
    bus.execute({ type: 'feature.update', id: ex.id, params: { depth: 25 } });
    expect(bus.doc.part.features[1]).toMatchObject({ depth: 25 });
    expect(bus.undo()).toBe(true);
    expect(bus.doc.part.features[1]).toMatchObject({ depth: 10 });
    expect(bus.redo()).toBe(true);
    expect(bus.doc.part.features[1]).toMatchObject({ depth: 25 });
  });

  it('replaces sketch contents with sketch.set and undoes it', () => {
    const { bus, sketch } = startPart();
    const before = (bus.doc.part.features[0] as SketchFeature).sketch;
    bus.execute({ type: 'sketch.set', id: sketch.id, sketch: { geometry: [], constraints: [] } });
    expect((bus.doc.part.features[0] as SketchFeature).sketch.geometry).toHaveLength(0);
    bus.undo();
    expect((bus.doc.part.features[0] as SketchFeature).sketch).toEqual(before);
    expect(() =>
      bus.execute({
        type: 'sketch.set',
        id: sketch.id,
        sketch: { geometry: [{ id: 'l', kind: 'line', a: 'x', b: 'y' }], constraints: [] },
      }),
    ).toThrow('A sketch curve lost one of its points.');
  });

  it('treats a batch as one step and rolls back fully on error', () => {
    const { bus, ex } = startPart();
    const before = bus.doc;
    expect(() =>
      bus.execute([
        { type: 'feature.update', id: ex.id, params: { depth: 30 } },
        { type: 'feature.update', id: ex.id, params: { depth: -1 } },
      ]),
    ).toThrow(CommandError);
    expect(bus.doc).toBe(before);

    bus.execute(
      [
        { type: 'feature.update', id: ex.id, params: { depth: 30 } },
        { type: 'feature.rename', id: ex.id, name: 'Base' },
      ],
      { label: 'Agent edit', source: 'agent' },
    );
    expect(bus.undoLabel).toBe('Agent edit');
    bus.undo();
    expect(bus.doc.part.features[1]).toMatchObject({ depth: 10, name: 'Extrude 1' });
  });

  it('gives friendly errors', () => {
    const { bus, sketch, ex } = startPart();
    expect(() => bus.execute({ type: 'feature.update', id: ex.id, params: { depth: 0 } })).toThrow(
      'Depth must be more than 0 mm.',
    );
    expect(() => bus.execute({ type: 'feature.remove', id: sketch.id })).toThrow(/Extrude 1 uses/);
    expect(() =>
      bus.execute({ type: 'feature.update', id: ex.id, params: { colour: 'red' } }),
    ).toThrow(/no setting called colour/);
  });

  it('adds a cut with an undoable depth and protects its sketch', () => {
    const { bus } = startPart();
    const hole = circleSketch(bus, 0, 0, 5);
    bus.execute({ type: 'feature.add', feature: hole });
    const c = cut(bus.doc, hole, 4);
    bus.execute({ type: 'feature.add', feature: c });
    expect(c.name).toBe('Cut 1');
    bus.execute({ type: 'feature.update', id: c.id, params: { depth: 6, direction: 'reverse' } });
    bus.undo();
    expect(bus.doc.part.features[3]).toMatchObject({ depth: 4, direction: 'one' });
    expect(() => bus.execute({ type: 'feature.remove', id: hole.id })).toThrow(/Cut 1 uses/);
    expect(() => bus.execute({ type: 'feature.update', id: c.id, params: { depth: -2 } })).toThrow(
      'Depth must be more than 0 mm.',
    );
    bus.execute({ type: 'feature.remove', id: c.id });
    bus.undo();
    expect(bus.doc.part.features.map((f) => f.name)).toEqual([
      'Sketch 1',
      'Extrude 1',
      'Sketch 2',
      'Cut 1',
    ]);
  });

  it('moves features across the rollback bar on the side they are dropped', () => {
    const { bus } = startPart();
    const s2 = circleSketch(bus, 0, 0, 3);
    bus.execute({ type: 'feature.add', feature: s2 });
    bus.execute({ type: 'part.rollback', position: 2 });
    const ids = () => bus.doc.part.features.map((f) => f.id);
    const before = ids();
    // A rolled-back feature dropped at the top becomes active.
    bus.execute({ type: 'feature.move', id: s2.id, to: 0 });
    expect(bus.doc.part.rollback).toBeNull();
    expect(bus.doc.part.features[0]!.id).toBe(s2.id);
    bus.undo();
    expect(ids()).toEqual(before);
    expect(bus.doc.part.rollback).toBe(2);
    // Dropped just above the bar, a rolled-back feature joins the active ones.
    bus.execute({ type: 'feature.move', id: s2.id, to: 2 });
    expect(bus.doc.part.rollback).toBeNull();
    expect(ids()).toEqual(before);
    bus.undo();
    expect(bus.doc.part.rollback).toBe(2);
    expect(ids()).toEqual(before);
    // With a fourth feature the bar stays mid-tree and shifts by one each way.
    const s3 = circleSketch(bus, 5, 0, 2);
    bus.execute({ type: 'feature.add', feature: s3, index: 3 });
    expect(bus.doc.part.rollback).toBe(2);
    bus.execute({ type: 'feature.move', id: s2.id, to: 0 });
    expect(bus.doc.part.rollback).toBe(3);
    bus.execute({ type: 'feature.move', id: s2.id, to: 4 });
    expect(bus.doc.part.rollback).toBe(2);
    expect(ids().at(-1)).toBe(s2.id);
    bus.undo();
    bus.undo();
    expect(bus.doc.part.rollback).toBe(2);
    expect(ids().slice(0, 3)).toEqual(before);
  });

  it('keeps the rollback bar in place when features are added or removed above it', () => {
    const { bus, ex } = startPart();
    bus.execute({ type: 'part.rollback', position: 1 });
    expect(bus.doc.part.rollback).toBe(1);
    const s2 = rectangleSketch(bus.doc);
    bus.execute({ type: 'feature.add', feature: s2, index: 0 });
    expect(bus.doc.part.rollback).toBe(2);
    bus.execute({ type: 'feature.remove', id: s2.id });
    expect(bus.doc.part.rollback).toBe(1);
    bus.execute({ type: 'part.rollback', position: 2 });
    expect(bus.doc.part.rollback).toBeNull();
    expect(ex.id).toBeTruthy();
  });

  it('previews without committing', () => {
    const { bus, ex } = startPart();
    const preview = bus.preview([{ type: 'feature.update', id: ex.id, params: { depth: 99 } }]);
    expect(preview.part.features[1]).toMatchObject({ depth: 99 });
    expect(bus.doc.part.features[1]).toMatchObject({ depth: 10 });
    expect(bus.canUndo).toBe(true);
  });

  it('notifies subscribers and logs history', () => {
    const { bus, ex } = startPart();
    let calls = 0;
    bus.subscribe(() => calls++);
    bus.execute({ type: 'feature.update', id: ex.id, params: { depth: 12 } });
    bus.undo();
    expect(calls).toBe(2);
    expect(bus.history.map((h) => h.kind)).toEqual(['do', 'do', 'do', 'undo']);
  });
});

describe('.spcad files', () => {
  it('round-trips a document and its history', () => {
    const { bus } = startPart();
    const bytes = writeSpcad(bus.doc, bus.history, 'test');
    const { doc, history, manifest } = readSpcad(bytes);
    expect(doc).toEqual(bus.doc);
    expect(history).toHaveLength(2);
    expect(manifest).toMatchObject({ format: 'sparrowcad', schema: 2, app: 'test' });
  });

  it('upgrades schema 1 rectangles to sketch geometry', async () => {
    const { strToU8, zipSync } = await import('fflate');
    const v1 = {
      schema: 1,
      id: 'd',
      name: 'Old',
      units: 'mm',
      part: {
        id: 'p',
        name: 'Old',
        rollback: null,
        features: [
          {
            id: 's',
            type: 'sketch',
            name: 'Sketch 1',
            plane: 'XY',
            entities: [{ kind: 'rectangle', id: 'r', x: 0, y: 0, width: 30, height: 10 }],
          },
        ],
      },
    };
    const bytes = zipSync({
      'manifest.json': strToU8(
        JSON.stringify({ format: 'sparrowcad', schema: 1, app: 'x', savedAt: '' }),
      ),
      'document.json': strToU8(JSON.stringify(v1)),
    });
    const { doc } = readSpcad(bytes);
    expect(doc.schema).toBe(2);
    const f = doc.part.features[0]!;
    if (f.type !== 'sketch') throw new Error();
    expect(f.sketch.geometry.filter((g) => g.kind === 'line')).toHaveLength(4);
    expect(
      f.sketch.constraints.filter((c) => c.kind === 'length').map((c) => 'value' in c && c.value),
    ).toEqual([30, 10]);
  });

  it('rejects files that are not .spcad', () => {
    expect(() => readSpcad(new Uint8Array([1, 2, 3]))).toThrow('This is not a SparrowCAD file.');
  });
});

describe('rebuild', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });

  it('lofts a square into a smaller one above it, and guards its sketches', async () => {
    const bus = new CommandBus(createDocument());
    const base = rectangleSketch(bus.doc, 'XY', 20, 20);
    bus.execute({ type: 'feature.add', feature: base });
    const top = { ...rectangleSketch(bus.doc, 'XY', 10, 10), offset: 20 };
    bus.execute({ type: 'feature.add', feature: top });
    const l = loft(bus.doc, [base, top]);
    bus.execute({ type: 'feature.add', feature: { ...l, ruled: true } });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.status.get(l.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeCloseTo((20 / 3) * (400 + 100 + 200), 1);
    expect(r.body!.mesh.faceNames.filter((n) => n.startsWith(`${l.id}/side:`))).toHaveLength(4);
    // Its sketches can't go, or move below it.
    expect(() => bus.execute({ type: 'feature.remove', id: top.id })).toThrow(/Loft 1 uses/);
    expect(() => bus.execute({ type: 'feature.move', id: top.id, to: 3 })).toThrow(
      /Loft 1 builds on Sketch 2/,
    );
    expect(() =>
      bus.execute({ type: 'feature.update', id: l.id, params: { sketches: [base.id] } }),
    ).toThrow(/at least two/);
    // A sketch with two outlines can't be lofted.
    const two = addRectangle(top.sketch, 20, 20, 30, 30).sketch;
    bus.execute({ type: 'sketch.set', id: top.id, sketch: two });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(l.id)).toMatchObject({ state: 'error', message: /exactly one outline/ });
    bus.undo();
    bus.execute({ type: 'feature.update', id: l.id, params: { ruled: false } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(l.id)).toEqual({ state: 'ok' });
  });

  it('sweeps a circle along a bent path, and guards its sketches', async () => {
    const bus = new CommandBus(createDocument());
    const outline = circleSketch(bus, 0, 0, 2, 'XZ');
    bus.execute({ type: 'feature.add', feature: outline });
    const path = emptySketchFeature(bus.doc, 'XY');
    let s = path.sketch;
    const pt = (x: number, y: number) => {
      const a = addPoint(s, x, y);
      s = a.sketch;
      return a.ids[0]!;
    };
    const [p0, p1, p2, p3, c] = [pt(0, 0), pt(0, 20), pt(10, 30), pt(30, 30), pt(10, 20)];
    s = addLine(s, p0, p1).sketch;
    s = addArc(s, c, p2, p1).sketch;
    s = addLine(s, p2, p3).sketch;
    bus.execute({ type: 'feature.add', feature: { ...path, sketch: s } });
    const sw = sweep(bus.doc, outline, path);
    bus.execute({ type: 'feature.add', feature: sw });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.status.get(sw.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeCloseTo(Math.PI * 4 * (40 + 5 * Math.PI), 0);
    expect(r.body!.mesh.faceNames.filter((n) => n.startsWith(`${sw.id}/side:`))).toHaveLength(3);
    expect(() => bus.execute({ type: 'feature.remove', id: path.id })).toThrow(/Sweep 1 uses/);
    expect(() =>
      bus.execute({ type: 'feature.update', id: sw.id, params: { path: outline.id } }),
    ).toThrow(/their own sketches/);
    // A branching path can't be swept along.
    const p4 = pt(-10, 20);
    bus.execute({ type: 'sketch.set', id: path.id, sketch: addLine(s, p1, p4).sketch });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(sw.id)).toMatchObject({ state: 'error', message: /one path/ });
    bus.undo();
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(sw.id)).toEqual({ state: 'ok' });
  });

  it('drafts picked side faces and undoes it', async () => {
    const { bus, ex } = startPart();
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    const sides = r.body!.mesh.faceNames.filter((n) => n.startsWith(`${ex.id}/side:`));
    expect(sides).toHaveLength(4);
    const d = draft(bus.doc, 5);
    bus.execute({ type: 'feature.add', feature: d });
    r = await rb.rebuild(bus.doc);
    // Nothing picked yet: waiting, not broken, and the body stays as it was.
    expect(r.status.get(d.id)).toMatchObject({ state: 'skipped', message: /Pick the faces/ });
    expect(r.failed).toBeNull();
    expect(r.body!.measure.volume).toBeCloseTo(8000, 3);
    bus.execute({ type: 'feature.update', id: d.id, params: { faces: sides } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(d.id)).toEqual({ state: 'ok' });
    const t = 10 * Math.tan((5 * Math.PI) / 180);
    // A prismatoid: h/6 (A1 + A2 + 4 Amid).
    const v = (10 / 6) * (800 + (40 - 2 * t) * (20 - 2 * t) + 4 * (40 - t) * (20 - t));
    expect(r.body!.measure.volume).toBeCloseTo(v, 2);
    expect(r.body!.mesh.faceNames).toEqual(expect.arrayContaining(sides));
    expect(() => bus.execute({ type: 'feature.update', id: d.id, params: { angle: 0 } })).toThrow(
      /not 0/,
    );
    bus.undo();
    expect(bus.doc.part.features[2]).toMatchObject({ faces: [] });
  });

  it('threads a round face and refuses a flat one', async () => {
    const bus = new CommandBus(createDocument());
    const s = circleSketch(bus, 0, 0, 5);
    bus.execute({ type: 'feature.add', feature: s });
    const ex = extrude(bus.doc, s, 10);
    bus.execute({ type: 'feature.add', feature: ex });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    const before = r.body!.measure.volume;
    const side = r.body!.mesh.faceNames.find((n) => n.includes('/side:'))!;
    const top = r.body!.mesh.faceNames.find((n) => n.includes('/end:'))!;
    const t = thread(bus.doc, 1);
    bus.execute({ type: 'feature.add', feature: { ...t, faces: [side] } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(t.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeLessThan(before - 50);
    expect(r.body!.mesh.faceNames.some((n) => n.startsWith(`${t.id}/root`))).toBe(true);
    const plain = r.body!.measure.volume;
    // A lead-in at both open ends takes a little more off, and undoes.
    bus.execute({ type: 'feature.update', id: t.id, params: { leadIn: true } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(t.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeLessThan(plain);
    expect(r.body!.mesh.faceNames.some((n) => n.startsWith(`${t.id}/lead`))).toBe(true);
    bus.undo();
    expect((await rb.rebuild(bus.doc)).body!.measure.volume).toBeCloseTo(plain, 6);
    expect(() =>
      bus.execute({ type: 'feature.update', id: t.id, params: { leadIn: 'yes' as never } }),
    ).toThrow(/Lead-in/);
    bus.execute({ type: 'feature.update', id: t.id, params: { faces: [top] } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(t.id)).toMatchObject({ state: 'error', message: /Only round faces/ });
    expect(() => bus.execute({ type: 'feature.update', id: t.id, params: { pitch: 0 } })).toThrow(
      /Pitch/,
    );
  }, 30_000);

  it('bulges the top of a box, refuses a round face and undoes it', async () => {
    const { bus, ex } = startPart();
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    const top = r.body!.mesh.faceNames.find((n) => n.startsWith(`${ex.id}/end:`))!;
    expect(top).toBeTruthy();
    const b = bulge(bus.doc, 4);
    bus.execute({ type: 'feature.add', feature: b });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(b.id)).toMatchObject({ state: 'skipped', message: /flat faces to bulge/ });
    bus.execute({ type: 'feature.update', id: b.id, params: { faces: [top] } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(b.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeGreaterThan(8000 + 0.25 * 800 * 4);
    expect(r.body!.measure.bbox.max[2]).toBeGreaterThan(13.9);
    expect(r.body!.mesh.faceNames).toContain(`${b.id}/top`);
    expect(r.body!.mesh.faceNames).not.toContain(top);
    bus.execute({ type: 'feature.update', id: b.id, params: { height: -3 } });
    r = await rb.rebuild(bus.doc);
    expect(r.body!.measure.volume).toBeLessThan(8000 - 0.25 * 800 * 3);
    expect(() => bus.execute({ type: 'feature.update', id: b.id, params: { height: 0 } })).toThrow(
      /other than 0/,
    );
    bus.undo();
    bus.undo();
    expect(bus.doc.part.features[2]).toMatchObject({ faces: [] });

    const round = new CommandBus(createDocument());
    const c = circleSketch(round, 0, 0, 5);
    round.execute({ type: 'feature.add', feature: c });
    round.execute({ type: 'feature.add', feature: extrude(round.doc, c, 10) });
    r = await rb.rebuild(round.doc);
    const side = r.body!.mesh.faceNames.find((n) => n.includes('/side:'))!;
    const rb2 = { ...bulge(round.doc, 2), faces: [side] };
    round.execute({ type: 'feature.add', feature: rb2 });
    r = await rb.rebuild(round.doc);
    expect(r.status.get(rb2.id)).toMatchObject({ state: 'error', message: /Only flat faces/ });
  });

  it('exports a closed 3MF mesh in millimetres from the service STL', async () => {
    const { bus } = startPart();
    const rb = new Rebuilder(geometry);
    const r = await rb.rebuild(bus.doc);
    const stl = (await rb.export(r.body!.shape, 'stl')).data;
    const mesh = readStl(stl);
    // A box: 8 shared corners, 12 triangles.
    expect(mesh.vertices.length / 3).toBe(8);
    expect(mesh.triangles.length / 3).toBe(12);
    // Closed: every edge is used once in each direction.
    const edges = new Map<string, number>();
    for (let i = 0; i < mesh.triangles.length; i += 3)
      for (let k = 0; k < 3; k++) {
        const key = `${mesh.triangles[i + k]}>${mesh.triangles[i + ((k + 1) % 3)]}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    for (const [key, n] of edges) {
      expect(n).toBe(1);
      const [a, b] = key.split('>');
      expect(edges.get(`${b}>${a}`)).toBe(1);
    }
    // Outward triangles give the solid's volume.
    let volume = 0;
    const v = mesh.vertices;
    for (let i = 0; i < mesh.triangles.length; i += 3) {
      const a = mesh.triangles[i]! * 3;
      const b = mesh.triangles[i + 1]! * 3;
      const c = mesh.triangles[i + 2]! * 3;
      volume +=
        (v[a]! * (v[b + 1]! * v[c + 2]! - v[b + 2]! * v[c + 1]!) -
          v[a + 1]! * (v[b]! * v[c + 2]! - v[b + 2]! * v[c]!) +
          v[a + 2]! * (v[b]! * v[c + 1]! - v[b + 1]! * v[c]!)) /
        6;
    }
    expect(volume).toBeCloseTo(8000, 1);
    const files = unzipSync(stlTo3mf(stl, 'Box & <lid>'));
    expect(Object.keys(files).sort()).toEqual([
      '3D/3dmodel.model',
      '[Content_Types].xml',
      '_rels/.rels',
    ]);
    const model = strFromU8(files['3D/3dmodel.model']!);
    expect(model).toContain('unit="millimeter"');
    expect(model).toContain('name="Box &#38; &#60;lid&#62;"');
    expect(model.match(/<vertex /g)).toHaveLength(8);
    expect(model.match(/<triangle /g)).toHaveLength(12);
  });

  it('reads ASCII STL too', () => {
    const tri = (z: number) =>
      `facet normal 0 0 1\nouter loop\nvertex 0 0 ${z}\nvertex 1 0 ${z}\nvertex 0 1 ${z}\nendloop\nendfacet\n`;
    const mesh = readStl(new TextEncoder().encode(`solid t\n${tri(0)}${tri(0)}endsolid t\n`));
    expect(mesh.vertices).toHaveLength(9);
    expect(mesh.triangles).toEqual([0, 1, 2, 0, 1, 2]);
    expect(() => readStl(new TextEncoder().encode('nope'))).toThrow('could not be read');
  });

  it('reorders features, keeps them below what they build on, and undoes', async () => {
    const { bus, sketch, ex } = startPart();
    const s2 = circleSketch(bus, 0, 0, 3);
    bus.execute({ type: 'feature.add', feature: s2 });
    const c = cut(bus.doc, s2, 4);
    bus.execute({ type: 'feature.add', feature: c });
    const names = () => bus.doc.part.features.map((f) => f.name);
    // Sketch 2 can go to the top: nothing above needs it.
    bus.execute({ type: 'feature.move', id: s2.id, to: 0 });
    expect(names()).toEqual(['Sketch 2', 'Sketch 1', 'Extrude 1', 'Cut 1']);
    bus.undo();
    expect(names()).toEqual(['Sketch 1', 'Extrude 1', 'Sketch 2', 'Cut 1']);
    bus.redo();
    bus.undo();
    // A sketch cannot drop below the extrude that uses it.
    expect(() => bus.execute({ type: 'feature.move', id: sketch.id, to: 3 })).toThrow(
      'Extrude 1 builds on Sketch 1, so it has to stay below it.',
    );
    expect(() => bus.execute({ type: 'feature.move', id: c.id, to: 2 })).toThrow(
      /Cut 1 builds on Sketch 2/,
    );
    // Sketch 2 can go down past nothing but its own cut; moving it one step up is fine.
    bus.execute({ type: 'feature.move', id: s2.id, to: 1 });
    expect(names()).toEqual(['Sketch 1', 'Sketch 2', 'Extrude 1', 'Cut 1']);
    expect(bus.history.at(-1)?.label).toBe('Reorder feature');
    // Same body either way.
    const rb = new Rebuilder(geometry);
    const moved = await rb.rebuild(bus.doc);
    bus.undo();
    const back = await rb.rebuild(bus.doc);
    expect(moved.body!.measure.volume).toBeCloseTo(back.body!.measure.volume, 6);
    expect(names()).toEqual(['Sketch 1', 'Extrude 1', 'Sketch 2', 'Cut 1']);
    expect(() => bus.execute({ type: 'feature.move', id: ex.id, to: 9 })).toThrow(/outside/);
  });

  it('keeps picked edges below the feature that made them', async () => {
    const { bus, ex } = startPart();
    const plain = await new Rebuilder(geometry).rebuild(bus.doc);
    const edge = plain.body!.mesh.edgeNames.find((n) => /\/end:.*\|.*\/side:/.test(n))!;
    const f = { ...fillet(bus.doc, 1), edges: { kind: 'names' as const, names: [edge] } };
    bus.execute({ type: 'feature.add', feature: f });
    expect(() => bus.execute({ type: 'feature.move', id: f.id, to: 1 })).toThrow(
      'Fillet 1 builds on Extrude 1, so it has to stay below it.',
    );
    expect(() => bus.execute({ type: 'feature.move', id: ex.id, to: 3 })).toThrow(
      /Fillet 1 builds on Extrude 1/,
    );
  });

  it('builds sketch → extrude → fillet', async () => {
    const { bus } = startPart();
    bus.execute({ type: 'feature.add', feature: fillet(bus.doc, 2) });
    const r = await new Rebuilder(geometry).rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect([...r.status.values()].every((s) => s.state === 'ok')).toBe(true);
    expect(r.body!.measure.volume).toBeLessThan(8000);
    expect(r.body!.measure.volume).toBeGreaterThan(7500);
    expect(r.body!.mesh.indices.length).toBeGreaterThan(0);
  });

  it('fuses a second extrude into the body', async () => {
    const { bus } = startPart();
    const s2: SketchFeature = rectangleSketch(bus.doc, 'XY', 10, 10);
    bus.execute({ type: 'feature.add', feature: s2 });
    bus.execute({ type: 'feature.add', feature: { ...extrude(bus.doc, s2, 30) } });
    const r = await new Rebuilder(geometry).rebuild(bus.doc);
    // 40x20x10 base plus the part of a 10x10x30 post that sticks out above it.
    expect(r.body!.measure.volume).toBeCloseTo(8000 + 10 * 10 * 20, 2);
  });

  it('extrudes a sketch with a hole', async () => {
    const { bus, sketch } = startPart();
    const s = (bus.doc.part.features[0] as SketchFeature).sketch;
    const c = addPoint(s, 0, 0);
    bus.execute({
      type: 'sketch.set',
      id: sketch.id,
      sketch: addCircle(c.sketch, c.ids[0]!, 5).sketch,
    });
    const r = await new Rebuilder(geometry).rebuild(bus.doc);
    expect(r.body!.measure.volume).toBeCloseTo(8000 - Math.PI * 25 * 10, 1);
  });

  it('cuts a hole through the body', async () => {
    const { bus } = startPart();
    const hole = circleSketch(bus, 0, 0, 5);
    bus.execute({ type: 'feature.add', feature: hole });
    const c = cut(bus.doc, hole, 10);
    bus.execute({ type: 'feature.add', feature: c });
    const r = await new Rebuilder(geometry).rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect(r.body!.measure.volume).toBeCloseTo(8000 - Math.PI * 25 * 10, 1);
    expect(r.body!.mesh.faceNames.some((n) => n.startsWith(`${c.id}/side:`))).toBe(true);
    // A blind pocket from the sketch plane up.
    bus.execute({ type: 'feature.update', id: c.id, params: { depth: 4 } });
    const pocket = await new Rebuilder(geometry).rebuild(bus.doc);
    expect(pocket.body!.measure.volume).toBeCloseTo(8000 - Math.PI * 25 * 4, 1);
  });

  it('explains a cut that misses the body or removes all of it', async () => {
    const { bus } = startPart();
    const hole = circleSketch(bus, 0, 0, 5);
    bus.execute({ type: 'feature.add', feature: hole });
    const c = { ...cut(bus.doc, hole, 10), direction: 'reverse' as const };
    bus.execute({ type: 'feature.add', feature: c });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.failed).toBe(c.id);
    expect(r.status.get(c.id)).toMatchObject({
      state: 'error',
      message: 'The cut misses the body.',
    });
    expect(r.body!.measure.volume).toBeCloseTo(8000, 3);

    const big = rectangleSketch(bus.doc, 'XY', 100, 100);
    bus.execute({ type: 'feature.add', feature: big });
    bus.execute([
      { type: 'feature.remove', id: c.id },
      { type: 'feature.add', feature: cut(bus.doc, big, 50) },
    ]);
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(r.failed!)).toMatchObject({ message: 'The cut removes the whole body.' });
  });

  it('needs a body before it can cut', async () => {
    const bus = new CommandBus(createDocument());
    const hole = circleSketch(bus, 0, 0, 5);
    bus.execute({ type: 'feature.add', feature: hole });
    const c = cut(bus.doc, hole);
    bus.execute({ type: 'feature.add', feature: c });
    const r = await new Rebuilder(geometry).rebuild(bus.doc);
    expect(r.status.get(c.id)).toMatchObject({ message: 'There is no solid to cut yet.' });
  });

  it('bevels picked edges and undoes a distance change', async () => {
    const { bus } = startPart();
    const rb = new Rebuilder(geometry);
    const plain = await rb.rebuild(bus.doc);
    const edge = plain.body!.mesh.edgeNames.find((n) => /\/end:.*\|.*\/side:/.test(n))!;
    const c = { ...chamfer(bus.doc, 2), edges: { kind: 'names' as const, names: [edge] } };
    bus.execute({ type: 'feature.add', feature: c });
    expect(c.name).toBe('Chamfer 1');
    const r = await rb.rebuild(bus.doc);
    expect(r.status.get(c.id)).toEqual({ state: 'ok' });
    expect(r.body!.mesh.faceNames.some((n) => n.startsWith(`${c.id}/bevel:`))).toBe(true);
    bus.execute({ type: 'feature.update', id: c.id, params: { distance: 3 } });
    expect(() =>
      bus.execute({ type: 'feature.update', id: c.id, params: { distance: 0 } }),
    ).toThrow('Distance must be more than 0 mm.');
    bus.undo();
    expect((await rb.rebuild(bus.doc)).body!.measure.volume).toBeCloseTo(r.body!.measure.volume, 6);
  });

  it('explains a chamfer that is too big and offers a size that fits', async () => {
    const { bus } = startPart();
    const c = chamfer(bus.doc, 30);
    bus.execute({ type: 'feature.add', feature: c });
    const r = await new Rebuilder(geometry).rebuild(bus.doc);
    expect(r.status.get(c.id)).toMatchObject({
      state: 'error',
      message: 'The distance is too large for these edges.',
      fix: { params: { distance: 4.9 } },
    });
    bus.execute({ type: 'feature.update', id: c.id, params: { distance: 4.9 } });
    expect((await new Rebuilder(geometry).rebuild(bus.doc)).failed).toBeNull();
  });

  /** A 10 x 5 rectangle on Front, x0 mm right of the origin, plus a vertical construction line. */
  function ringSketch(bus: CommandBus, x0 = 10) {
    const f = emptySketchFeature(bus.doc, 'XZ');
    const s = addRectangle(f.sketch, x0, 0, x0 + 10, 5).sketch;
    const a = addPoint(s, 0, -5);
    const b = addPoint(a.sketch, 0, 10);
    const l = addLine(b.sketch, a.ids[0]!, b.ids[0]!);
    const sketch = {
      ...l.sketch,
      geometry: l.sketch.geometry.map((g) =>
        g.id === l.ids[0] ? { ...g, construction: true } : g,
      ),
    };
    return { feature: { ...f, sketch }, line: l.ids[0]! };
  }

  it('revolves a sketch round its construction line', async () => {
    const bus = new CommandBus(createDocument());
    const { feature, line } = ringSketch(bus);
    bus.execute({ type: 'feature.add', feature });
    const r1 = revolve(bus.doc, feature);
    expect(r1.axis).toEqual({ kind: 'line', line });
    bus.execute({ type: 'feature.add', feature: r1 });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect(r.body!.measure.volume).toBeCloseTo(Math.PI * 300 * 5, 0);
    bus.execute({ type: 'feature.update', id: r1.id, params: { angle: 90 } });
    r = await rb.rebuild(bus.doc);
    expect(r.body!.measure.volume).toBeCloseTo((Math.PI * 300 * 5) / 4, 0);
    // The sketch's own vertical axis is the same line here.
    bus.execute({ type: 'feature.update', id: r1.id, params: { axis: { kind: 'vertical' } } });
    r = await rb.rebuild(bus.doc);
    expect(r.body!.measure.volume).toBeCloseTo((Math.PI * 300 * 5) / 4, 0);
    bus.undo();
    bus.undo();
    expect(bus.doc.part.features[1]).toMatchObject({ angle: 360, axis: { kind: 'line' } });
    expect(() =>
      bus.execute({ type: 'feature.update', id: r1.id, params: { angle: 400 } }),
    ).toThrow('Angle must be more than 0° and at most 360°.');
    expect(() =>
      bus.execute({
        type: 'feature.update',
        id: r1.id,
        params: { axis: { kind: 'line', line: 'nope' } },
      }),
    ).toThrow('Pick a line in Sketch 1 as the axis.');
  });

  it('explains an outline that crosses the axis', async () => {
    const bus = new CommandBus(createDocument());
    const { feature } = ringSketch(bus, -5);
    bus.execute({ type: 'feature.add', feature });
    const r1 = revolve(bus.doc, feature);
    bus.execute({ type: 'feature.add', feature: r1 });
    const r = await new Rebuilder(geometry).rebuild(bus.doc);
    expect(r.status.get(r1.id)).toMatchObject({
      state: 'error',
      message: 'The outline crosses the axis.',
    });
  });

  it('hollows a body rounded on every edge', async () => {
    const { bus, ex } = startPart();
    bus.execute({ type: 'feature.add', feature: fillet(bus.doc, 2) });
    const rb = new Rebuilder(geometry);
    const rounded = await rb.rebuild(bus.doc);
    const top = rounded.body!.mesh.faceNames.find(
      (n) => n === `${ex.id}/end:${n.split(':').pop()}`,
    )!;
    expect(top).toBeTruthy();
    const h = { ...shell(bus.doc, 1), faces: [top] };
    bus.execute({ type: 'feature.add', feature: h });
    const r = await rb.rebuild(bus.doc);
    expect(r.status.get(h.id)).toEqual({ state: 'ok' });
    const v = r.body!.measure.volume;
    // Thinner than the solid it came from, and not just its skin.
    expect(v).toBeLessThan(rounded.body!.measure.volume * 0.4);
    expect(v).toBeGreaterThan(1000);
    expect(r.body!.measure.bbox.max[2]).toBeCloseTo(10, 3);
  });

  it('rounds a hollowed body with a default that fits its walls', async () => {
    const { bus, ex } = startPart();
    const rb = new Rebuilder(geometry);
    const plain = await rb.rebuild(bus.doc);
    const top = plain.body!.mesh.faceNames.find((n) => n.startsWith(`${ex.id}/end:`))!;
    bus.execute({ type: 'feature.add', feature: { ...shell(bus.doc, 1), faces: [top] } });
    const f = fillet(bus.doc);
    expect(f.radius).toBe(0.4);
    expect(chamfer(bus.doc).distance).toBe(0.4);
    bus.execute({ type: 'feature.add', feature: f });
    const r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toEqual({ state: 'ok' });
  });

  it('hollows the body with the picked face open, and undoes it', async () => {
    const { bus, ex } = startPart();
    const rb = new Rebuilder(geometry);
    const plain = await rb.rebuild(bus.doc);
    const top = plain.body!.mesh.faceNames.find((n) => n.startsWith(`${ex.id}/end:`))!;
    const h = { ...shell(bus.doc, 2), faces: [top] };
    bus.execute({ type: 'feature.add', feature: h });
    expect(h.name).toBe('Shell 1');
    let r = await rb.rebuild(bus.doc);
    expect(r.status.get(h.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeCloseTo(8000 - 36 * 16 * 8, 2);
    const side = plain.body!.mesh.faceNames.find((n) => n.startsWith(`${ex.id}/side:`))!;
    bus.execute({ type: 'feature.update', id: h.id, params: { faces: [top, side] } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(h.id)).toEqual({ state: 'ok' });
    bus.execute({ type: 'feature.update', id: h.id, params: { faces: [] } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(h.id)).toEqual({
      state: 'skipped',
      message: 'Pick the faces to leave open.',
    });
    bus.undo();
    bus.undo();
    expect(bus.doc.part.features[2]).toMatchObject({ faces: [top] });
    expect(() =>
      bus.execute({ type: 'feature.update', id: h.id, params: { thickness: 0 } }),
    ).toThrow('Thickness must be more than 0 mm.');
  });

  it('drills a hole at each lone point from the top, and undoes it', async () => {
    const { bus } = startPart();
    let pts = emptySketchFeature(bus.doc, 'XY');
    pts = { ...pts, sketch: addPoint(addPoint(pts.sketch, -10, 0).sketch, 10, 0).sketch };
    // A circle's center is not a hole center.
    pts = { ...pts, sketch: addCircle(pts.sketch, 'origin', 1).sketch };
    bus.execute({ type: 'feature.add', feature: pts });
    const h = { ...hole(bus.doc, pts), diameter: 4 };
    bus.execute({ type: 'feature.add', feature: h });
    expect(h.name).toBe('Hole 1');
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.status.get(h.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeCloseTo(8000 - 2 * Math.PI * 4 * 10, 2);

    bus.execute({
      type: 'feature.update',
      id: h.id,
      params: {
        through: false,
        depth: 4,
        kind: 'counterbore',
        counterbore: { diameter: 8, depth: 2 },
      },
    });
    r = await rb.rebuild(bus.doc);
    expect(r.body!.measure.volume).toBeCloseTo(8000 - 2 * Math.PI * (16 * 2 + 4 * 2), 2);
    // The counterbore sits at the top face, z = 10.
    const top = r.body!.mesh.faceNames.filter((n) => n.startsWith(`${h.id}/side:seat.`));
    expect(top).toHaveLength(2);

    bus.execute({ type: 'feature.update', id: h.id, params: { flip: true } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(h.id)).toEqual({ state: 'ok' });
    bus.undo();
    bus.undo();
    expect(bus.doc.part.features[3]).toMatchObject({ through: true, kind: 'simple', flip: false });
    expect(() =>
      bus.execute({
        type: 'feature.update',
        id: h.id,
        params: { kind: 'counterbore', counterbore: { diameter: 3, depth: 2 } },
      }),
    ).toThrow('The counterbore must be wider than the hole.');
  });

  it('explains holes with no points, that miss, or with too deep a head', async () => {
    const { bus } = startPart();
    const empty = emptySketchFeature(bus.doc, 'XY');
    bus.execute({ type: 'feature.add', feature: empty });
    const h = hole(bus.doc, empty);
    bus.execute({ type: 'feature.add', feature: h });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.status.get(h.id)).toMatchObject({
      message: 'Sketch 2 has no points.',
      hint: 'Add a point to the sketch for each hole.',
    });
    bus.execute({
      type: 'sketch.set',
      id: empty.id,
      sketch: addPoint(empty.sketch, 100, 100).sketch,
    });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(h.id)).toMatchObject({ message: 'The hole misses the body.' });
    bus.execute({ type: 'sketch.set', id: empty.id, sketch: addPoint(empty.sketch, 0, 0).sketch });
    bus.execute({
      type: 'feature.update',
      id: h.id,
      params: { kind: 'counterbore', counterbore: { diameter: 10, depth: 12 } },
    });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(h.id)).toMatchObject({
      message: 'The counterbore goes deeper than the body.',
    });
  });

  it('repeats a hole in a row and round the origin, and undoes it', async () => {
    const { bus } = startPart();
    let pts = emptySketchFeature(bus.doc, 'XY');
    pts = { ...pts, sketch: addPoint(pts.sketch, -15, 0).sketch };
    bus.execute({ type: 'feature.add', feature: pts });
    const h = { ...hole(bus.doc, pts), diameter: 4 };
    bus.execute({ type: 'feature.add', feature: h });
    const p = { ...pattern(bus.doc, [h]), spacing: 15 };
    bus.execute({ type: 'feature.add', feature: p });
    expect(p.name).toBe('Pattern 1');
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.status.get(p.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeCloseTo(8000 - 3 * Math.PI * 4 * 10, 2);
    const names = r.body!.mesh.faceNames.filter((n) => n.includes('/side:bore.'));
    expect(new Set(names).size).toBe(3);

    bus.execute({ type: 'feature.update', id: p.id, params: { count: 5 } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(p.id)).toMatchObject({ message: 'Copy 4: The hole misses the body.' });

    // Four round the origin, on a circle small enough to stay inside the 40 x 20 box.
    const near = addPoint({ geometry: [], constraints: [] }, 7, 0).sketch;
    bus.execute({ type: 'sketch.set', id: pts.id, sketch: near });
    bus.execute({
      type: 'feature.update',
      id: p.id,
      params: { kind: 'circular', count: 4, angle: 360 },
    });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(p.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeCloseTo(8000 - 4 * Math.PI * 4 * 10, 2);

    expect(() => bus.execute({ type: 'feature.remove', id: h.id })).toThrow(
      'Pattern 1 repeats this feature. Delete it first.',
    );
    expect(() => bus.execute({ type: 'feature.update', id: p.id, params: { count: 1 } })).toThrow(
      'Count must be a whole number from 2 to 100.',
    );
    bus.undo();
    bus.undo();
    bus.undo();
    expect(bus.doc.part.features[4]).toMatchObject({ kind: 'linear', count: 3 });
  });

  it('repeats an extruded boss on a circle at the origin', async () => {
    const { bus } = startPart();
    const boss = circleSketch(bus, 12, 0, 2);
    bus.execute({ type: 'feature.add', feature: boss });
    const ex = { ...extrude(bus.doc, boss, 5), direction: 'reverse' as const };
    bus.execute({ type: 'feature.add', feature: ex });
    const p = { ...pattern(bus.doc, [ex]), kind: 'circular' as const, count: 6 };
    bus.execute({ type: 'feature.add', feature: p });
    const r = await new Rebuilder(geometry).rebuild(bus.doc);
    expect(r.status.get(p.id)).toEqual({ state: 'ok' });
    expect(r.body!.measure.volume).toBeCloseTo(8000 + 6 * Math.PI * 4 * 5, 1);
  });

  it('mirrors a hole and an arc-edged boss across the sketch axes, and undoes it', async () => {
    const { bus } = startPart();
    let pts = emptySketchFeature(bus.doc, 'XY');
    pts = { ...pts, sketch: addPoint(pts.sketch, -12, 4).sketch };
    bus.execute({ type: 'feature.add', feature: pts });
    const h = { ...hole(bus.doc, pts), diameter: 4 };
    bus.execute({ type: 'feature.add', feature: h });

    // A half disc on the box's right face: a line down x = 20 and an arc out to x = 23.
    let half = emptySketchFeature(bus.doc, 'XY');
    let k = half.sketch;
    const ids: string[] = [];
    for (const [x, y] of [
      [20, -3],
      [20, 3],
      [20, 0],
    ] as const) {
      const r = addPoint(k, x, y);
      k = r.sketch;
      ids.push(r.ids[0]!);
    }
    k = addLine(k, ids[1]!, ids[0]!).sketch;
    k = addArc(k, ids[2]!, ids[0]!, ids[1]!).sketch;
    half = { ...half, sketch: k };
    bus.execute({ type: 'feature.add', feature: half });
    const boss = extrude(bus.doc, half, 5);
    bus.execute({ type: 'feature.add', feature: boss });

    const m = mirror(bus.doc, [h, boss]);
    bus.execute({ type: 'feature.add', feature: m });
    expect(m.name).toBe('Mirror 1');
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.status.get(m.id)).toEqual({ state: 'ok' });
    const disc = (Math.PI * 9) / 2;
    expect(r.body!.measure.volume).toBeCloseTo(8000 - 2 * Math.PI * 4 * 10 + 2 * disc * 5, 1);
    // The arc must turn the other way once mirrored, so the copy bulges out to x = -23.
    expect(r.body!.measure.bbox.min[0]).toBeCloseTo(-23, 6);

    bus.execute({ type: 'feature.update', id: m.id, params: { across: 'horizontal' } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(m.id)).toEqual({ state: 'ok' });
    // The half disc sits on the horizontal axis, so its mirror lands on itself.
    expect(r.body!.measure.volume).toBeCloseTo(8000 - 2 * Math.PI * 4 * 10 + disc * 5, 1);

    expect(() => bus.execute({ type: 'feature.remove', id: boss.id })).toThrow(
      'Mirror 1 repeats this feature. Delete it first.',
    );
    bus.undo();
    expect(bus.doc.part.features.at(-1)).toMatchObject({ across: 'vertical' });
  });

  it('sketches on an offset plane to build on top of the part, and undoes it', async () => {
    const { bus } = startPart();
    const top = { ...circleSketch(bus, 0, 0, 5), offset: 10 };
    bus.execute({ type: 'feature.add', feature: top });
    const boss = extrude(bus.doc, top, 5);
    bus.execute({ type: 'feature.add', feature: boss });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.failed).toBeNull();
    expect(r.body!.measure.volume).toBeCloseTo(8000 + Math.PI * 25 * 5, 1);
    expect(r.body!.measure.bbox.max[2]).toBeCloseTo(15, 6);

    // A pocket cut down from the top face.
    bus.execute({ type: 'feature.update', id: top.id, params: { offset: 10 } });
    bus.execute({ type: 'feature.remove', id: boss.id });
    const pocket = { ...cut(bus.doc, top, 4), direction: 'reverse' as const };
    bus.execute({ type: 'feature.add', feature: pocket });
    r = await rb.rebuild(bus.doc);
    expect(r.body!.measure.volume).toBeCloseTo(8000 - Math.PI * 25 * 4, 1);

    bus.execute({ type: 'feature.update', id: top.id, params: { offset: 30 } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(pocket.id)).toMatchObject({ message: 'The cut misses the body.' });
    bus.undo();
    expect(bus.doc.part.features[2]).toMatchObject({ offset: 10 });
    expect(() =>
      bus.execute({ type: 'feature.update', id: top.id, params: { offset: 'up' } }),
    ).toThrow('Offset is a distance in mm.');
  });

  it('explains walls that are too thick and a picked face that is gone', async () => {
    const { bus, ex } = startPart();
    const h = { ...shell(bus.doc, 12), faces: [`${ex.id}/end:nope`] };
    const top = (await new Rebuilder(geometry).rebuild(bus.doc)).body!.mesh.faceNames.find((n) =>
      n.startsWith(`${ex.id}/end:`),
    )!;
    bus.execute({ type: 'feature.add', feature: h });
    const rb = new Rebuilder(geometry);
    let r = await rb.rebuild(bus.doc);
    expect(r.status.get(h.id)).toMatchObject({
      message: '1 picked face is gone.',
      fix: { params: { faces: [] } },
    });
    bus.execute({ type: 'feature.update', id: h.id, params: { faces: [top] } });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(h.id)).toMatchObject({
      state: 'error',
      message: 'The walls are too thick for this body.',
      hint: 'The thickest that builds is 9.9 mm.',
      fix: { params: { thickness: 9.9 } },
    });
    bus.execute({ type: 'feature.update', id: h.id, params: { thickness: 9.9 } });
    expect((await rb.rebuild(bus.doc)).failed).toBeNull();
  });

  it('explains an open sketch', async () => {
    const { bus, sketch, ex } = startPart();
    const s = (bus.doc.part.features[0] as SketchFeature).sketch;
    const line = s.geometry.find((g) => g.kind === 'line')!;
    bus.execute({ type: 'sketch.set', id: sketch.id, sketch: removeFromSketch(s, [line.id]) });
    const r = await new Rebuilder(geometry).rebuild(bus.doc);
    expect(r.status.get(ex.id)).toMatchObject({
      state: 'error',
      message: 'Sketch 1 has no closed outline.',
    });
  });

  it('explains a fillet that is too big and keeps the last good body', async () => {
    const { bus } = startPart();
    const f = fillet(bus.doc, 30);
    bus.execute({ type: 'feature.add', feature: f });
    const r = await new Rebuilder(geometry).rebuild(bus.doc);
    expect(r.failed).toBe(f.id);
    expect(r.status.get(f.id)).toEqual({
      state: 'error',
      message: 'The radius is too large for these edges.',
      hint: 'The largest that builds is 4.9 mm.',
      fix: { label: 'Use 4.9 mm', params: { radius: 4.9 } },
    });
    // Applying the offered fix makes the part rebuild cleanly.
    bus.execute({ type: 'feature.update', id: f.id, params: { radius: 4.9 } });
    const fixed = await new Rebuilder(geometry).rebuild(bus.doc);
    expect(fixed.failed).toBeNull();
    expect(r.body!.measure.volume).toBeCloseTo(8000, 3);
  });

  it('honours suppress and rollback', async () => {
    const { bus, ex } = startPart();
    const f = fillet(bus.doc, 2);
    bus.execute({ type: 'feature.add', feature: f });
    const rb = new Rebuilder(geometry);

    bus.execute({ type: 'feature.suppress', id: f.id, suppressed: true });
    let r = await rb.rebuild(bus.doc);
    expect(r.status.get(f.id)).toEqual({ state: 'suppressed' });
    expect(r.body!.measure.volume).toBeCloseTo(8000, 3);

    bus.execute({ type: 'part.rollback', position: 1 });
    r = await rb.rebuild(bus.doc);
    expect(r.status.get(ex.id)).toEqual({ state: 'rolledBack' });
    expect(r.body).toBeNull();
  });

  it('reuses cached shapes on undo', async () => {
    const { bus, ex } = startPart();
    const rb = new Rebuilder(geometry);
    const first = await rb.rebuild(bus.doc);
    bus.execute({ type: 'feature.update', id: ex.id, params: { depth: 50 } });
    await rb.rebuild(bus.doc);
    bus.undo();
    const again = await rb.rebuild(bus.doc);
    expect(again.body!.shape).toBe(first.body!.shape);
  });
});
