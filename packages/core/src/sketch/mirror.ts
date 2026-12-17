import { addConstraint, addPoint, sketchId } from './edit.js';
import { geometryOf, pointOf, type Sketch, type SketchCurve, type SketchId } from './model.js';

/**
 * Mirror: copies curves (and lone points) across a line in the sketch. Each
 * copied point is tied to its original with a symmetric constraint, so the
 * copy follows when the original is edited. Points on the line are shared.
 */
export function mirrorSketch(
  s: Sketch,
  ids: Iterable<SketchId>,
  axis: SketchId,
): { sketch: Sketch; ids: SketchId[] } | null {
  const line = geometryOf(s, axis);
  if (line?.kind !== 'line') return null;
  const a = pointOf(s, line.a);
  const b = pointOf(s, line.b);
  if (!a || !b) return null;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return null;
  const reflect = (x: number, y: number) => {
    const t = ((x - a.x) * dx + (y - a.y) * dy) / len2;
    const fx = a.x + t * dx;
    const fy = a.y + t * dy;
    return { x: 2 * fx - x, y: 2 * fy - y, off: Math.hypot(x - fx, y - fy) };
  };

  let out = s;
  const made: SketchId[] = [];
  const twin = new Map<SketchId, SketchId>();
  const mirrorPoint = (id: SketchId): SketchId => {
    const known = twin.get(id);
    if (known) return known;
    const p = pointOf(out, id)!;
    const m = reflect(p.x, p.y);
    // On the line, the point is its own mirror image.
    if (m.off < 1e-6) {
      twin.set(id, id);
      return id;
    }
    const r = addPoint(out, m.x, m.y);
    out = r.sketch;
    const copy = r.ids[0]!;
    out = addConstraint(out, { kind: 'symmetric', a: id, b: copy, line: axis }).sketch;
    twin.set(id, copy);
    made.push(copy);
    return copy;
  };

  const picked = [...new Set(ids)].filter((id) => id !== axis);
  for (const id of picked) {
    const g = geometryOf(s, id);
    if (!g) continue;
    if (g.kind === 'point') {
      mirrorPoint(g.id);
      continue;
    }
    let copy: SketchCurve;
    const nid = sketchId(out, g.kind === 'line' ? 'l' : g.kind === 'circle' ? 'k' : 'a');
    if (g.kind === 'line') copy = { ...g, id: nid, a: mirrorPoint(g.a), b: mirrorPoint(g.b) };
    else if (g.kind === 'circle') copy = { ...g, id: nid, center: mirrorPoint(g.center) };
    // A mirror image runs the other way round, so start and end swap.
    else
      copy = {
        ...g,
        id: nid,
        center: mirrorPoint(g.center),
        start: mirrorPoint(g.end),
        end: mirrorPoint(g.start),
      };
    out = { ...out, geometry: [...out.geometry, copy] };
    made.push(nid);
    // A circle's centre does not fix its size; keep the copy the same size.
    if (g.kind === 'circle') out = addConstraint(out, { kind: 'equal', a: g.id, b: nid }).sketch;
  }
  if (!made.length) return null;
  // A mirrored arc's points already sit on its circle, so tying all three to
  // their originals says one thing twice. For one new point per copied arc,
  // keep only the square-to-the-line half of the tie.
  const loosened = new Set<SketchId>();
  for (const g of out.geometry) {
    if (g.kind !== 'arc' || !made.includes(g.id)) continue;
    for (const p of [g.end, g.start, g.center]) {
      const tie = out.constraints.find((c) => c.kind === 'symmetric' && c.b === p);
      if (!tie || loosened.has(p) || !made.includes(p)) continue;
      loosened.add(p);
      out = {
        ...out,
        constraints: out.constraints.map((c) => (c.id === tie.id ? { ...c, square: true } : c)),
      };
      break;
    }
  }
  return { sketch: out, ids: made };
}
