import type { HoleSpec, Vec2 } from './messages.js';

/** How far a hole's drill reaches back past its start, so the entry cuts cleanly. */
export const HOLE_LEAD = 1;

/** How deep a countersink cone reaches below the start. */
export function countersinkDepth(diameter: number, top: number, angle: number): number {
  return (top - diameter) / 2 / Math.tan((angle * Math.PI) / 360);
}

/**
 * The half cross-section a hole is turned from, as a closed chain of tagged
 * lines. x is the distance from the hole's axis, y the depth below its start.
 * The last line runs up the axis. Both services build holes from this.
 */
export function holeOutline(h: HoleSpec): { from: Vec2; to: Vec2; tag: string }[] {
  const r = h.diameter / 2;
  const top = -HOLE_LEAD;
  const pts: [Vec2, string][] = [];
  if (h.counterbore) {
    const rc = h.counterbore.diameter / 2;
    const dc = h.counterbore.depth;
    pts.push([[0, top], 'lead'], [[rc, top], 'cbore'], [[rc, dc], 'seat'], [[r, dc], 'bore']);
  } else if (h.countersink) {
    const rs = h.countersink.diameter / 2;
    const ds = countersinkDepth(h.diameter, h.countersink.diameter, h.countersink.angle);
    pts.push([[0, top], 'lead'], [[rs, top], 'lead'], [[rs, 0], 'csink'], [[r, ds], 'bore']);
  } else {
    pts.push([[0, top], 'lead'], [[r, top], 'bore']);
  }
  pts.push([[r, h.depth], 'bottom'], [[0, h.depth], 'axis']);
  return pts.map(([from, tag], i) => ({ from, to: pts[(i + 1) % pts.length]![0], tag }));
}

/**
 * The groove an ISO metric thread cuts, from the basic profile: 5/8 of the
 * fundamental triangle deep, with flats of pitch/8 at the major radius and
 * pitch/4 at the minor. `radius` is the major radius of a shaft, or the minor
 * radius of a bore when `inside`.
 */
export function threadProfile(
  radius: number,
  pitch: number,
  inside: boolean,
): {
  pitch: number;
  coverRadius: number;
  rootRadius: number;
  coverHalfWidth: number;
  rootHalfWidth: number;
} {
  const depth = ((5 / 8) * Math.sqrt(3) * pitch) / 2;
  return inside
    ? {
        pitch,
        coverRadius: radius,
        rootRadius: radius + depth,
        coverHalfWidth: (3 * pitch) / 8,
        rootHalfWidth: pitch / 16,
      }
    : {
        pitch,
        coverRadius: radius,
        rootRadius: radius - depth,
        coverHalfWidth: (7 * pitch) / 16,
        rootHalfWidth: pitch / 8,
      };
}
