import { CommandBus } from './bus.js';
import type { Command } from './commands.js';
import type { SparrowDocument } from './model.js';
import type { SketchSolver } from './sketch/solve.js';
import { ExpressionError, settle, switchVariant } from './variables.js';
import { strToU8, zipSync } from 'fflate';

/**
 * The document as one variant of it, with any overrides, every bound number
 * settled. Runs on a preview, so the document itself never changes. Null
 * for the variant means the part as it is.
 */
export function variantDocument(
  doc: SparrowDocument,
  variant: string | null,
  solver?: SketchSolver,
  overrides: readonly { name: string; expr: string }[] = [],
): SparrowDocument {
  const bus = new CommandBus(doc);
  const list: Command[] = variant ? switchVariant(doc.part, variant) : [];
  for (const o of overrides) {
    if (!doc.part.variables?.some((v) => v.name === o.name))
      throw new ExpressionError(`There is no variable called ${o.name}.`);
    list.push({ type: 'variable.set', name: o.name, expr: o.expr });
  }
  if (!list.length) return doc;
  const after = bus.preview(list);
  return bus.preview([...list, ...settle(after, solver)]);
}

/** Names of the part's variants, in order. Empty when it has none. */
export const variantNames = (doc: SparrowDocument) => (doc.part.variants ?? []).map((v) => v.name);

/** Several files in one zip, for exporting every variant at once. */
export function zipFiles(
  files: readonly { name: string; data: Uint8Array | string }[],
): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  for (const f of files) entries[f.name] = typeof f.data === 'string' ? strToU8(f.data) : f.data;
  return zipSync(entries, { level: 6 });
}
