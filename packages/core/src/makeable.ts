import type { MeshData } from '@sparrowcad/protocol';
import type { Id, Part } from './model.js';

/**
 * "Can I make this?": quick manufacturability checks on a built body, for 3D
 * printing (thin walls, overhangs, tiny holes) and for CNC milling from the
 * top (sharp inside corners, rounds and holes smaller than the cutter, deep
 * holes). Read from the tessellation alone, so no protocol change. Each
 * finding names the faces it is about and, through their generated names,
 * the feature that made them.
 */

export type Process = 'print' | 'cnc';

export interface PrintRules {
  /** Thinnest wall that prints well, mm. */
  minWall: number;
  /** Smallest hole that prints round, mm across. */
  minHole: number;
  /** Steepest overhang that prints without supports, degrees from vertical. */
  overhang: number;
}

export interface CncRules {
  /** Flat end mill diameter, mm. */
  tool: number;
  /** Deepest hole, as a multiple of its diameter, that drills straight. */
  deepRatio: number;
}

export const DEFAULT_PRINT: PrintRules = { minWall: 0.8, minHole: 2, overhang: 45 };
export const DEFAULT_CNC: CncRules = { tool: 6, deepRatio: 4 };

export type FindingKind =
  | 'thin-wall'
  | 'overhang'
  | 'tiny-hole'
  | 'sharp-corner'
  | 'small-round'
  | 'small-hole'
  | 'deep-hole';

export interface Finding {
  kind: FindingKind;
  /** What is wrong, in a few words with the number that matters. */
  message: string;
  /** How to fix it. */
  hint: string;
  /** The feature that made the faces, when it can be told. */
  feature: Id | null;
  /** Faces involved, by generated name. */
  faces: string[];
  /** Edges involved, by generated name (sharp corners). */
  edges: string[];
}

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const fmt = (n: number) => (n >= 10 ? n.toFixed(0) : n >= 1 ? n.toFixed(1) : n.toFixed(2));

/** The feature a generated face or edge name comes from: the part before the first "/". */
export function featureOfName(part: Part, name: string): Id | null {
  const id = name.slice(0, name.indexOf('/'));
  return part.features.some((f) => f.id === id) ? id : null;
}

/** One face's triangles, as indices into the mesh's triangle list. */
interface Face {
  name: string;
  tris: number[];
}

class Mesh {
  readonly P: Float32Array;
  readonly N: Float32Array;
  readonly I: Uint32Array;
  readonly faces: Face[];
  readonly triFace: Int32Array;
  readonly min: V3;
  readonly max: V3;
  constructor(readonly m: MeshData) {
    this.P = m.positions;
    this.N = m.normals;
    this.I = m.indices;
    this.triFace = new Int32Array(m.indices.length / 3).fill(-1);
    this.faces = m.faceNames.map((name, k) => {
      const first = m.faceRanges[k * 2]! / 3;
      const count = m.faceRanges[k * 2 + 1]! / 3;
      const tris: number[] = [];
      for (let t = first; t < first + count; t++) {
        tris.push(t);
        this.triFace[t] = k;
      }
      return { name, tris };
    });
    this.min = [Infinity, Infinity, Infinity];
    this.max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < this.P.length; i += 3)
      for (let k = 0; k < 3; k++) {
        this.min[k] = Math.min(this.min[k]!, this.P[i + k]!);
        this.max[k] = Math.max(this.max[k]!, this.P[i + k]!);
      }
  }
  p(i: number): V3 {
    return [this.P[i * 3]!, this.P[i * 3 + 1]!, this.P[i * 3 + 2]!];
  }
  n(i: number): V3 {
    return [this.N[i * 3]!, this.N[i * 3 + 1]!, this.N[i * 3 + 2]!];
  }
  tri(t: number): [V3, V3, V3] {
    return [this.p(this.I[t * 3]!), this.p(this.I[t * 3 + 1]!), this.p(this.I[t * 3 + 2]!)];
  }
  /** The triangle's geometric normal (unit) and area. */
  plane(t: number): { n: V3; area: number } {
    const [a, b, c] = this.tri(t);
    const x = cross(sub(b, a), sub(c, a));
    const l = len(x);
    return { n: l ? [x[0] / l, x[1] / l, x[2] / l] : [0, 0, 0], area: l / 2 };
  }
}

/**
 * A uniform grid over the triangles, for casting rays through the body.
 * Rays walk the cells they cross in order and stop at the first hit.
 */
class Grid {
  private cells = new Map<number, number[]>();
  private size: number;
  private dims: [number, number, number];
  constructor(private mesh: Mesh) {
    const ext = sub(mesh.max, mesh.min).map((v) => Math.max(v, 1e-6)) as V3;
    const tris = mesh.I.length / 3;
    // About two triangles per cell on average across the box's surface.
    this.size = Math.max(Math.cbrt((ext[0] * ext[1] * ext[2]) / Math.max(tris, 1)), 1e-3);
    this.dims = ext.map((v) => Math.max(1, Math.ceil(v / this.size))) as [number, number, number];
    for (let t = 0; t < tris; t++) {
      const [a, b, c] = mesh.tri(t);
      const lo = [0, 1, 2].map((k) => this.cell(Math.min(a[k]!, b[k]!, c[k]!), k));
      const hi = [0, 1, 2].map((k) => this.cell(Math.max(a[k]!, b[k]!, c[k]!), k));
      for (let x = lo[0]!; x <= hi[0]!; x++)
        for (let y = lo[1]!; y <= hi[1]!; y++)
          for (let z = lo[2]!; z <= hi[2]!; z++) {
            const key = this.key(x, y, z);
            const list = this.cells.get(key);
            if (list) list.push(t);
            else this.cells.set(key, [t]);
          }
    }
  }
  private cell(v: number, k: number) {
    return Math.min(
      this.dims[k]! - 1,
      Math.max(0, Math.floor((v - this.mesh.min[k]!) / this.size)),
    );
  }
  private key(x: number, y: number, z: number) {
    return (z * this.dims[1] + y) * this.dims[0] + x;
  }

  /** Distance to the first triangle the ray hits, skipping `skip`, and that triangle. */
  cast(o: V3, d: V3, skip: number, maxT = Infinity): { t: number; tri: number } {
    const cell = [0, 1, 2].map((k) => this.cell(o[k]!, k));
    const step = d.map((v) => (v > 0 ? 1 : v < 0 ? -1 : 0));
    const tMax = [0, 1, 2].map((k) => {
      if (!d[k]) return Infinity;
      const edge = this.mesh.min[k]! + (cell[k]! + (d[k]! > 0 ? 1 : 0)) * this.size;
      return (edge - o[k]!) / d[k]!;
    });
    const tDelta = d.map((v) => (v ? this.size / Math.abs(v) : Infinity));
    let best = Infinity;
    let tri = -1;
    const seen = new Set<number>();
    for (;;) {
      const list = this.cells.get(this.key(cell[0]!, cell[1]!, cell[2]!));
      if (list)
        for (const t of list) {
          if (t === skip || seen.has(t)) continue;
          seen.add(t);
          const h = this.hit(o, d, t);
          if (h > 1e-6 && h < best) {
            best = h;
            tri = t;
          }
        }
      // Stop once the nearest hit is inside the cells walked so far.
      const k = tMax[0]! < tMax[1]! ? (tMax[0]! < tMax[2]! ? 0 : 2) : tMax[1]! < tMax[2]! ? 1 : 2;
      if (best <= tMax[k]! || tMax[k]! > maxT) return { t: best, tri };
      cell[k]! += step[k]!;
      if (cell[k]! < 0 || cell[k]! >= this.dims[k]!) return { t: best, tri };
      tMax[k]! += tDelta[k]!;
    }
  }

  /** Möller–Trumbore; the distance along the ray, or -1. */
  private hit(o: V3, d: V3, t: number): number {
    const [a, b, c] = this.mesh.tri(t);
    const e1 = sub(b, a);
    const e2 = sub(c, a);
    const p = cross(d, e2);
    const det = dot(e1, p);
    if (Math.abs(det) < 1e-12) return -1;
    const s = sub(o, a);
    const u = dot(s, p) / det;
    if (u < -1e-9 || u > 1 + 1e-9) return -1;
    const q = cross(s, e1);
    const v = dot(d, q) / det;
    if (v < -1e-9 || u + v > 1 + 1e-9) return -1;
    return dot(e2, q) / det;
  }
}

interface Round {
  face: Face;
  radius: number;
  axis: V3;
  /** Extent along the axis, mm. */
  length: number;
  /** A hole (material outside the surface) rather than a shaft or outside round. */
  concave: boolean;
  /** The axis point level with the face's lowest end, and with its highest. */
  start: V3;
  end: V3;
}

/** Cylindrical faces, read from their vertex normals: all square to one axis, meeting on it. */
function rounds(mesh: Mesh): Round[] {
  const out: Round[] = [];
  for (const face of mesh.faces) {
    const ids = new Set<number>();
    for (const t of face.tris) for (let j = 0; j < 3; j++) ids.add(mesh.I[t * 3 + j]!);
    const vs = [...ids];
    if (vs.length < 4) continue;
    const n0 = mesh.n(vs[0]!);
    let axis: V3 = [0, 0, 0];
    let best = 0;
    for (const v of vs) {
      const c = cross(n0, mesh.n(v));
      const l = len(c);
      if (l > best) {
        best = l;
        axis = [c[0] / l, c[1] / l, c[2] / l];
      }
    }
    if (best < 0.05 || vs.some((v) => Math.abs(dot(mesh.n(v), axis)) > 1e-3)) continue;
    // Each vertex p and normal n meet the axis at p - s n; solve s against the first vertex.
    const flat = (v: V3): V3 => sub(v, scale(axis, dot(v, axis)));
    const p0 = flat(mesh.p(vs[0]!));
    let radius = 0;
    let concave = false;
    let ok = true;
    let lo = Infinity;
    let hi = -Infinity;
    let centre: V3 | null = null;
    for (const v of vs) {
      const along = dot(mesh.p(v), axis);
      lo = Math.min(lo, along);
      hi = Math.max(hi, along);
    }
    for (const v of vs.slice(1)) {
      const n1 = mesh.n(v);
      const den = dot(cross(n0, n1), axis);
      if (Math.abs(den) < 0.05) continue;
      const s = dot(cross(sub(p0, flat(mesh.p(v))), n1), axis) / den;
      radius = Math.abs(s);
      concave = s < 0;
      centre = sub(p0, scale(n0, s));
      break;
    }
    if (!centre || !(radius > 0)) continue;
    for (const v of vs) {
      const d = len(sub(flat(mesh.p(v)), centre));
      if (Math.abs(d - radius) > 1e-2 * Math.max(1, radius)) ok = false;
    }
    if (ok)
      out.push({
        face,
        radius,
        axis,
        length: hi - lo,
        concave,
        start: add(centre, scale(axis, lo)),
        end: add(centre, scale(axis, hi)),
      });
  }
  return out;
}

const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** A round (cylindrical) face of a built body, by its generated name. */
export interface RoundFace {
  name: string;
  radius: number;
  axis: V3;
  start: V3;
  end: V3;
  concave: boolean;
}

/** Every round face of a mesh. Faces split into patches come back once per patch. */
export function roundFaces(meshData: MeshData): RoundFace[] {
  return rounds(new Mesh(meshData)).map((r) => ({
    name: r.face.name,
    radius: r.radius,
    axis: r.axis,
    start: r.start,
    end: r.end,
    concave: r.concave,
  }));
}

/**
 * Checks a built body for one way of making it. Findings come back grouped by
 * feature and kind, worst first within each kind.
 */
export function checkMakeable(
  meshData: MeshData,
  part: Part,
  process: Process,
  rules: { print?: Partial<PrintRules>; cnc?: Partial<CncRules> } = {},
): Finding[] {
  const mesh = new Mesh(meshData);
  const out: Finding[] = [];
  const round = rounds(mesh);
  /** Groups faces by feature and reports each group once. */
  const group = (
    kind: FindingKind,
    items: { face: string; value: number; edge?: string; also?: string }[],
    worst: 'min' | 'max',
    say: (value: number, count: number) => { message: string; hint: string },
  ) => {
    const by = new Map<string, typeof items>();
    for (const it of items) {
      const f = featureOfName(part, it.face) ?? '';
      by.set(f, [...(by.get(f) ?? []), it]);
    }
    for (const [f, list] of by) {
      const values = list.map((i) => i.value);
      const value = worst === 'min' ? Math.min(...values) : Math.max(...values);
      const edges = list.flatMap((i) => (i.edge ? [i.edge] : []));
      out.push({
        kind,
        ...say(value, edges.length || list.length),
        feature: f || null,
        faces: [...new Set(list.flatMap((i) => (i.also ? [i.face, i.also] : [i.face])))],
        edges,
      });
    }
  };

  if (process === 'print') {
    const r = { ...DEFAULT_PRINT, ...rules.print };
    // Overhangs: faces turned further down than the rule, off the bed.
    const limit = Math.sin((r.overhang * Math.PI) / 180);
    const bed = mesh.min[2] + 1e-3;
    const over: { face: string; value: number }[] = [];
    for (const face of mesh.faces) {
      let area = 0;
      let steepest = 0;
      for (const t of face.tris) {
        const { n, area: a } = mesh.plane(t);
        if (-n[2] <= limit + 1e-6) continue;
        if (mesh.tri(t).every((p) => p[2] < bed)) continue;
        area += a;
        steepest = Math.max(steepest, (Math.asin(Math.min(1, -n[2])) * 180) / Math.PI);
      }
      if (area > 1) over.push({ face: face.name, value: steepest });
    }
    group('overhang', over, 'max', (deg) => ({
      message: `Overhang ${fmt(deg)}° from upright`,
      hint: `Past ${r.overhang}° needs supports. Turn the part over, or use a chamfer instead of a round underneath.`,
    }));

    // Thin walls: from points on each face, straight in until the far side.
    const grid = new Grid(mesh);
    const thin: { face: string; value: number; also: string }[] = [];
    for (const face of mesh.faces) {
      let least = Infinity;
      let across = -1;
      for (const t of face.tris) {
        const { n, area } = mesh.plane(t);
        if (area < 1e-6) continue;
        const [a, b, c] = mesh.tri(t);
        const mid = scale([a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]], 1 / 3);
        const inward = scale(n, -1);
        const toward = (v: V3): V3 => [0, 1, 2].map((k) => mid[k]! + 0.6 * (v[k]! - mid[k]!)) as V3;
        for (const p of [mid, toward(a), toward(b), toward(c)]) {
          const hit = grid.cast(p, inward, t, r.minWall * 2);
          if (hit.t < least) {
            least = hit.t;
            across = hit.tri;
          }
        }
      }
      if (least < r.minWall - 1e-6) {
        // A wall has two sides; it belongs to whichever feature came later.
        const other = mesh.faces[mesh.triFace[across]!]?.name ?? face.name;
        const owner = later(part, face.name, other);
        thin.push({ face: owner, value: least, also: owner === face.name ? other : face.name });
      }
    }
    group('thin-wall', thin, 'min', (w) => ({
      message: `Wall ${fmt(w)} mm thick`,
      hint: `Make it at least ${r.minWall} mm so it prints solid.`,
    }));

    const tiny = round
      .filter((c) => c.concave && c.radius * 2 < r.minHole - 1e-6)
      .map((c) => ({ face: c.face.name, value: c.radius * 2 }));
    group('tiny-hole', tiny, 'min', (d) => ({
      message: `Hole ${fmt(d)} mm across`,
      hint: `Holes under ${r.minHole} mm close up. Make it bigger, or drill it after printing.`,
    }));
    return out;
  }

  const r = { ...DEFAULT_CNC, ...rules.cnc };
  const toolR = r.tool / 2;
  const up: V3 = [0, 0, 1];
  // Round faces along the cutter: holes smaller than the cutter, rounds tighter than it.
  const small: { face: string; value: number }[] = [];
  const tight: { face: string; value: number }[] = [];
  const deep: { face: string; value: number }[] = [];
  for (const c of round) {
    if (!c.concave) continue;
    const upright = Math.abs(dot(c.axis, up)) > 0.999;
    // A full hole has normals all round; a round in a corner only a quarter or so.
    const full = holeIsFull(mesh, c);
    if (full && c.length > r.deepRatio * c.radius * 2 + 1e-6)
      deep.push({ face: c.face.name, value: c.length / (c.radius * 2) });
    if (!upright || c.radius >= toolR - 1e-6) continue;
    if (full) small.push({ face: c.face.name, value: c.radius * 2 });
    else tight.push({ face: c.face.name, value: c.radius });
  }
  group('small-hole', small, 'min', (d) => ({
    message: `Hole ${fmt(d)} mm across, under the ${fmt(r.tool)} mm cutter`,
    hint: 'Drill it, or pick a smaller cutter.',
  }));
  group('small-round', tight, 'min', (rad) => ({
    message: `Inside round ${fmt(rad)} mm, tighter than the cutter`,
    hint: `Make it at least ${fmt(toolR)} mm, half the cutter.`,
  }));
  group('deep-hole', deep, 'max', (ratio) => ({
    message: `Hole ${fmt(ratio)}× as deep as it is wide`,
    hint: `Over ${r.deepRatio}× is hard to drill straight. Make it shallower or wider.`,
  }));

  // Sharp inside corners up the cutter's axis: a round cutter can't reach them.
  const corners: { face: string; value: number; edge: string }[] = [];
  const faceAt = new Map(mesh.faces.map((f, k) => [f.name, k]));
  for (let k = 0; k < meshData.edgeNames.length; k++) {
    const name = meshData.edgeNames[k]!;
    const at = name.indexOf('|');
    if (at < 0) continue;
    const fa = faceAt.get(name.slice(0, at));
    const fb = faceAt.get(name.slice(at + 1));
    if (fa === undefined || fb === undefined) continue;
    const first = meshData.edgeRanges[k * 2]!;
    const count = meshData.edgeRanges[k * 2 + 1]!;
    const e = meshData.edges;
    const p0: V3 = [e[first * 6]!, e[first * 6 + 1]!, e[first * 6 + 2]!];
    const last = (first + count - 1) * 6;
    const p1: V3 = [e[last + 3]!, e[last + 4]!, e[last + 5]!];
    const d = sub(p1, p0);
    const l = len(d);
    if (l < 1e-6 || Math.abs(d[2]) / l < 0.999) continue;
    const m = scale([p0[0] + p1[0], p0[1] + p1[1], p0[2] + p1[2]], 0.5);
    const A = mesh.faces[fa]!;
    const B = mesh.faces[fb]!;
    const near = (f: Face) => {
      let best = f.tris[0]!;
      let bd = Infinity;
      for (const t of f.tris) {
        const [a, b, c] = mesh.tri(t);
        const cen = scale([a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]], 1 / 3);
        const dd = len(sub(cen, m));
        if (dd < bd) {
          bd = dd;
          best = t;
        }
      }
      const [a, b, c] = mesh.tri(best);
      return {
        n: mesh.plane(best).n,
        c: scale([a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]], 1 / 3),
      };
    };
    const a = near(A);
    const b = near(B);
    // Tangent faces meet smoothly; only a real crease is a corner.
    if (dot(a.n, b.n) > 0.999) continue;
    if (dot(a.n, sub(b.c, m)) <= 1e-6) continue;
    const owner = later(part, A.name, B.name);
    corners.push({ face: owner, value: l, edge: name });
  }
  group('sharp-corner', corners, 'max', (_, n) => ({
    message: n === 1 ? 'Sharp inside corner' : `${n} sharp inside corners`,
    hint: `A round cutter leaves at least ${fmt(toolR)} mm round there. Round the corner, or it won't come out square.`,
  }));
  return out;
}

/** Of two faces, the one made by the later feature, so a finding points at the newest change. */
function later(part: Part, a: string, b: string): string {
  const ia = part.features.findIndex((f) => f.id === featureOfName(part, a));
  const ib = part.features.findIndex((f) => f.id === featureOfName(part, b));
  return ib > ia ? b : a;
}

/** Whether a round face goes most of the way round its axis (a hole), not a corner round. */
function holeIsFull(mesh: Mesh, c: Round): boolean {
  const ref = Math.abs(c.axis[0]) < 0.9 ? ([1, 0, 0] as V3) : ([0, 1, 0] as V3);
  const u = cross(c.axis, ref);
  const lu = len(u);
  const U = scale(u, 1 / lu);
  const W = cross(c.axis, U);
  const bins = new Set<number>();
  for (const t of c.face.tris)
    for (let j = 0; j < 3; j++) {
      const n = mesh.n(mesh.I[t * 3 + j]!);
      const ang = Math.atan2(dot(n, W), dot(n, U));
      bins.add(Math.floor(((ang + Math.PI) / (2 * Math.PI)) * 12) % 12);
    }
  return bins.size >= 10;
}
