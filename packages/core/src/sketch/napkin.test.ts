import { describe, expect, it } from 'vitest';
import {
  addNapkin,
  addPoint,
  emptySketch,
  recognize,
  sketchRegions,
  type Stroke,
} from '../index.js';

/** A wobbly hand: a fixed pseudo-random jitter so tests repeat. */
function hand(points: [number, number][], steps = 20, wobble = 0.6): Stroke {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * wobble;
  const out: [number, number][] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b] = [points[i]!, points[i + 1]!];
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      out.push([a[0] + (b[0] - a[0]) * t + rnd(), a[1] + (b[1] - a[1]) * t + rnd()]);
    }
  }
  out.push(points[points.length - 1]!);
  return out;
}

const circle = (cx: number, cy: number, r: number, n = 40, wobble = 0.5): Stroke =>
  hand(
    Array.from({ length: n + 1 }, (_, i) => [
      cx + r * Math.cos((i / n) * 2 * Math.PI),
      cy + r * Math.sin((i / n) * 2 * Math.PI),
    ]),
    2,
    wobble,
  );

describe('napkin mode', () => {
  it('reads a wobbly near-level stroke as an exactly level line', () => {
    const s = recognize(
      hand([
        [0, 0],
        [50, 3],
      ]),
    );
    expect(s?.kind).toBe('line');
    const [a, b] = (s as { points: [number, number][] }).points;
    expect(a![1]).toBe(b![1]);
  });

  it('reads a slanted stroke as a slanted line', () => {
    const s = recognize(
      hand([
        [0, 0],
        [40, 30],
      ]),
    );
    expect(s?.kind).toBe('line');
    const [a, b] = (s as { points: [number, number][] }).points;
    expect(b![1] - a![1]).toBeGreaterThan(20);
  });

  it('reads a closed round stroke as a circle', () => {
    const s = recognize(circle(10, 5, 20));
    expect(s?.kind).toBe('circle');
    const c = s as { center: [number, number]; radius: number };
    expect(c.radius).toBeCloseTo(20, 0);
    expect(c.center[0]).toBeCloseTo(10, 0);
  });

  it('reads a closed boxy stroke as a rectangle, even starting mid-side', () => {
    const s = recognize(
      hand([
        [20, 0],
        [40, 1],
        [41, 30],
        [0, 29],
        [-1, 0],
        [21, 1],
      ]),
    );
    expect(s).toMatchObject({ kind: 'rect' });
    const r = s as { x0: number; x1: number; y0: number; y1: number };
    expect(r.x1 - r.x0).toBeCloseTo(41, 0);
    expect(r.y1 - r.y0).toBeCloseTo(29.5, 0);
  });

  it('reads a closed triangle as a closed outline that extrudes', () => {
    const s = recognize(
      hand([
        [0, 0],
        [40, 0],
        [20, 30],
        [0, 0],
      ]),
    )!;
    expect(s).toMatchObject({ kind: 'polyline', closed: true });
    const { sketch } = addNapkin(emptySketch(), s, 2);
    expect(sketchRegions(sketch, 'XY').regions).toHaveLength(1);
    // The bottom is held level.
    expect(sketch.constraints.filter((c) => c.kind === 'horizontal')).toHaveLength(1);
  });

  it('joins an open stroke to points already in the sketch', () => {
    const start = addPoint(emptySketch(), 0, 0);
    const s = recognize(
      hand([
        [0.8, 0.5],
        [30, 0.4],
      ]),
    )!;
    const { sketch, label } = addNapkin(start.sketch, s, 2);
    expect(label).toBe('Draw line by hand');
    expect(sketch.geometry.filter((g) => g.kind === 'point')).toHaveLength(2);
    const line = sketch.geometry.find((g) => g.kind === 'line')!;
    expect(line).toMatchObject({ a: start.ids[0] });
  });

  it('ignores a tap', () => {
    expect(recognize([[1, 1]])).toBeNull();
    expect(
      recognize([
        [1, 1],
        [1, 1],
      ]),
    ).toBeNull();
  });
});
