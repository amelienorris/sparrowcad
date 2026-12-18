import { describe, expect, it } from 'vitest';
import { ANGLES, frame } from './render';

describe('render framing', () => {
  it('looks at the middle of the part from the chosen side', () => {
    const f = frame([0, 0, 0], [40, 20, 10], ANGLES.front, 30, 4 / 3);
    expect(f.target).toEqual([20, 10, 5]);
    expect(f.position[1]).toBeLessThan(10);
    // The whole box fits: its bounding sphere is inside the narrower half-angle.
    const radius = Math.hypot(40, 20, 10) / 2;
    expect(radius / f.distance).toBeLessThan(Math.sin((15 * Math.PI) / 180));
  });
  it('backs off further for a tall, narrow picture', () => {
    const wide = frame([0, 0, 0], [10, 10, 10], ANGLES.iso, 30, 2);
    const tall = frame([0, 0, 0], [10, 10, 10], ANGLES.iso, 30, 0.5);
    expect(tall.distance).toBeGreaterThan(wide.distance);
  });
});
