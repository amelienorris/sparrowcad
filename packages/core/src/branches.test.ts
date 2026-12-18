import { describe, expect, it } from 'vitest';
import {
  CommandBus,
  activeBranch,
  branchesOf,
  createBranch,
  createDocument,
  deleteBranch,
  extrude,
  fillet,
  mergeBranch,
  mergeParts,
  rectangleSketch,
  switchBranch,
  writeSpcad,
  readSpcad,
} from './index.js';

function block() {
  const bus = new CommandBus(createDocument('Block'));
  const s = rectangleSketch(bus.doc, 'XY', 40, 20);
  bus.execute({ type: 'feature.add', feature: s });
  const ex = extrude(bus.doc, s, 10);
  bus.execute({ type: 'feature.add', feature: ex });
  return { bus, ex };
}

describe('branches', () => {
  it('makes, switches and deletes branches, all undoable', () => {
    const { bus, ex } = block();
    expect(activeBranch(bus.doc).name).toBe('Main');
    bus.execute(createBranch(bus.doc, 'b1', 'Rounder'), { label: 'New branch Rounder' });
    expect(branchesOf(bus.doc).list.map((b) => b.name)).toEqual(['Main', 'Rounder']);
    bus.execute({ type: 'feature.add', feature: fillet(bus.doc, 2) });
    expect(bus.doc.part.features).toHaveLength(3);
    bus.execute(switchBranch(bus.doc, 'main'));
    expect(bus.doc.part.features).toHaveLength(2);
    expect(activeBranch(bus.doc).id).toBe('main');
    bus.execute(switchBranch(bus.doc, 'b1'));
    expect(bus.doc.part.features).toHaveLength(3);
    bus.undo();
    expect(activeBranch(bus.doc).id).toBe('main');
    expect(() => deleteBranch(bus.doc, 'main')).toThrow('Switch to another branch first.');
    bus.execute(deleteBranch(bus.doc, 'b1'));
    expect(bus.doc.branches).toBeUndefined();
    bus.undo();
    expect(branchesOf(bus.doc).list).toHaveLength(2);
    expect(bus.doc.part.features[1]!.id).toBe(ex.id);
    expect(() => bus.execute(createBranch(bus.doc, 'b2', 'rounder'))).toThrow(
      'Two branches share a name.',
    );
  });

  it('merges a branch back, taking changes made on one side only', () => {
    const { bus, ex } = block();
    bus.execute(createBranch(bus.doc, 'b1', 'Taller'));
    bus.execute({ type: 'feature.update', id: ex.id, params: { depth: 25 } });
    const f = fillet(bus.doc, 1);
    bus.execute({ type: 'feature.add', feature: f });
    bus.execute(switchBranch(bus.doc, 'main'));
    bus.execute({ type: 'document.rename', name: 'Block v2' });
    const { command, result } = mergeBranch(bus.doc, 'b1');
    expect(result.conflicts).toEqual([]);
    expect(result.changes).toBe(2);
    bus.execute(command, { label: 'Merge Taller' });
    expect(bus.doc.part.features.map((x) => x.id)).toEqual([
      bus.doc.part.features[0]!.id,
      ex.id,
      f.id,
    ]);
    expect(bus.doc.part.features[1]).toMatchObject({ depth: 25 });
    // Merging again brings nothing new.
    expect(mergeBranch(bus.doc, 'b1').result.changes).toBe(0);
    bus.undo();
    expect(bus.doc.part.features).toHaveLength(2);
  });

  it('keeps the active side where both changed the same feature, and says so', () => {
    const { bus, ex } = block();
    const base = bus.doc.part;
    const ours = {
      ...base,
      features: base.features.map((x) => (x.id === ex.id ? { ...x, depth: 5 } : x)),
    };
    const theirs = {
      ...base,
      features: base.features.map((x) => (x.id === ex.id ? { ...x, depth: 50 } : x)),
    };
    const r = mergeParts(base, ours, theirs);
    expect(r.part.features[1]).toMatchObject({ depth: 5 });
    expect(r.conflicts).toEqual([{ id: ex.id, name: 'Extrude 1', reason: 'Changed on both' }]);
  });

  it('merges variables and deletions', () => {
    const { bus, ex } = block();
    const base = { ...bus.doc.part, variables: [{ name: 'w', expr: '40' }] };
    const theirs = {
      ...base,
      features: base.features.filter((x) => x.id !== ex.id),
      variables: [
        { name: 'w', expr: '60' },
        { name: 'h', expr: '5' },
      ],
    };
    const r = mergeParts(base, base, theirs);
    expect(r.part.features.map((x) => x.id)).not.toContain(ex.id);
    expect(r.part.variables).toEqual([
      { name: 'w', expr: '60' },
      { name: 'h', expr: '5' },
    ]);
    expect(r.conflicts).toEqual([]);
  });

  it('saves and opens with its branches', () => {
    const { bus } = block();
    bus.execute(createBranch(bus.doc, 'b1', 'Idea'));
    const back = readSpcad(writeSpcad(bus.doc, []));
    expect(back.doc.branches).toEqual(bus.doc.branches);
  });
});
