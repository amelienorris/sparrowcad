import type { Assembly } from './assembly.js';
import { hardwareDescription } from './hardware.js';
import type { Part } from './model.js';

/**
 * Part properties: a part number, a description and a material, kept with
 * the part. They fill the parts list on drawings and the CSV bill of
 * materials, and the material sets the weight shown under the model.
 */
export interface PartProperties {
  number?: string;
  description?: string;
  /** A material name; one of PART_MATERIALS gives a weight, others are only text. */
  material?: string;
}

/** Common materials and their density in g/cm³. */
export const PART_MATERIALS: readonly { name: string; density: number }[] = [
  { name: 'PLA', density: 1.24 },
  { name: 'PETG', density: 1.27 },
  { name: 'ABS', density: 1.04 },
  { name: 'Nylon', density: 1.14 },
  { name: 'Acrylic', density: 1.18 },
  { name: 'Plywood', density: 0.6 },
  { name: 'Aluminium 6061', density: 2.7 },
  { name: 'Mild steel', density: 7.85 },
  { name: 'Stainless steel', density: 8.0 },
  { name: 'Brass', density: 8.5 },
];

/** Density for a material name, or null when it isn't in the list. */
export function densityOf(material: string | undefined): number | null {
  const m = material?.trim().toLowerCase();
  return PART_MATERIALS.find((x) => x.name.toLowerCase() === m)?.density ?? null;
}

/** Trims every value and drops the empty ones; null when nothing is left. */
export function cleanProperties(p: PartProperties | null | undefined): PartProperties | null {
  if (!p) return null;
  const out: PartProperties = {};
  for (const k of ['number', 'description', 'material'] as const) {
    const v = p[k]?.trim();
    if (v) {
      if (v.length > 200) throw new Error('Keep properties under 200 characters.');
      out[k] = v;
    }
  }
  return Object.keys(out).length ? out : null;
}

export interface BomRow {
  item: number;
  name: string;
  qty: number;
  number?: string;
  description?: string;
  material?: string;
}

/**
 * One row per part in an assembly, with how many copies it has. Standard
 * hardware describes itself when no description is set.
 */
export function partsList(asm: Assembly): BomRow[] {
  return asm.components.map((c, i) => {
    const p = c.part.properties ?? {};
    const description = p.description ?? (c.hardware ? hardwareDescription(c.hardware) : undefined);
    return {
      item: i + 1,
      name: c.name,
      qty: asm.instances.filter((x) => x.component === c.id).length,
      ...(p.number ? { number: p.number } : {}),
      ...(description ? { description } : {}),
      ...(p.material ? { material: p.material } : {}),
    };
  });
}

/** The parts list for a lone part: one row. */
export function partRow(part: Part): BomRow {
  const p = part.properties ?? {};
  return { item: 1, name: part.name, qty: 1, ...p };
}

const cell = (v: string | number | undefined) => {
  const s = v === undefined ? '' : String(v);
  // Quote anything a spreadsheet could misread, and stop formulas running.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) || safe !== s ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** A bill of materials as CSV, one row per part, ready for a spreadsheet. */
export function bomCsv(rows: readonly BomRow[]): string {
  const head = ['Item', 'Part number', 'Name', 'Description', 'Material', 'Qty'];
  const body = rows.map((r) =>
    [r.item, r.number, r.name, r.description, r.material, r.qty].map(cell).join(','),
  );
  return [head.join(','), ...body].join('\r\n') + '\r\n';
}
