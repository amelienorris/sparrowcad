import {
  PLANE_FRAMES,
  type MeshData,
  type PlaneId,
  type Vec2,
  type Vec3,
} from '@sparrowcad/protocol';

/** mm a face may be off the sketch plane and still count as on it. Meshes are single precision. */
const ON_PLANE = 1e-3;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec2, b: Vec2, c: Vec2) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/**
 * For each hole center, whether a drill starting on the plane at `offset`
 * starts on a face of the body: a flat face there looks at the drill and
 * reaches within `radius` of the center, and the center is not buried under
 * more of the body. `flip` drills along the plane's normal instead of against it.
 */
export function centersOnFace(
  mesh: MeshData,
  plane: PlaneId,
  offset: number,
  flip: boolean,
  centers: readonly Vec2[],
  radius: number,
): boolean[] {
  const { u, v, normal } = PLANE_FRAMES[plane];
  // Heights are measured from the sketch plane back towards the drill.
  const side = flip ? -1 : 1;
  const spots = centers.map((at) => ({ at, touches: false, above: Infinity, buried: false }));
  const { positions: p, indices } = mesh;
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const tri = [0, 1, 2].map((k): Vec3 => {
      const j = indices[i + k]! * 3;
      return [p[j]!, p[j + 1]!, p[j + 2]!];
    });
    const h = tri.map((q) => side * (dot(q, normal) - offset));
    if (Math.max(...h) < -ON_PLANE) continue;
    const [a, b, c] = tri.map((q): Vec2 => [dot(q, u), dot(q, v)]) as [Vec2, Vec2, Vec2];
    const area = cross(a, b, c);
    // Edge-on triangles neither hold a drill nor cover one.
    if (Math.abs(area) < 1e-12) continue;
    // u × v is the plane's normal, so a positive area faces along it.
    const facesDrill = area * side > 0;
    const flat = h.every((x) => Math.abs(x) <= ON_PLANE);
    for (const s of spots) {
      const wa = cross(b, c, s.at) / area;
      const wb = cross(c, a, s.at) / area;
      const wc = 1 - wa - wb;
      const inside = wa >= -1e-9 && wb >= -1e-9 && wc >= -1e-9;
      if (flat) {
        if (
          facesDrill &&
          (inside ||
            Math.min(
              segmentDistance(s.at, a, b),
              segmentDistance(s.at, b, c),
              segmentDistance(s.at, c, a),
            ) <
              radius - ON_PLANE)
        )
          s.touches = true;
      } else if (inside) {
        // The first surface above shows its back when the center is inside the body.
        const height = wa * h[0]! + wb * h[1]! + wc * h[2]!;
        if (height > ON_PLANE && height < s.above) {
          s.above = height;
          s.buried = facesDrill;
        }
      }
    }
  }
  return spots.map((s) => s.touches && !s.buried);
}
