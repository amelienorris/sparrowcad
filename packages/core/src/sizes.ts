import type { HoleFeature, ThreadFeature } from './model.js';

/**
 * Standard screw sizes for holes and threads: ISO metric coarse, and inch
 * UNC and UNF. Every size is stored in mm; inch threads use the same 60°
 * profile as metric ones, so a thread only needs the pitch.
 */
export type SizeSystem = 'metric' | 'inch';

export interface ScrewSize {
  /** Shown and stored: "M5", "1/4-20 UNC", "#10-32 UNF". */
  id: string;
  system: SizeSystem;
  /** Major diameter, mm. */
  major: number;
  /** mm per turn. */
  pitch: number;
  /** Drill for tapping the thread, mm. */
  tap: number;
  /** Normal clearance hole, mm. */
  clearance: number;
  /** Counterbore for a socket head cap screw: width and depth, mm. */
  counterbore: { diameter: number; depth: number };
  /** Countersink for a flat head screw: width across the top, mm, and angle. */
  countersink: { diameter: number; angle: number };
}

const IN = 25.4;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** ISO 261 coarse pitch, ISO 273 medium clearance, ISO 4762 heads (counterbores per common practice). */
const METRIC: [number, number, number, number][] = [
  // major, pitch, clearance, socket head width
  [2, 0.4, 2.4, 3.8],
  [2.5, 0.45, 2.9, 4.5],
  [3, 0.5, 3.4, 5.5],
  [4, 0.7, 4.5, 7],
  [5, 0.8, 5.5, 8.5],
  [6, 1, 6.6, 10],
  [8, 1.25, 9, 13],
  [10, 1.5, 11, 16],
  [12, 1.75, 13.5, 18],
  [16, 2, 17.5, 24],
  [20, 2.5, 22, 30],
];

/** Inch sizes: name, major, UNC and UNF threads per inch and tap drills, normal clearance, socket head width (all inches). */
const INCH: [string, number, number, number, number, number, number, number][] = [
  ['#2', 0.086, 56, 0.07, 64, 0.07, 0.096, 0.14],
  ['#4', 0.112, 40, 0.089, 48, 0.0935, 0.12, 0.183],
  ['#6', 0.138, 32, 0.1065, 40, 0.113, 0.144, 0.226],
  ['#8', 0.164, 32, 0.136, 36, 0.136, 0.1695, 0.27],
  ['#10', 0.19, 24, 0.1495, 32, 0.159, 0.196, 0.312],
  ['1/4', 0.25, 20, 0.201, 28, 0.213, 0.266, 0.375],
  ['5/16', 0.3125, 18, 0.257, 24, 0.272, 0.332, 0.469],
  ['3/8', 0.375, 16, 0.3125, 24, 0.332, 0.397, 0.562],
  ['7/16', 0.4375, 14, 0.368, 20, 0.3906, 0.469, 0.656],
  ['1/2', 0.5, 13, 0.4219, 20, 0.4531, 0.531, 0.75],
  ['5/8', 0.625, 11, 0.5312, 18, 0.5781, 0.656, 0.938],
  ['3/4', 0.75, 10, 0.6562, 16, 0.6875, 0.781, 1.125],
];

export const SCREW_SIZES: readonly ScrewSize[] = [
  ...METRIC.map(([d, p, clearance, head]) => ({
    id: `M${d}`,
    system: 'metric' as const,
    major: d,
    pitch: p,
    tap: r2(d - p),
    clearance,
    counterbore: { diameter: r2(head + 1), depth: r2(d + 0.5) },
    countersink: { diameter: r2(d * 2.24), angle: 90 },
  })),
  ...INCH.flatMap(([name, d, unc, uncTap, unf, unfTap, clearance, head]) =>
    (
      [
        ['UNC', unc, uncTap],
        ['UNF', unf, unfTap],
      ] as const
    ).map(([series, tpi, tap]) => ({
      id: `${name}-${tpi} ${series}`,
      system: 'inch' as const,
      major: r2(d * IN),
      pitch: Math.round((IN / tpi) * 10000) / 10000,
      tap: r2(tap * IN),
      clearance: r2(clearance * IN),
      counterbore: { diameter: r2(head * IN + 0.8), depth: r2(d * IN + 0.5) },
      countersink: { diameter: r2(d * 2 * IN), angle: 82 },
    })),
  ),
];

export function findSize(id: string | undefined): ScrewSize | undefined {
  return id === undefined ? undefined : SCREW_SIZES.find((s) => s.id === id);
}

/** Sizes in one system, smallest first. */
export function sizesIn(system: SizeSystem): ScrewSize[] {
  return SCREW_SIZES.filter((s) => s.system === system);
}

/**
 * The size in `system` closest to `id` across: by major diameter, coarse
 * threads for coarse (metric coarse and UNC) unless `id` is UNF. Returns
 * `id` when it is already in that system.
 */
export function nearestSize(id: string, system: SizeSystem): string {
  const from = findSize(id);
  if (!from) throw new Error(`Unknown size ${id}.`);
  if (from.system === system) return id;
  const fine = from.id.endsWith(' UNF');
  const pool = sizesIn(system).filter((s) => system === 'metric' || s.id.endsWith(' UNF') === fine);
  let best = pool[0]!;
  for (const s of pool)
    if (Math.abs(s.major - from.major) < Math.abs(best.major - from.major)) best = s;
  return best.id;
}

export type HoleFit = 'clearance' | 'tap';

/** Settings that make a hole match a size: its diameter, plus head sizes for counterbores and countersinks. */
export function holeSizeParams(id: string, fit: HoleFit): Partial<HoleFeature> {
  const s = findSize(id);
  if (!s) throw new Error(`Unknown size ${id}.`);
  return {
    size: id,
    fit,
    diameter: fit === 'tap' ? s.tap : s.clearance,
    counterbore: { ...s.counterbore },
    countersink: { ...s.countersink },
  };
}

/** Settings that make a thread match a size. */
export function threadSizeParams(id: string): Partial<ThreadFeature> {
  const s = findSize(id);
  if (!s) throw new Error(`Unknown size ${id}.`);
  return { size: id, pitch: s.pitch };
}
