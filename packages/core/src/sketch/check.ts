import { ORIGIN, constraintRefs, curvePoints, isDimension, type Sketch } from './model.js';

/** Structural check: ids unique, references resolve, numbers sane. Returns a message or null. */
export function checkSketch(s: Sketch): string | null {
  if (!s || !Array.isArray(s.geometry) || !Array.isArray(s.constraints))
    return 'The sketch is damaged.';
  const ids = new Set<string>([ORIGIN]);
  for (const g of [...s.geometry, ...s.constraints]) {
    if (ids.has(g.id)) return `The sketch has two items called ${g.id}.`;
    ids.add(g.id);
  }
  const points = new Set([
    ORIGIN,
    ...s.geometry.filter((g) => g.kind === 'point').map((g) => g.id),
  ]);
  for (const g of s.geometry) {
    if (g.kind === 'point') {
      if (!Number.isFinite(g.x) || !Number.isFinite(g.y)) return 'A sketch point has no position.';
      continue;
    }
    if (!curvePoints(g).every((p) => points.has(p)))
      return 'A sketch curve lost one of its points.';
    if (g.kind === 'circle' && !(g.radius > 0)) return 'Circles need a radius above 0 mm.';
  }
  for (const c of s.constraints) {
    if (!constraintRefs(c).every((r) => ids.has(r)))
      return 'A constraint points at something deleted.';
    if (isDimension(c) && !(Number.isFinite(c.value) && c.value > 0))
      return 'Dimensions must be more than 0 mm.';
  }
  return null;
}
