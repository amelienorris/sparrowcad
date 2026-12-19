import { describe, expect, it } from 'vitest';
import { CommandBus, CommandError, createDocument, rectangleSketch } from './index.js';

describe('feature comments', () => {
  it('adds, edits, resolves and deletes, each undoable', () => {
    const bus = new CommandBus(createDocument());
    const sketch = rectangleSketch(bus.doc, 'XY', 40, 20);
    bus.execute({ type: 'feature.add', feature: sketch });
    const c = { id: 'c1', feature: sketch.id, text: 'Make this wider', at: '2026-12-18T10:00:00Z' };
    bus.execute({ type: 'comment.set', id: 'c1', comment: c });
    expect(bus.doc.part.comments).toEqual([c]);
    bus.execute({ type: 'comment.set', id: 'c1', comment: { ...c, resolved: true } });
    expect(bus.doc.part.comments![0]!.resolved).toBe(true);
    bus.execute({ type: 'comment.set', id: 'c1', comment: null });
    expect(bus.doc.part.comments).toBeUndefined();
    bus.undo();
    expect(bus.doc.part.comments![0]!.resolved).toBe(true);
    bus.undo();
    expect(bus.doc.part.comments![0]!.resolved).toBeUndefined();
    bus.undo();
    expect(bus.doc.part.comments).toBeUndefined();
    expect(() =>
      bus.execute({ type: 'comment.set', id: 'c2', comment: { ...c, id: 'c2', text: ' ' } }),
    ).toThrow(CommandError);
    expect(() =>
      bus.execute({ type: 'comment.set', id: 'c2', comment: { ...c, id: 'c2', feature: 'x' } }),
    ).toThrow(CommandError);
  });
});
