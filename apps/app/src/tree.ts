import type { Feature, Folder, Part } from '@sparrowcad/core';

/** A row group in the feature tree: a feature on its own, or a folder's run of features. */
export type TreeItem =
  | { kind: 'feature'; feature: Feature; index: number }
  | {
      kind: 'folder';
      folder: Folder;
      /** Which run of this folder it is, when moves split one into several. */
      run: number;
      members: { feature: Feature; index: number }[];
    };

/**
 * Groups the history into tree rows. Features stay in history order; a
 * folder holds each unbroken run of its features, so a move can split a
 * folder but never reorders what the tree shows.
 */
export function treeItems(
  part: Part,
  filter = '',
  describe: (f: Feature) => string = () => '',
): TreeItem[] {
  const folders = new Map((part.folders ?? []).map((f) => [f.id, f]));
  const runs = new Map<string, number>();
  const out: TreeItem[] = [];
  part.features.forEach((feature, index) => {
    const folder = feature.folder ? folders.get(feature.folder) : undefined;
    const last = out[out.length - 1];
    if (!folder) return out.push({ kind: 'feature', feature, index });
    if (last?.kind === 'folder' && last.folder.id === folder.id)
      return last.members.push({ feature, index });
    const run = runs.get(folder.id) ?? 0;
    runs.set(folder.id, run + 1);
    out.push({ kind: 'folder', folder, run, members: [{ feature, index }] });
  });
  const q = filter.trim().toLowerCase();
  if (!q) return out;
  const hit = (f: Feature) =>
    f.name.toLowerCase().includes(q) || describe(f).toLowerCase().includes(q);
  return out.flatMap((item): TreeItem[] => {
    if (item.kind === 'feature') return hit(item.feature) ? [item] : [];
    if (item.folder.name.toLowerCase().includes(q)) return [item];
    const members = item.members.filter((m) => hit(m.feature));
    return members.length ? [{ ...item, members }] : [];
  });
}

/** "Folder 1", "Folder 2", ... the first name not taken. */
export function nextFolderName(part: Part): string {
  const taken = new Set((part.folders ?? []).map((f) => f.name));
  for (let i = 1; ; i++) if (!taken.has(`Folder ${i}`)) return `Folder ${i}`;
}
