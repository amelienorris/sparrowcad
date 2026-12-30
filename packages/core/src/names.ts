/** A name without its `#n` piece numbers. */
export const baseName = (name: string) => name.replace(/#\d+/g, '');

/**
 * Where a picked face or edge sits in a mesh's list of names: its exact name,
 * or else the first piece of it (`name#1`), as when a body made later has a
 * face of the same name. -1 when it is gone.
 */
export function namedAt(names: readonly string[], name: string): number {
  const at = names.indexOf(name);
  if (at >= 0) return at;
  const base = baseName(name);
  return names.findIndex((n) => baseName(n) === base);
}
