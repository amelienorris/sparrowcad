import { describe, expect, it } from 'vitest';
import type { Feature, Part } from '@sparrowcad/core';
import { nextFolderName, treeItems } from './tree';

const f = (id: string, folder?: string) =>
  ({ id, name: id, type: 'sketch', ...(folder ? { folder } : {}) }) as unknown as Feature;
const part = (features: Feature[]): Part => ({
  id: 'p',
  name: 'P',
  rollback: null,
  features,
  folders: [
    { id: 'a', name: 'Base' },
    { id: 'b', name: 'Holes' },
  ],
});

describe('treeItems', () => {
  it('groups runs of a folder in history order', () => {
    const items = treeItems(part([f('s1', 'a'), f('e1', 'a'), f('h1'), f('h2', 'b')]));
    expect(items.map((i) => (i.kind === 'folder' ? `[${i.folder.name}]` : i.feature.id))).toEqual([
      '[Base]',
      'h1',
      '[Holes]',
    ]);
    const first = items[0]!;
    expect(first.kind === 'folder' && first.members.map((m) => m.index)).toEqual([0, 1]);
  });

  it('shows a split folder twice rather than reorder history', () => {
    const items = treeItems(part([f('s1', 'a'), f('x'), f('e1', 'a')]));
    expect(items.map((i) => (i.kind === 'folder' ? i.run : i.feature.id))).toEqual([0, 'x', 1]);
  });

  it('filters by feature name, description or folder name', () => {
    const p = part([f('Sketch 1', 'a'), f('Extrude 1', 'a'), f('Hole 1'), f('Fillet 1', 'b')]);
    const names = (q: string) =>
      treeItems(p, q, (x) => (x.id === 'Hole 1' ? 'Hole · ⌀5' : '')).flatMap((i) =>
        i.kind === 'folder' ? i.members.map((m) => m.feature.id) : [i.feature.id],
      );
    expect(names('extr')).toEqual(['Extrude 1']);
    expect(names('⌀5')).toEqual(['Hole 1']);
    expect(names('base')).toEqual(['Sketch 1', 'Extrude 1']);
    expect(names('zzz')).toEqual([]);
  });

  it('names new folders', () => {
    expect(nextFolderName(part([]))).toBe('Folder 1');
  });
});
