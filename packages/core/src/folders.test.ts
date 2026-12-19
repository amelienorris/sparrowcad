import { describe, expect, it } from 'vitest';
import { CommandBus, CommandError, createDocument, extrude, rectangleSketch } from './index.js';

function part() {
  const bus = new CommandBus(createDocument());
  const sketch = rectangleSketch(bus.doc, 'XY', 40, 20);
  bus.execute({ type: 'feature.add', feature: sketch });
  const ex = extrude(bus.doc, sketch, 10);
  bus.execute({ type: 'feature.add', feature: ex });
  return { bus, sketch, ex };
}

describe('tree folders', () => {
  it('makes, renames and removes a folder, each one undo step', () => {
    const { bus, sketch, ex } = part();
    bus.execute(
      { type: 'folder.set', id: 'f1', name: 'Base', features: [sketch.id, ex.id] },
      { label: 'New folder' },
    );
    expect(bus.doc.part.folders).toEqual([{ id: 'f1', name: 'Base' }]);
    expect(bus.doc.part.features.map((f) => f.folder)).toEqual(['f1', 'f1']);

    bus.execute({ type: 'folder.set', id: 'f1', name: 'Body' });
    expect(bus.doc.part.folders![0]!.name).toBe('Body');

    bus.execute({ type: 'folder.set', id: 'f1', name: null });
    expect(bus.doc.part.folders).toBeUndefined();
    expect(bus.doc.part.features.every((f) => f.folder === undefined)).toBe(true);
    // Removing a folder keeps its features.
    expect(bus.doc.part.features).toHaveLength(2);

    bus.undo();
    expect(bus.doc.part.folders).toEqual([{ id: 'f1', name: 'Body' }]);
    expect(bus.doc.part.features.map((f) => f.folder)).toEqual(['f1', 'f1']);
    bus.undo();
    expect(bus.doc.part.folders![0]!.name).toBe('Base');
    bus.undo();
    expect(bus.doc.part.folders ?? []).toEqual([]);
    expect(bus.doc.part.features.every((f) => f.folder === undefined)).toBe(true);
  });

  it('moves a feature in and out of a folder', () => {
    const { bus, sketch, ex } = part();
    bus.execute({ type: 'folder.set', id: 'f1', name: 'Base', features: [sketch.id] });
    bus.execute({ type: 'feature.folder', id: ex.id, folder: 'f1' });
    expect(bus.doc.part.features[1]!.folder).toBe('f1');
    bus.execute({ type: 'feature.folder', id: sketch.id, folder: null });
    expect(bus.doc.part.features[0]!.folder).toBeUndefined();
    bus.undo();
    bus.undo();
    expect(bus.doc.part.features.map((f) => f.folder)).toEqual(['f1', undefined]);
    expect(() => bus.execute({ type: 'feature.folder', id: ex.id, folder: 'nope' })).toThrow(
      CommandError,
    );
  });
});
