import type { GeometryClient, MeshData, ShapeId } from '@sparrowcad/protocol';
import { voxelize, type StressGrid } from './fea.js';
import { readStl, ThreeMfError, type IndexedMesh } from './threemf.js';

/**
 * Split for printing: when a part is bigger than the printer, find flat cuts
 * that make every piece fit, placed where the part is quiet.
 *
 * The part is filled with cubes (as in the strength check). Every layer
 * boundary along X, Y and Z is a place a cut could go, and each gets a cost:
 * high stress there (from the last strength check, when there is one), a
 * small joint to glue, or a step in the shape close by (corners and necks
 * are where stress gathers, and where a joint is hardest to line up). For
 * each way the part can sit on the bed, the fewest pieces per axis are found
 * and the cheapest cuts picked by dynamic programming. Units: mm.
 */

export interface Printer {
  id: string;
  name: string;
  /** Build volume, mm: width (X), depth (Y), height (Z). */
  bed: [number, number, number];
}

/** Common build volumes, named by size, not by brand. */
export const PRINTER_PRESETS: Printer[] = [
  { id: 'small', name: 'Small (180 mm)', bed: [180, 180, 180] },
  { id: 'medium', name: 'Medium (220 mm)', bed: [220, 220, 250] },
  { id: 'large', name: 'Large (256 mm)', bed: [256, 256, 256] },
  { id: 'xl', name: 'Extra large (350 mm)', bed: [350, 350, 350] },
];

export type Axis = 0 | 1 | 2;

export interface Cut {
  axis: Axis;
  /** Where the plane crosses the axis, mm. */
  at: number;
  /** Area of the joint the cut leaves, mm². 0 when it passes through air. */
  area: number;
  /**
   * Highest stress on the cut as a share of the part's highest, 0..1, from the
   * strength check; null without one.
   */
  stress: number | null;
}

export interface SplitPlan {
  cuts: Cut[];
  /** Pieces that hold some of the part. */
  pieces: number;
  /** Bed axis (0 X, 1 Y, 2 Z) each model axis lies along when printed. */
  onBed: [Axis, Axis, Axis];
  /** Lower is better. */
  score: number;
  /** Each piece's box, mm, in model coordinates; empty boxes left out. */
  boxes: { min: [number, number, number]; max: [number, number, number] }[];
  /** Pegs that line pieces up across the joints; empty when `pegs` was off or none fit. */
  pegs: Peg[];
  /** Joints with glue area but no room for a peg. */
  unpegged: number;
}

/**
 * A round peg standing on the low piece's joint face, `length` mm into a
 * matching socket in the high piece. The socket is `clearance` wider all
 * round and 0.5 mm deeper so the faces close.
 */
export interface Peg {
  axis: Axis;
  /** Middle of the peg's foot, on the cut plane, mm. */
  at: [number, number, number];
  diameter: number;
  length: number;
  /** Indexes into `boxes`: the piece the peg is on, and the one with the socket. */
  low: number;
  high: number;
}

export interface PegOptions {
  diameter: number;
  length: number;
  /** Gap all round the peg in its socket, mm. */
  clearance: number;
}

export const PEG_DEFAULTS: PegOptions = { diameter: 5, length: 6, clearance: 0.2 };

export interface SplitAdvice {
  /** The part's size, mm. */
  size: [number, number, number];
  /** How the whole part fits in one piece, or null when it doesn't. */
  whole: { onBed: [Axis, Axis, Axis] } | null;
  /** Best first; at most `count`, each a different pattern of cuts. */
  plans: SplitPlan[];
  /** Highest stress on any cut of the best plan, MPa, when there is a strength result. */
  usedStress: boolean;
}

export interface SplitInput {
  mesh: MeshData;
  bed: readonly [number, number, number];
  /** From the last strength check on this mesh, to keep cuts out of stressed places. */
  stress?: StressGrid | null;
  /** Room left at each side of the bed, mm. */
  clearance?: number;
  /** How many plans to return. */
  count?: number;
  /** About how many cubes to use. */
  cells?: number;
  /** Pegs to line the pieces up; null for plain flat joints. */
  pegs?: PegOptions | null;
}

export class SplitError extends Error {
  constructor(
    message: string,
    readonly hint: string,
  ) {
    super(message);
  }
}

const PERMS: [Axis, Axis, Axis][] = [
  [0, 1, 2],
  [1, 0, 2],
  [0, 2, 1],
  [2, 0, 1],
  [1, 2, 0],
  [2, 1, 0],
];

const W_STRESS = 3;
const W_JOINT = 1;
const W_STEP = 1;
const W_BALANCE = 2;
const PER_PIECE = 0.75;
const TURNED = 0.2;

/** Suggests ways to cut the part so each piece fits the bed. */
export function suggestSplits(input: SplitInput): SplitAdvice {
  const { mesh } = input;
  if (mesh.positions.length < 9)
    throw new SplitError('There is no solid to split.', 'Make a part first.');
  const clearance = input.clearance ?? 2;
  const bed = input.bed.map((b) => b - 2 * clearance) as [number, number, number];
  if (bed.some((b) => !(b > 0)))
    throw new SplitError('The printer has no room to print in.', 'Check its build size.');

  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const P = mesh.positions;
  for (let i = 0; i < P.length; i += 3)
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a]!, P[i + a]!);
      hi[a] = Math.max(hi[a]!, P[i + a]!);
    }
  const size = [0, 1, 2].map((a) => hi[a]! - lo[a]!) as [number, number, number];
  const eps = 1e-6;

  // Whole, standing as modelled if it can.
  for (const p of PERMS)
    if ([0, 1, 2].every((a) => size[a]! <= bed[p[a]!]! + eps))
      return { size, whole: { onBed: p }, plans: [], usedStress: !!input.stress };

  const grid = voxelize(mesh, input.cells ?? 30000);
  const { h, solid } = grid;
  const n = [grid.nx, grid.ny, grid.nz];
  const origin = [grid.x0, grid.y0, grid.z0];
  const cell = (c: number[]) => c[0]! + n[0]! * (c[1]! + n[1]! * c[2]!);

  // Per axis: solid cubes in each layer, and in each boundary's joint.
  const layer = [0, 1, 2].map((a) => new Float64Array(n[a]!));
  const joint = [0, 1, 2].map((a) => new Float64Array(n[a]! + 1));
  for (let k = 0; k < n[2]!; k++)
    for (let j = 0; j < n[1]!; j++)
      for (let i = 0; i < n[0]!; i++) {
        if (!solid[cell([i, j, k])]) continue;
        const c = [i, j, k];
        for (let a = 0; a < 3; a++) {
          layer[a]![c[a]!]!++;
          const next = [...c];
          next[a]!++;
          if (next[a]! < n[a]! && solid[cell(next)]) joint[a]![c[a]! + 1]!++;
        }
      }

  // Stress on each boundary, from the strength grid.
  const stressMax = input.stress ? Math.max(...input.stress.values, 0) : 0;
  const stressAt = (a: Axis, at: number): number | null => {
    const g = input.stress;
    if (!g || stressMax <= 0) return null;
    const m = (at - g.origin[a]) / g.h;
    const layers = [Math.floor(m - 0.5), Math.ceil(m - 0.5)].filter((l) => l >= 0 && l < g.n[a]);
    let best = 0;
    const [b, c] = [0, 1, 2].filter((x) => x !== a) as [Axis, Axis];
    for (const l of new Set(layers))
      for (let v = 0; v < g.n[c]; v++)
        for (let u = 0; u < g.n[b]; u++) {
          const q = [0, 0, 0];
          q[a] = l;
          q[b] = u;
          q[c] = v;
          best = Math.max(best, g.values[q[0]! + g.n[0] * (q[1]! + g.n[1] * q[2]!)]!);
        }
    return best / stressMax;
  };

  // Cost of a cut at each boundary k (1..n-1) along each axis.
  const cutCost = new Map<Cut, number>();
  const costs = [0, 1, 2].map((a) => {
    const L = layer[a]!;
    const J = joint[a]!;
    const top = Math.max(...L, 1);
    const topJoint = Math.max(...J, 1);
    const out: { at: number; cost: number; cut: Cut }[] = [];
    for (let k = 1; k < n[a]!; k++) {
      const at = origin[a]! + k * h;
      if (at <= lo[a]! + eps || at >= hi[a]! - eps) continue;
      const area = J[k]! * h * h;
      const stress = stressAt(a as Axis, at);
      let cost = 0;
      if (J[k]! > 0) {
        let step = 0;
        for (let r = 1; r <= 2; r++) {
          const below = L[Math.max(0, k - r)]!;
          const above = L[Math.min(n[a]! - 1, k - 1 + r)]!;
          step = Math.max(step, Math.abs(above - below) / top);
        }
        cost =
          W_STRESS * (stress ?? 0) + W_JOINT * (1 - J[k]! / topJoint) + W_STEP * Math.min(1, step);
      }
      const cut: Cut = { axis: a as Axis, at, area, stress };
      cutCost.set(cut, cost);
      out.push({ at, cost, cut });
    }
    return out;
  });

  const minPiece = Math.max(2 * h, 5);
  /** The cheapest `count - 1` cuts along axis a with every piece at most `room` long. */
  const best = (a: Axis, count: number, room: number) => {
    if (count === 1) return size[a]! <= room + eps ? { cuts: [] as Cut[], cost: 0 } : null;
    const c = costs[a]!;
    const m = c.length;
    const span = size[a]!;
    const seg = (from: number, to: number) => {
      const len = to - from;
      if (len > room + eps || len < minPiece - eps) return null;
      return W_BALANCE * (len / span - 1 / count) ** 2;
    };
    // cost[j][q]: best total with q cuts, the last at candidate j.
    const cost = Array.from({ length: m }, () => new Float64Array(count).fill(Infinity));
    const from = Array.from({ length: m }, () => new Int32Array(count).fill(-1));
    for (let j = 0; j < m; j++) {
      const s = seg(lo[a]!, c[j]!.at);
      if (s !== null) cost[j]![1] = s + c[j]!.cost;
    }
    for (let q = 2; q < count; q++)
      for (let j = 0; j < m; j++)
        for (let i = 0; i < j; i++) {
          if (cost[i]![q - 1] === Infinity) continue;
          const s = seg(c[i]!.at, c[j]!.at);
          if (s === null) continue;
          const v = cost[i]![q - 1]! + s + c[j]!.cost;
          if (v < cost[j]![q]!) {
            cost[j]![q] = v;
            from[j]![q] = i;
          }
        }
    let end = -1;
    let total = Infinity;
    for (let j = 0; j < m; j++) {
      const s = seg(c[j]!.at, hi[a]!);
      if (s === null || cost[j]![count - 1] === Infinity) continue;
      const v = cost[j]![count - 1]! + s;
      if (v < total) [end, total] = [j, v];
    }
    if (end < 0) return null;
    const cuts: Cut[] = [];
    for (let j = end, q = count - 1; j >= 0 && q >= 1; j = from[j]![q]!, q--)
      cuts.unshift(c[j]!.cut);
    return { cuts, cost: total };
  };

  const plans: SplitPlan[] = [];
  for (const p of PERMS) {
    const room = [0, 1, 2].map((a) => bed[p[a]!]!);
    const fewest = [0, 1, 2].map((a) => Math.max(1, Math.ceil(size[a]! / room[a]! - eps)));
    // The fewest pieces, and one more along each axis in case that finds quieter places.
    const tries = [fewest, ...[0, 1, 2].map((a) => fewest.map((v, b) => (a === b ? v + 1 : v)))];
    for (const counts of tries) {
      if (counts[0]! * counts[1]! * counts[2]! > 27) continue;
      const along = [0, 1, 2].map((a) => best(a as Axis, counts[a]!, room[a]!));
      if (along.some((x) => !x)) continue;
      const cuts = along.flatMap((x) => x!.cuts);
      const edges = [0, 1, 2].map((a) => [
        lo[a]!,
        ...cuts.filter((c) => c.axis === a).map((c) => c.at),
        hi[a]!,
      ]);
      const boxes: SplitPlan['boxes'] = [];
      for (let z = 0; z + 1 < edges[2]!.length; z++)
        for (let y = 0; y + 1 < edges[1]!.length; y++)
          for (let x = 0; x + 1 < edges[0]!.length; x++) {
            const min: [number, number, number] = [edges[0]![x]!, edges[1]![y]!, edges[2]![z]!];
            const max: [number, number, number] = [
              edges[0]![x + 1]!,
              edges[1]![y + 1]!,
              edges[2]![z + 1]!,
            ];
            if (holdsPart(min, max)) boxes.push({ min, max });
          }
      const turned = p[2] !== 2;
      plans.push({
        cuts,
        pieces: boxes.length,
        onBed: p,
        boxes,
        pegs: [],
        unpegged: 0,
        score:
          along.reduce((s, x) => s + x!.cost, 0) +
          PER_PIECE * (boxes.length - 1) +
          (turned ? TURNED : 0),
      });
    }
  }
  if (!plans.length)
    throw new SplitError(
      'No flat cuts make this part fit.',
      'Pick a bigger printer, or check its build size.',
    );

  /** Whether any cube with its centre in the box is solid. */
  function holdsPart(min: number[], max: number[]): boolean {
    const r = [0, 1, 2].map((a) => [
      Math.max(0, Math.ceil((min[a]! - origin[a]!) / h - 0.5)),
      Math.min(n[a]! - 1, Math.floor((max[a]! - origin[a]!) / h - 0.5)),
    ]);
    for (let k = r[2]![0]!; k <= r[2]![1]!; k++)
      for (let j = r[1]![0]!; j <= r[1]![1]!; j++)
        for (let i = r[0]![0]!; i <= r[0]![1]!; i++) if (solid[cell([i, j, k])]) return true;
    return false;
  }

  // Best of each pattern (how many cuts along each axis), best first.
  plans.sort((x, y) => x.score - y.score);
  const seen = new Set<string>();
  const out: SplitPlan[] = [];
  const worst = (p: SplitPlan) => Math.max(0, ...p.cuts.map((c) => cutCost.get(c) ?? 0));
  for (const plan of plans) {
    const key = [0, 1, 2].map((a) => plan.cuts.filter((c) => c.axis === a).length).join('x');
    if (seen.has(key)) continue;
    // More pieces are only worth offering when they keep every cut somewhere better.
    const first = out[0];
    if (first && plan.pieces > first.pieces && worst(plan) > worst(first) - 0.1) continue;
    seen.add(key);
    out.push(plan);
    if (out.length >= (input.count ?? 3)) break;
  }
  if (input.pegs) for (const plan of out) placePegs(plan, input.pegs);
  return { size, whole: null, plans: out, usedStress: stressMax > 0 };

  /**
   * Up to two pegs per joint between neighbouring pieces, as far apart as
   * they go (two stop the pieces turning), each with solid all round it for
   * its whole length on both sides. A smaller peg is tried when the first
   * size doesn't fit.
   */
  function placePegs(plan: SplitPlan, opts: PegOptions) {
    for (const [lowIdx, low] of plan.boxes.entries())
      for (const [highIdx, high] of plan.boxes.entries()) {
        const a = ([0, 1, 2] as Axis[]).find(
          (x) =>
            Math.abs(low.max[x] - high.min[x]) < 1e-9 &&
            [0, 1, 2].every(
              (y) =>
                y === x ||
                (Math.abs(low.min[y]! - high.min[y]!) < 1e-9 &&
                  Math.abs(low.max[y]! - high.max[y]!) < 1e-9),
            ),
        );
        if (a === undefined) continue;
        const at = low.max[a];
        const k = Math.round((at - origin[a]!) / h);
        if (!joint[a]![k]) continue;
        let placed: Peg[] = [];
        for (const scale of [1, 0.6]) {
          const d = opts.diameter * scale;
          const len = opts.length * scale;
          placed = pegSpots(a, k, low, d / 2 + opts.clearance + 1.2, len + 0.5 + h).map((c) => ({
            axis: a,
            at: c,
            diameter: d,
            length: len,
            low: lowIdx,
            high: highIdx,
          }));
          if (placed.length) break;
        }
        if (placed.length) plan.pegs.push(...placed);
        else plan.unpegged++;
      }
  }

  /** Peg centres on boundary k of axis a, inside the box's other two sides. */
  function pegSpots(
    a: Axis,
    k: number,
    box: SplitPlan['boxes'][number],
    reach: number,
    depth: number,
  ): [number, number, number][] {
    const [b, c] = [0, 1, 2].filter((x) => x !== a) as [Axis, Axis];
    const deep = Math.ceil(depth / h);
    if (k - deep < 0 || k + deep > n[a]!) return [];
    const range = (x: Axis) => [
      Math.max(0, Math.ceil((box.min[x] - origin[x]!) / h - 0.5)),
      Math.min(n[x]! - 1, Math.floor((box.max[x] - origin[x]!) / h - 0.5)),
    ];
    const [u0, u1] = range(b) as [number, number];
    const [v0, v1] = range(c) as [number, number];
    const W = u1 - u0 + 1;
    const H = v1 - v0 + 1;
    if (W <= 0 || H <= 0) return [];
    // Solid all the way through the peg's depth on both sides.
    const ok = new Uint8Array(W * H);
    for (let v = 0; v < H; v++)
      for (let u = 0; u < W; u++) {
        let all = true;
        for (let l = k - deep; l < k + deep && all; l++) {
          const q = [0, 0, 0];
          q[a] = l;
          q[b] = u0 + u;
          q[c] = v0 + v;
          all = !!solid[cell(q)];
        }
        ok[u + W * v] = all ? 1 : 0;
      }
    // Keep places at least `reach` from any edge (city-block distance, a little cautious).
    const dist = new Float64Array(W * H);
    for (let i = 0; i < W * H; i++) dist[i] = ok[i] ? Infinity : 0;
    const at = (u: number, v: number) =>
      u < 0 || v < 0 || u >= W || v >= H ? 0 : dist[u + W * v]!;
    for (let v = 0; v < H; v++)
      for (let u = 0; u < W; u++)
        if (dist[u + W * v])
          dist[u + W * v] = Math.min(dist[u + W * v]!, at(u - 1, v) + 1, at(u, v - 1) + 1);
    for (let v = H - 1; v >= 0; v--)
      for (let u = W - 1; u >= 0; u--)
        if (dist[u + W * v])
          dist[u + W * v] = Math.min(dist[u + W * v]!, at(u + 1, v) + 1, at(u, v + 1) + 1);
    const need = reach / h + 0.5;
    const spots: [number, number][] = [];
    for (let v = 0; v < H; v++)
      for (let u = 0; u < W; u++) if (dist[u + W * v]! >= need) spots.push([u, v]);
    if (!spots.length) return [];
    const world = ([u, v]: [number, number]): [number, number, number] => {
      const p: [number, number, number] = [0, 0, 0];
      p[a] = origin[a]! + k * h;
      p[b] = origin[b]! + (u0 + u + 0.5) * h;
      p[c] = origin[c]! + (v0 + v + 0.5) * h;
      return p;
    };
    // The two spots furthest apart, if far enough apart for two pegs.
    const sq = (p: [number, number], q: [number, number]) =>
      (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
    const mid = spots.reduce(
      (m, p) => [m[0] + p[0] / spots.length, m[1] + p[1] / spots.length],
      [0, 0],
    );
    const first = spots.reduce((f, p) =>
      sq(p, mid as [number, number]) > sq(f, mid as [number, number]) ? p : f,
    );
    const second = spots.reduce((f, p) => (sq(p, first) > sq(f, first) ? p : f));
    if (Math.sqrt(sq(first, second)) * h >= 2 * reach + 2) return [world(first), world(second)];
    // One peg, in the middle of the room there is.
    const centre = spots.reduce((f, p) =>
      dist[p[0] + W * p[1]]! > dist[f[0] + W * f[1]]! ? p : f,
    );
    return [world(centre)];
  }
}

/** Plain words for a plan's cuts, like "1 cut across X". */
export function cutWords(plan: SplitPlan): string {
  const parts = [0, 1, 2]
    .map((a) => {
      const k = plan.cuts.filter((c) => c.axis === a).length;
      return k ? `${k} ${k === 1 ? 'cut' : 'cuts'} across ${'XYZ'[a]}` : '';
    })
    .filter(Boolean);
  return parts.join(', ');
}

/** How stressed the cuts are, in a word, when there is a strength result. */
export function cutStressWords(plan: SplitPlan): string | null {
  const s = plan.cuts.map((c) => c.stress);
  if (!s.length || s.some((v) => v === null)) return null;
  const worst = Math.max(...(s as number[]));
  if (worst < 0.25) return 'Cuts miss the stressed areas';
  if (worst < 0.6) return 'A cut sees some stress';
  return 'A cut goes through high stress';
}

/** The smallest joint a plan leaves to glue, mm²; null if every cut is through air. */
export function smallestJoint(plan: SplitPlan): number | null {
  const a = plan.cuts.map((c) => c.area).filter((v) => v > 0);
  return a.length ? Math.min(...a) : null;
}

export interface Piece {
  name: string;
  mesh: IndexedMesh;
  /** 3MF build transform: model axes turned onto the bed, then moved to sit at `x` along it. */
  transform: number[];
}

/**
 * Cuts the shape into the plan's pieces with the geometry service: each piece
 * is the shape minus boxes over everything outside it. Pieces come back as
 * meshes with a build transform that turns them as the plan says and lines
 * them up on the bed, so a slicer opens them ready to print.
 */
export async function cutPieces(
  geometry: GeometryClient,
  shape: ShapeId,
  plan: SplitPlan,
  name: string,
  /** Gap all round each peg in its socket, mm. */
  clearance = PEG_DEFAULTS.clearance,
): Promise<Piece[]> {
  const all = plan.boxes.reduce<{ min: number[]; max: number[] }>(
    (b, x) => ({
      min: b.min.map((v, a) => Math.min(v, x.min[a]!)),
      max: b.max.map((v, a) => Math.max(v, x.max[a]!)),
    }),
    { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] },
  );
  const pad = 10;
  const big = { min: all.min.map((v) => v - pad), max: all.max.map((v) => v + pad) };
  const box = async (min: number[], max: number[]) =>
    (
      await geometry.request({
        op: 'extrude',
        profile: {
          kind: 'polygon',
          plane: 'XY',
          offset: min[2]!,
          points: [
            [min[0]!, min[1]!],
            [max[0]!, min[1]!],
            [max[0]!, max[1]!],
            [min[0]!, max[1]!],
          ],
        },
        depth: max[2]! - min[2]!,
        direction: 'one',
      })
    ).shape;

  /** A round rod from the plane through `p`, square to `axis`, `len` mm toward +axis. */
  const rod = async (axis: Axis, p: readonly number[], r: number, len: number) => {
    // YZ: u Y, v Z, normal +X. XZ: u X, v Z, normal −Y. XY: u X, v Y, normal +Z.
    const [plane, u, v, offset, direction] =
      axis === 0
        ? (['YZ', p[1]!, p[2]!, p[0]!, 'one'] as const)
        : axis === 1
          ? (['XZ', p[0]!, p[2]!, -p[1]!, 'reverse'] as const)
          : (['XY', p[0]!, p[1]!, p[2]!, 'one'] as const);
    return (
      await geometry.request({
        op: 'extrude',
        profile: {
          kind: 'region',
          plane,
          offset,
          outer: { kind: 'circle', center: [u, v], radius: r },
          holes: [],
        },
        depth: len,
        direction,
      })
    ).shape;
  };

  const R = rotation(plan.onBed);
  const pieces: Piece[] = [];
  let x = 0;
  for (const [i, b] of plan.boxes.entries()) {
    const tools: ShapeId[] = [];
    const made: ShapeId[] = [];
    try {
      for (let a = 0; a < 3; a++) {
        if (b.min[a]! > all.min[a]! + 1e-9) {
          const max = [...big.max];
          max[a] = b.min[a]!;
          tools.push(await box(big.min, max));
        }
        if (b.max[a]! < all.max[a]! - 1e-9) {
          const min = [...big.min];
          min[a] = b.max[a]!;
          tools.push(await box(min, big.max));
        }
      }
      let piece = shape;
      if (tools.length) {
        piece = (await geometry.request({ op: 'cut', shape, tools })).shape;
        made.push(piece);
      }
      const pegs = plan.pegs.filter((p) => p.low === i);
      if (pegs.length) {
        const rods = await Promise.all(
          pegs.map((p) => rod(p.axis, p.at, p.diameter / 2, p.length)),
        );
        made.push(...rods);
        piece = (await geometry.request({ op: 'fuse', shapes: [piece, ...rods] })).shape;
        made.push(piece);
      }
      const sockets = plan.pegs.filter((p) => p.high === i);
      if (sockets.length) {
        const rods = await Promise.all(
          sockets.map((p) => rod(p.axis, p.at, p.diameter / 2 + clearance, p.length + 0.5)),
        );
        made.push(...rods);
        piece = (await geometry.request({ op: 'cut', shape: piece, tools: rods })).shape;
        made.push(piece);
      }
      const stl = await geometry.request({ op: 'export', shape: piece, format: 'stl' });
      let mesh: IndexedMesh;
      try {
        mesh = readStl(stl.data);
      } catch (e) {
        if (e instanceof ThreeMfError) continue; // Nothing of the part in this box.
        throw e;
      }
      // Turn, then sit it on the bed at x, next to the last piece.
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (let v = 0; v < mesh.vertices.length; v += 3) {
        const p = [0, 1, 2].map((r) =>
          [0, 1, 2].reduce((s, c) => s + R[r]![c]! * mesh.vertices[v + c]!, 0),
        );
        for (let a = 0; a < 3; a++) {
          lo[a] = Math.min(lo[a]!, p[a]!);
          hi[a] = Math.max(hi[a]!, p[a]!);
        }
      }
      const t = [x - lo[0]!, 0 - lo[1]!, 0 - lo[2]!].map((v) => v + 0); // no -0 in the file
      x += hi[0]! - lo[0]! + 10;
      // 3MF multiplies row vectors: x' = x m00 + y m10 + z m20 + m30.
      const transform = [
        R[0]![0]!,
        R[1]![0]!,
        R[2]![0]!,
        R[0]![1]!,
        R[1]![1]!,
        R[2]![1]!,
        R[0]![2]!,
        R[1]![2]!,
        R[2]![2]!,
        t[0]!,
        t[1]!,
        t[2]!,
      ];
      pieces.push({ name: `${name} piece ${i + 1}`, mesh, transform });
    } finally {
      await geometry.request({ op: 'release', shapes: [...tools, ...made] });
    }
  }
  if (!pieces.length) throw new SplitError('The cuts left nothing to print.', 'Try another plan.');
  return pieces.map((p, i) => ({ ...p, name: `${name} piece ${i + 1}` }));
}

/** A proper rotation taking model axis a onto bed axis onBed[a]; rows are bed axes. */
export function rotation(onBed: readonly [Axis, Axis, Axis]): number[][] {
  const R = [0, 1, 2].map(() => [0, 0, 0]);
  for (let a = 0; a < 3; a++) R[onBed[a]!]![a] = 1;
  const det =
    R[0]![0]! * (R[1]![1]! * R[2]![2]! - R[1]![2]! * R[2]![1]!) -
    R[0]![1]! * (R[1]![0]! * R[2]![2]! - R[1]![2]! * R[2]![0]!) +
    R[0]![2]! * (R[1]![0]! * R[2]![1]! - R[1]![1]! * R[2]![0]!);
  // A swap of two axes is a mirror; flip the one that ends up along bed Y to undo it.
  if (det < 0) for (let c = 0; c < 3; c++) R[1]![c] = -R[1]![c]!;
  return R;
}

/** Whether a part of this size fits the bed in one piece, turned any square way. */
export function fitsWhole(size: readonly number[], bed: readonly number[], clearance = 2): boolean {
  const s = [...size].sort((a, b) => a - b);
  const b = bed.map((v) => v - 2 * clearance).sort((x, y) => x - y);
  return s.every((v, i) => v <= b[i]! + 1e-6);
}
