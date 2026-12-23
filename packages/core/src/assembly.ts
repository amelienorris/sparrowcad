import type { MeshData } from '@sparrowcad/protocol';
import type { Id, Part } from './model.js';
import type { HardwareSpec } from './hardware.js';
import { namedAt } from './points.js';

/**
 * Assemblies: parts placed together and held by mates. An assembly keeps its
 * own copy of every part it uses (a component), so a file opens the same
 * anywhere. Instances place a component; mates pull instances into place.
 * Solved positions are a cache, like geometry: placements and mates are the
 * source of truth.
 */

export type V3 = [number, number, number];
/** A unit quaternion, x y z w. */
export type Quat = [number, number, number, number];

export interface Placement {
  /** mm */
  position: V3;
  rotation: Quat;
}

/** A copy of a part, as inserted. Every instance of it shares the copy. */
export interface Component {
  id: Id;
  name: string;
  part: Part;
  /** Set for standard hardware from the library: its kind and size, for parts lists. */
  hardware?: HardwareSpec;
}

export interface Instance {
  id: Id;
  name: string;
  component: Id;
  /** Where the part sits before mates move it. */
  placement: Placement;
  /** Fixed parts never move; mates move the others to them. */
  fixed?: boolean;
}

/** A face of one instance, by its generated name. Never a raw index. */
export interface MateRef {
  instance: Id;
  face: string;
}

/**
 * fasten: flat faces together, centres lined up. planar: flat faces together
 * (or `offset` apart), free to slide. concentric: round faces share an axis.
 * parallel, perpendicular and angle only turn: flat faces' normals at 0, 90
 * or `angle` degrees, with no pull together.
 */
export type MateType = 'fasten' | 'planar' | 'concentric' | 'parallel' | 'perpendicular' | 'angle';

/** Mates that only set how faces turn, not where they sit. */
export const TURN_ONLY: readonly MateType[] = ['parallel', 'perpendicular', 'angle'];

export interface Mate {
  id: Id;
  name: string;
  type: MateType;
  a: MateRef;
  b: MateRef;
  /** mm between the faces, along the first face's normal. 0 when left out. */
  offset?: number;
  /** Faces point the same way instead of facing each other. */
  flip?: boolean;
  /** Degrees between the faces, for an angle mate. */
  angle?: number;
}

export interface Assembly {
  components: Component[];
  instances: Instance[];
  mates: Mate[];
  /** 0 together, 1 fully apart. A view setting saved with the file. 0 when left out. */
  explode?: number;
}

export const IDENTITY: Placement = { position: [0, 0, 0], rotation: [0, 0, 0, 1] };

// ---- vector and rotation helpers -------------------------------------------

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const length = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => scale(a, 1 / (length(a) || 1));

export function quatMul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function rotate(q: Quat, v: V3): V3 {
  const u: V3 = [q[0], q[1], q[2]];
  const t = scale(cross(u, v), 2);
  return add(add(v, scale(t, q[3])), cross(u, t));
}

function normalizeQuat(q: Quat): Quat {
  const n = Math.hypot(...q) || 1;
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

/** The smallest rotation taking unit vector `from` onto unit vector `to`. */
export function rotationBetween(from: V3, to: V3): Quat {
  const d = dot(from, to);
  if (d > 1 - 1e-12) return [0, 0, 0, 1];
  if (d < -1 + 1e-12) {
    // Half a turn about any axis square to `from`.
    const pick: V3 = Math.abs(from[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const axis = unit(cross(from, pick));
    return [axis[0], axis[1], axis[2], 0];
  }
  const c = cross(from, to);
  return normalizeQuat([c[0], c[1], c[2], 1 + d]);
}

/** A rotation of `deg` degrees about `axis`. */
export function axisAngle(axis: V3, deg: number): Quat {
  const a = unit(axis);
  const h = (deg * Math.PI) / 360;
  const s = Math.sin(h);
  return [a[0] * s, a[1] * s, a[2] * s, Math.cos(h)];
}

export const applyPlacement = (p: Placement, v: V3): V3 => add(rotate(p.rotation, v), p.position);
const applyDir = (p: Placement, v: V3): V3 => rotate(p.rotation, v);

/** Rotates a placement by q about the world point `pivot`. */
function rotateAbout(p: Placement, q: Quat, pivot: V3): Placement {
  return {
    rotation: normalizeQuat(quatMul(q, p.rotation)),
    position: add(rotate(q, sub(p.position, pivot)), pivot),
  };
}

const translate = (p: Placement, d: V3): Placement => ({ ...p, position: add(p.position, d) });

// ---- face frames ------------------------------------------------------------

export type FaceFrame =
  | { kind: 'plane'; origin: V3; normal: V3 }
  | { kind: 'cylinder'; origin: V3; axis: V3; radius: number }
  | { kind: 'other'; origin: V3 };

/**
 * The plane or axis of a face, read from its tessellation. Mesh normals are
 * the surface's own normals, so planes and cylinder axes come out exact.
 * Null when the mesh has no face of that name.
 */
export function faceFrame(mesh: MeshData, name: string): FaceFrame | null {
  const at = namedAt(mesh.faceNames, name);
  if (at < 0) return null;
  const first = mesh.faceRanges[at * 2]!;
  const count = mesh.faceRanges[at * 2 + 1]!;
  const ids = new Set<number>();
  for (let i = first; i < first + count; i++) ids.add(mesh.indices[i]!);
  const pts: V3[] = [];
  const nrm: V3[] = [];
  for (const i of ids) {
    pts.push([mesh.positions[i * 3]!, mesh.positions[i * 3 + 1]!, mesh.positions[i * 3 + 2]!]);
    nrm.push(unit([mesh.normals[i * 3]!, mesh.normals[i * 3 + 1]!, mesh.normals[i * 3 + 2]!]));
  }
  if (!pts.length) return null;
  const centroid = scale(pts.reduce(add, [0, 0, 0]), 1 / pts.length);
  const n0 = nrm[0]!;
  if (nrm.every((n) => dot(n, n0) > 1 - 1e-6))
    return { kind: 'plane', origin: centroid, normal: n0 };

  // A cylinder: every normal is square to the axis, and the axis is square to them all.
  let best = 0;
  let axis: V3 = [0, 0, 1];
  let pair = [0, 0];
  for (let i = 0; i < nrm.length; i++) {
    const c = cross(n0, nrm[i]!);
    const l = length(c);
    if (l > best) {
      best = l;
      axis = scale(c, 1 / l);
      pair = [0, i];
    }
  }
  if (best < 1e-3 || nrm.some((n) => Math.abs(dot(n, axis)) > 1e-4))
    return { kind: 'other', origin: centroid };
  // Lines p - s n from two points cross on the axis; s is the radius.
  const [i, j] = pair as [number, number];
  const flat = (v: V3) => sub(v, scale(axis, dot(v, axis)));
  const p1 = flat(pts[i]!);
  const p2 = flat(pts[j]!);
  const n1 = nrm[i]!;
  const n2 = nrm[j]!;
  // p1 - s n1 = p2 - t n2  →  solve with the cross product against n2.
  const s = dot(cross(sub(p1, p2), n2), axis) / dot(cross(n1, n2), axis);
  const radius = Math.abs(s);
  const r = Math.sign(s) || 1;
  const centres = pts.map((p, k) => sub(p, scale(nrm[k]!, r * radius)));
  const centre = scale(centres.reduce(add, [0, 0, 0]), 1 / centres.length);
  if (centres.some((c) => length(flat(sub(c, centre))) > 1e-3 * Math.max(1, radius)))
    return { kind: 'other', origin: centroid };
  return { kind: 'cylinder', origin: centre, axis, radius };
}

function placeFrame(p: Placement, f: FaceFrame): FaceFrame {
  const origin = applyPlacement(p, f.origin);
  if (f.kind === 'plane') return { kind: 'plane', origin, normal: applyDir(p, f.normal) };
  if (f.kind === 'cylinder') return { ...f, origin, axis: applyDir(p, f.axis) };
  return { kind: 'other', origin };
}

// ---- mate solving -----------------------------------------------------------

export type MateStatus = 'ok' | 'conflict' | 'missing-face' | 'wrong-face';

export interface Solved {
  /** World placement of every instance, by id. */
  placements: Map<Id, Placement>;
  status: Map<Id, MateStatus>;
}

/**
 * Moves instances so their mates hold. Fixed instances never move (the first
 * instance counts as fixed when none is). Each mate moves the instance that
 * sits further from a fixed one, so chains settle outward. Mates are applied
 * in turn until they all hold; any still out after that are conflicts.
 *
 * `frames` gives a face's frame in its instance's own coordinates.
 */
export function solveMates(
  asm: Assembly,
  frames: (ref: MateRef) => FaceFrame | null,
  rounds = 40,
): Solved {
  const placements = new Map(asm.instances.map((i) => [i.id, i.placement]));
  const status = new Map<Id, MateStatus>();
  const grounded = new Set(asm.instances.filter((i) => i.fixed).map((i) => i.id));
  if (!grounded.size && asm.instances[0]) grounded.add(asm.instances[0].id);

  // Distance from a fixed instance through mates, so movers are picked outward.
  const depth = new Map<Id, number>([...grounded].map((id) => [id, 0]));
  for (let changed = true; changed;) {
    changed = false;
    for (const m of asm.mates) {
      for (const [x, y] of [
        [m.a.instance, m.b.instance],
        [m.b.instance, m.a.instance],
      ] as const) {
        const d = depth.get(x);
        if (d !== undefined && (depth.get(y) ?? Infinity) > d + 1) {
          depth.set(y, d + 1);
          changed = true;
        }
      }
    }
  }

  const usable: { m: Mate; fa: FaceFrame; fb: FaceFrame }[] = [];
  for (const m of asm.mates) {
    const fa = frames(m.a);
    const fb = frames(m.b);
    if (!fa || !fb || !placements.has(m.a.instance) || !placements.has(m.b.instance)) {
      status.set(m.id, 'missing-face');
      continue;
    }
    const want = m.type === 'concentric' ? 'cylinder' : 'plane';
    if (fa.kind !== want || fb.kind !== want) {
      status.set(m.id, 'wrong-face');
      continue;
    }
    usable.push({ m, fa, fb });
  }

  const step = (m: Mate, fa: FaceFrame, fb: FaceFrame, apply: boolean): number => {
    const da = depth.get(m.a.instance) ?? Infinity;
    const db = depth.get(m.b.instance) ?? Infinity;
    const aFixed = grounded.has(m.a.instance);
    const bFixed = grounded.has(m.b.instance);
    // Move b unless b is fixed or nearer to a fixed part than a is.
    const moveB = !bFixed && (aFixed || db >= da);
    const [still, moving, fs, fm] = moveB
      ? [m.a.instance, m.b.instance, fa, fb]
      : [m.b.instance, m.a.instance, fb, fa];
    const S = placeFrame(placements.get(still)!, fs);
    let P = placements.get(moving)!;
    let M = placeFrame(P, fm);
    const offset = m.offset ?? 0;
    if (S.kind === 'plane' && M.kind === 'plane' && TURN_ONLY.includes(m.type)) {
      // Only the turn: the moving normal goes to `deg` from the still one,
      // keeping the way it already leans, by the smallest turn.
      const deg = m.type === 'parallel' ? 0 : m.type === 'perpendicular' ? 90 : (m.angle ?? 0);
      const base = m.flip ? S.normal : scale(S.normal, -1);
      let side = sub(M.normal, scale(base, dot(M.normal, base)));
      if (length(side) < 1e-9) {
        const pick: V3 = Math.abs(base[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        side = cross(base, pick);
      }
      const rad = (deg * Math.PI) / 180;
      const target = add(scale(base, Math.cos(rad)), scale(unit(side), Math.sin(rad)));
      const turn = rotationBetween(M.normal, unit(target));
      if (apply) placements.set(moving, rotateAbout(P, turn, M.origin));
      return turned(turn);
    }
    if (S.kind === 'plane' && M.kind === 'plane') {
      // Normals face each other unless flipped; the offset runs along the still face's normal.
      const target = m.flip ? S.normal : scale(S.normal, -1);
      const turn = rotationBetween(M.normal, target);
      P = rotateAbout(P, turn, M.origin);
      M = placeFrame(P, fm) as typeof S;
      // With faces opposed, the gap reads the same from either face; flipped, it changes sign.
      const sign = moveB || !m.flip ? 1 : -1;
      let move = scale(S.normal, offset * sign - dot(sub(M.origin, S.origin), S.normal));
      // Fasten also lines up the faces' centres, leaving only a spin about the normal.
      if (m.type === 'fasten') {
        const goal = add(S.origin, scale(S.normal, offset * sign));
        move = sub(goal, M.origin);
      }
      if (apply) placements.set(moving, translate(P, move));
      return turned(turn) + length(move);
    }
    if (S.kind === 'cylinder' && M.kind === 'cylinder') {
      const target = dot(M.axis, S.axis) >= 0 !== !!m.flip ? S.axis : scale(S.axis, -1);
      const turn = rotationBetween(M.axis, target);
      P = rotateAbout(P, turn, M.origin);
      M = placeFrame(P, fm) as typeof S;
      const gap = sub(M.origin, S.origin);
      const move = scale(sub(gap, scale(S.axis, dot(gap, S.axis))), -1);
      if (apply) placements.set(moving, translate(P, move));
      return turned(turn) + length(move);
    }
    return 0;
  };

  for (let r = 0; r < rounds; r++) {
    let worst = 0;
    for (const { m, fa, fb } of usable) worst = Math.max(worst, step(m, fa, fb, true));
    if (worst < 1e-9) break;
  }
  for (const { m, fa, fb } of usable)
    status.set(m.id, step(m, fa, fb, false) < 1e-4 ? 'ok' : 'conflict');
  return { placements, status };
}

/** How far a rotation is from none: the sine of half its angle. */
const turned = (q: Quat) => Math.hypot(q[0], q[1], q[2]);

// ---- exploded views --------------------------------------------------------

/**
 * How far each instance moves for an exploded view: straight away from the
 * middle of the assembly, scaled by `amount` (0 to 1) and the assembly's
 * size. Fixed instances stay put. `centres` are world box centres.
 */
export function explodeOffsets(
  asm: Assembly,
  centres: Map<Id, V3>,
  size: number,
  amount = asm.explode ?? 0,
): Map<Id, V3> {
  const out = new Map<Id, V3>();
  const pts = [...centres.values()];
  if (!pts.length || !amount) return out;
  const middle = scale(pts.reduce(add, [0, 0, 0]), 1 / pts.length);
  asm.instances.forEach((inst, k) => {
    const c = centres.get(inst.id);
    if (!c || inst.fixed) return;
    let dir = sub(c, middle);
    // A part at the very middle moves up, then the next ones fan out.
    if (length(dir) < 1e-6) dir = [0, 0, 1 + k * 0.01];
    out.set(inst.id, scale(unit(dir), amount * size));
  });
  return out;
}

export function createAssemblyData(): Assembly {
  return { components: [], instances: [], mates: [] };
}
