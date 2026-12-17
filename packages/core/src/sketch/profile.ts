import type {
  PlaneId,
  ProfileLoop,
  ProfileSegment,
  RegionProfile,
  Vec2,
} from '@sparrowcad/protocol';
import {
  pointOf,
  radiusOf,
  type Sketch,
  type SketchArc,
  type SketchId,
  type SketchLine,
} from './model.js';

export interface ProfileResult {
  regions: RegionProfile[];
  /** Points where an outline is open or branches, for highlighting. */
  openPoints: SketchId[];
}

/**
 * Finds the closed outlines in a sketch and nests them into regions: an
 * outline inside another becomes a hole, an outline inside a hole becomes
 * an island, and so on. Construction geometry is ignored.
 */
export function sketchRegions(s: Sketch, plane: PlaneId): ProfileResult {
  const curves = s.geometry.filter(
    (g): g is SketchLine | SketchArc => (g.kind === 'line' || g.kind === 'arc') && !g.construction,
  );
  const loops: { loop: ProfileLoop; poly: Vec2[] }[] = [];

  for (const c of s.geometry) {
    if (c.kind !== 'circle' || c.construction) continue;
    const ctr = pointOf(s, c.center)!;
    const loop: ProfileLoop = {
      kind: 'circle',
      center: [ctr.x, ctr.y],
      radius: c.radius,
      tag: c.id,
    };
    loops.push({ loop, poly: sampleLoop(loop) });
  }

  // Walk connected chains. Points are shared between curves, so adjacency is exact.
  const ends = (c: SketchLine | SketchArc): [SketchId, SketchId] =>
    c.kind === 'line' ? [c.a, c.b] : [c.start, c.end];
  const byPoint = new Map<SketchId, (SketchLine | SketchArc)[]>();
  for (const c of curves) for (const p of ends(c)) byPoint.set(p, [...(byPoint.get(p) ?? []), c]);
  const openPoints = [...byPoint].filter(([, cs]) => cs.length !== 2).map(([p]) => p);
  const bad = new Set(openPoints);

  const seen = new Set<SketchId>();
  for (const first of curves) {
    if (seen.has(first.id)) continue;
    // Collect the component; skip it if any point in it is open or branching.
    const comp: (SketchLine | SketchArc)[] = [];
    const stack = [first];
    let closed = true;
    while (stack.length) {
      const c = stack.pop()!;
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      comp.push(c);
      for (const p of ends(c)) {
        if (bad.has(p)) closed = false;
        for (const n of byPoint.get(p) ?? []) if (!seen.has(n.id)) stack.push(n);
      }
    }
    if (!closed) continue;

    // Order the component head to tail.
    const segments: ProfileSegment[] = [];
    let current = comp[0]!;
    let at = ends(current)[0];
    const used = new Set<SketchId>();
    for (let i = 0; i < comp.length; i++) {
      used.add(current.id);
      const [e0, e1] = ends(current);
      const forward = e0 === at;
      segments.push(segmentOf(s, current, forward));
      at = forward ? e1 : e0;
      const next = (byPoint.get(at) ?? []).find((n) => !used.has(n.id));
      if (!next) break;
      current = next;
    }
    const loop: ProfileLoop = { kind: 'segments', segments };
    loops.push({ loop, poly: sampleLoop(loop) });
  }

  // Nesting depth: how many other outlines contain this one.
  const depth = loops.map(
    (l, i) =>
      loops.filter((o, j) => j !== i && contains(o.poly, l.poly[0]!) && area(o.poly) > area(l.poly))
        .length,
  );
  const regions: RegionProfile[] = [];
  loops.forEach((l, i) => {
    if (depth[i]! % 2 !== 0) return;
    const holes = loops
      .filter((h, j) => depth[j] === depth[i]! + 1 && contains(l.poly, h.poly[0]!))
      .map((h) => h.loop);
    regions.push({ kind: 'region', plane, outer: l.loop, holes });
  });
  return { regions, openPoints };
}

/**
 * The one path in a sketch: its lines and arcs joined end to end, from one
 * loose end to the other, or all the way round. Null when the curves branch,
 * fall into more than one piece, or there are none. Construction geometry and
 * circles are ignored.
 */
export function sketchPath(s: Sketch): ProfileSegment[] | null {
  const curves = s.geometry.filter(
    (g): g is SketchLine | SketchArc => (g.kind === 'line' || g.kind === 'arc') && !g.construction,
  );
  if (!curves.length) return null;
  const ends = (c: SketchLine | SketchArc): [SketchId, SketchId] =>
    c.kind === 'line' ? [c.a, c.b] : [c.start, c.end];
  const byPoint = new Map<SketchId, (SketchLine | SketchArc)[]>();
  for (const c of curves) for (const p of ends(c)) byPoint.set(p, [...(byPoint.get(p) ?? []), c]);
  if ([...byPoint.values()].some((cs) => cs.length > 2)) return null;
  const loose = [...byPoint].filter(([, cs]) => cs.length === 1).map(([p]) => p);
  if (loose.length !== 0 && loose.length !== 2) return null;
  let at = loose[0] ?? ends(curves[0]!)[0];
  const used = new Set<SketchId>();
  const segments: ProfileSegment[] = [];
  for (;;) {
    const current = (byPoint.get(at) ?? []).find((c) => !used.has(c.id));
    if (!current) break;
    used.add(current.id);
    const [e0, e1] = ends(current);
    const forward = e0 === at;
    segments.push(segmentOf(s, current, forward));
    at = forward ? e1 : e0;
  }
  return used.size === curves.length ? segments : null;
}

function segmentOf(s: Sketch, c: SketchLine | SketchArc, forward: boolean): ProfileSegment {
  const xy = (id: SketchId): Vec2 => {
    const p = pointOf(s, id)!;
    return [p.x, p.y];
  };
  if (c.kind === 'line') {
    const [a, b] = forward ? [xy(c.a), xy(c.b)] : [xy(c.b), xy(c.a)];
    return { kind: 'line', from: a, to: b, tag: c.id };
  }
  const ctr = pointOf(s, c.center)!;
  const r = radiusOf(s, c);
  const a0 = Math.atan2(pointOf(s, c.start)!.y - ctr.y, pointOf(s, c.start)!.x - ctr.x);
  let a1 = Math.atan2(pointOf(s, c.end)!.y - ctr.y, pointOf(s, c.end)!.x - ctr.x);
  if (a1 <= a0) a1 += 2 * Math.PI;
  const am = (a0 + a1) / 2;
  const mid: Vec2 = [ctr.x + r * Math.cos(am), ctr.y + r * Math.sin(am)];
  const [from, to] = forward ? [xy(c.start), xy(c.end)] : [xy(c.end), xy(c.start)];
  return { kind: 'arc', from, mid, to, tag: c.id };
}

/** Polygon approximation of a loop, for containment tests and drawing. */
export function sampleLoop(loop: ProfileLoop, steps = 24): Vec2[] {
  if (loop.kind === 'circle') {
    return Array.from({ length: steps * 2 }, (_, i) => {
      const t = (i / (steps * 2)) * 2 * Math.PI;
      return [
        loop.center[0] + loop.radius * Math.cos(t),
        loop.center[1] + loop.radius * Math.sin(t),
      ];
    });
  }
  const out: Vec2[] = [];
  for (const seg of loop.segments) {
    out.push(seg.from);
    if (seg.kind === 'arc') {
      const circ = circleThrough(seg.from, seg.mid, seg.to);
      if (!circ) continue;
      const [cx, cy, r] = circ;
      const ang = (p: Vec2) => Math.atan2(p[1] - cy, p[0] - cx);
      const mod = (v: number) => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      const a0 = ang(seg.from);
      const toEnd = mod(ang(seg.to) - a0);
      // Sweep the way that passes through mid.
      const sweep = mod(ang(seg.mid) - a0) < toEnd ? toEnd : toEnd - 2 * Math.PI;
      const a1 = a0 + sweep;
      for (let i = 1; i < steps; i++) {
        const t = a0 + ((a1 - a0) * i) / steps;
        out.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
      }
    }
  }
  return out;
}

export function circleThrough(a: Vec2, b: Vec2, c: Vec2): [number, number, number] | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const sq = (p: Vec2) => p[0] * p[0] + p[1] * p[1];
  const ux = (sq(a) * (b[1] - c[1]) + sq(b) * (c[1] - a[1]) + sq(c) * (a[1] - b[1])) / d;
  const uy = (sq(a) * (c[0] - b[0]) + sq(b) * (a[0] - c[0]) + sq(c) * (b[0] - a[0])) / d;
  return [ux, uy, Math.hypot(a[0] - ux, a[1] - uy)];
}

function contains(poly: Vec2[], [x, y]: Vec2): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function area(poly: Vec2[]): number {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
    a += (poly[j]![0] + poly[i]![0]) * (poly[j]![1] - poly[i]![1]);
  return Math.abs(a / 2);
}
