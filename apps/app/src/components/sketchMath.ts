import {
  ORIGIN,
  pointOf,
  radiusOf,
  type Sketch,
  type SketchArc,
  type SketchGeometry,
  type SketchId,
} from '@sparrowcad/core';

export interface View {
  /** Sketch coordinates at the centre of the screen, mm. */
  cx: number;
  cy: number;
  /** Pixels per mm. */
  scale: number;
  w: number;
  h: number;
}

export const toScreen = (v: View, x: number, y: number): [number, number] => [
  v.w / 2 + (x - v.cx) * v.scale,
  v.h / 2 - (y - v.cy) * v.scale,
];

export const toSketch = (v: View, sx: number, sy: number): [number, number] => [
  v.cx + (sx - v.w / 2) / v.scale,
  v.cy - (sy - v.h / 2) / v.scale,
];

/** Grid step that keeps grid lines 12 to 60 px apart. */
export function gridStep(scale: number): number {
  const steps = [0.1, 0.5, 1, 5, 10, 50, 100, 500];
  return steps.find((s) => s * scale >= 12) ?? 1000;
}

export function arcAngles(s: Sketch, a: SketchArc) {
  const c = pointOf(s, a.center)!;
  const st = pointOf(s, a.start)!;
  const en = pointOf(s, a.end)!;
  const a0 = Math.atan2(st.y - c.y, st.x - c.x);
  let a1 = Math.atan2(en.y - c.y, en.x - c.x);
  if (a1 <= a0) a1 += 2 * Math.PI;
  return { c, r: radiusOf(s, a), a0, a1 };
}

/** Distance in pixels from a screen point to a piece of geometry. */
export function hitDistance(v: View, s: Sketch, g: SketchGeometry, sx: number, sy: number): number {
  const scr = (id: SketchId) => {
    const p = pointOf(s, id)!;
    return toScreen(v, p.x, p.y);
  };
  switch (g.kind) {
    case 'point': {
      const [px, py] = toScreen(v, g.x, g.y);
      return Math.hypot(px - sx, py - sy);
    }
    case 'line': {
      const [ax, ay] = scr(g.a);
      const [bx, by] = scr(g.b);
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((sx - ax) * dx + (sy - ay) * dy) / len2));
      return Math.hypot(ax + t * dx - sx, ay + t * dy - sy);
    }
    case 'circle': {
      const [cx, cy] = scr(g.center);
      return Math.abs(Math.hypot(sx - cx, sy - cy) - g.radius * v.scale);
    }
    case 'arc': {
      const { c, r, a0, a1 } = arcAngles(s, g);
      const [x, y] = toSketch(v, sx, sy);
      let t = Math.atan2(y - c.y, x - c.x);
      while (t < a0) t += 2 * Math.PI;
      if (t > a1) return Infinity;
      return Math.abs(Math.hypot(x - c.x, y - c.y) - r) * v.scale;
    }
  }
}

/** The nearest point (origin included) within a pixel radius, or null. */
export function nearestPoint(
  v: View,
  s: Sketch,
  sx: number,
  sy: number,
  within = 9,
): SketchId | null {
  let best: SketchId | null = null;
  let bestD = within;
  for (const p of [pointOf(s, ORIGIN)!, ...s.geometry.filter((g) => g.kind === 'point')]) {
    const d = hitDistance(v, s, p, sx, sy);
    if (d < bestD) {
      bestD = d;
      best = p.id;
    }
  }
  return best;
}

/** The nearest curve within a pixel radius, or null. */
export function nearestCurve(
  v: View,
  s: Sketch,
  sx: number,
  sy: number,
  within = 7,
): SketchId | null {
  let best: SketchId | null = null;
  let bestD = within;
  for (const g of s.geometry) {
    if (g.kind === 'point') continue;
    const d = hitDistance(v, s, g, sx, sy);
    if (d < bestD) {
      bestD = d;
      best = g.id;
    }
  }
  return best;
}

/** SVG path for an arc in screen space. */
export function arcPath(v: View, s: Sketch, a: SketchArc): string {
  const { c, r, a0, a1 } = arcAngles(s, a);
  const [x0, y0] = toScreen(v, c.x + r * Math.cos(a0), c.y + r * Math.sin(a0));
  const [x1, y1] = toScreen(v, c.x + r * Math.cos(a1), c.y + r * Math.sin(a1));
  const large = a1 - a0 > Math.PI ? 1 : 0;
  // Screen y is flipped, so counter-clockwise in the sketch is sweep-flag 0.
  return `M ${x0} ${y0} A ${r * v.scale} ${r * v.scale} 0 ${large} 0 ${x1} ${y1}`;
}

export const fmt = (n: number) => String(Math.round(n * 100) / 100);
