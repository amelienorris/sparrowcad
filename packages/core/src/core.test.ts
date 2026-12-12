import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  CommandError,
  Rebuilder,
  createDocument,
  extrude,
  fillet,
  readSpcad,
  rectangleSketch,
  writeSpcad,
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
    expect(manifest).toMatchObject({ format: 'sparrowcad', schema: 1, app: 'test' });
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

  it('explains a fillet that is too big and keeps the last good body', async () => {
    const { bus } = startPart();
    const f = fillet(bus.doc, 30);
    bus.execute({ type: 'feature.add', feature: f });
    const r = await new Rebuilder(geometry).rebuild(bus.doc);
    expect(r.failed).toBe(f.id);
    expect(r.status.get(f.id)).toEqual({
      state: 'error',
      message: 'The radius is too large for these edges.',
      hint: 'Try 4.5 mm or less.',
      fix: { label: 'Use 4.5 mm', params: { radius: 4.5 } },
    });
    // Applying the offered fix makes the part rebuild cleanly.
    bus.execute({ type: 'feature.update', id: f.id, params: { radius: 4.5 } });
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
