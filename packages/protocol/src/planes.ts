import type { PlaneId, Vec2, Vec3 } from './messages.js';

export interface PlaneFrame {
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  normal: Vec3;
}

export const PLANE_FRAMES: Record<PlaneId, PlaneFrame> = {
  XY: { origin: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], normal: [0, 0, 1] },
  XZ: { origin: [0, 0, 0], u: [1, 0, 0], v: [0, 0, 1], normal: [0, -1, 0] },
  YZ: { origin: [0, 0, 0], u: [0, 1, 0], v: [0, 0, 1], normal: [1, 0, 0] },
};

export const PLANE_NAMES: Record<PlaneId, string> = { XY: 'Top', XZ: 'Front', YZ: 'Right' };

/** Maps a plane (u, v) point to world xyz. */
export function planeToWorld(plane: PlaneId, [a, b]: Vec2): Vec3 {
  const { origin: o, u, v } = PLANE_FRAMES[plane];
  return [o[0] + a * u[0] + b * v[0], o[1] + a * u[1] + b * v[1], o[2] + a * u[2] + b * v[2]];
}
