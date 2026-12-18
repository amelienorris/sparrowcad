import type { MeshData } from '@sparrowcad/protocol';

/**
 * Simple strength check: linear static stress on a voxel model of the part.
 *
 * The body's mesh is filled with cubes, each an 8-node brick element; the
 * picked faces are held still or carry a force; conjugate gradients solve
 * K u = f. Good for "will this bend or snap?" on a bracket, not for
 * certification: thin walls under two cubes thick are not seen.
 * Units: mm, N, MPa.
 */

export interface Material {
  id: string;
  name: string;
  /** Young's modulus, MPa. */
  E: number;
  nu: number;
  /** Stress where it starts to give, MPa. */
  yield: number;
}

export const MATERIALS: Material[] = [
  { id: 'pla', name: 'PLA (printed)', E: 3500, nu: 0.36, yield: 50 },
  { id: 'petg', name: 'PETG (printed)', E: 2100, nu: 0.38, yield: 45 },
  { id: 'abs', name: 'ABS (printed)', E: 2100, nu: 0.35, yield: 35 },
  { id: 'aluminium', name: 'Aluminium 6061', E: 69000, nu: 0.33, yield: 275 },
  { id: 'steel', name: 'Mild steel', E: 200000, nu: 0.3, yield: 250 },
];

export interface FeaInput {
  mesh: MeshData;
  /** Faces held still, by generated name. */
  fixed: readonly string[];
  /** Faces the force is spread over, by generated name. */
  loaded: readonly string[];
  /** Total force, N, as xyz. */
  force: readonly [number, number, number];
  material: Material;
  /** About how many cubes to use; more is finer and slower. */
  cells?: number;
}

export interface FeaResult {
  /** Highest von Mises stress, MPa. */
  maxStress: number;
  /** Largest movement, mm. */
  maxDisplacement: number;
  /** yield / maxStress. */
  safety: number;
  /** Cube size, mm. */
  cell: number;
  cells: number;
  iterations: number;
  /** Stress at each mesh vertex, MPa, for colouring the model. */
  vertexStress: Float32Array;
  /** Stress in each cube, MPa (0 outside the part), for finding quiet places to cut. */
  cellStress: StressGrid;
}

/** A value per cube of an axis-aligned grid; cube (i, j, k) is at `i + n[0] * (j + n[1] * k)`. */
export interface StressGrid {
  n: [number, number, number];
  /** Cube size, mm. */
  h: number;
  /** Low corner of cube (0, 0, 0), mm. */
  origin: [number, number, number];
  values: Float32Array;
}

export class FeaError extends Error {
  constructor(
    message: string,
    readonly hint: string,
  ) {
    super(message);
  }
}

/** Solves one load case. Throws FeaError with what to change. */
export function solveStatic(input: FeaInput): FeaResult {
  const { mesh, material } = input;
  if (!input.fixed.length)
    throw new FeaError('Nothing holds the part still.', 'Pick at least one fixed face.');
  if (!input.loaded.length) throw new FeaError('Nothing is pushing on it.', 'Pick a face to load.');
  const grid = voxelize(mesh, input.cells ?? 12000);
  const { nx, ny, nz, h, solid } = grid;
  const NX = nx + 1;
  const NY = ny + 1;
  const node = (i: number, j: number, k: number) => i + NX * (j + NY * k);

  // Number the nodes that touch solid cells.
  const nodeCount = NX * NY * (nz + 1);
  const dofOf = new Int32Array(nodeCount).fill(-1);
  /** Solid cubes touching each node: a stand-in for its share of a loaded face. */
  const cellsAt = new Uint8Array(nodeCount);
  let nDof = 0;
  const elements: number[][] = [];
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        if (!solid[i + nx * (j + ny * k)]) continue;
        const ns = CORNERS.map(([a, b, c]) => node(i + a, j + b, k + c));
        for (const n of ns) {
          if (dofOf[n]! < 0) dofOf[n] = nDof++;
          cellsAt[n]!++;
        }
        elements.push(ns);
      }
  if (elements.length < 8)
    throw new FeaError('The part is too small or thin to check.', 'Try a thicker part.');
  const N = nDof * 3;
  const pos = (n: number) => {
    const i = n % NX;
    const j = Math.floor(n / NX) % NY;
    const k = Math.floor(n / (NX * NY));
    return [grid.x0 + i * h, grid.y0 + j * h, grid.z0 + k * h] as const;
  };

  // Nodes on each picked face: solid nodes near its triangles.
  const near = (names: readonly string[], label: string) => {
    const out = new Set<number>();
    for (const name of names) {
      const at = mesh.faceNames.indexOf(name);
      if (at < 0) throw new FeaError(`The ${label} face ${name} is gone.`, 'Pick it again.');
      const first = mesh.faceRanges[at * 2]!;
      const count = mesh.faceRanges[at * 2 + 1]!;
      for (let t = first; t < first + count; t += 3) {
        const tri = [0, 1, 2].map((q) => {
          const v = mesh.indices[t + q]! * 3;
          return [mesh.positions[v]!, mesh.positions[v + 1]!, mesh.positions[v + 2]!] as const;
        });
        const lo = [0, 1, 2].map((a) => Math.min(...tri.map((p) => p[a]!)) - h);
        const hi = [0, 1, 2].map((a) => Math.max(...tri.map((p) => p[a]!)) + h);
        const o = [grid.x0, grid.y0, grid.z0];
        const r = [0, 1, 2].map((a) => [
          Math.max(0, Math.floor((lo[a]! - o[a]!) / h)),
          Math.min([nx, ny, nz][a]!, Math.ceil((hi[a]! - o[a]!) / h)),
        ]);
        for (let k = r[2]![0]!; k <= r[2]![1]!; k++)
          for (let j = r[1]![0]!; j <= r[1]![1]!; j++)
            for (let i = r[0]![0]!; i <= r[0]![1]!; i++) {
              const n = node(i, j, k);
              if (dofOf[n]! < 0 || out.has(n)) continue;
              const p = pos(n);
              if (pointTriangleDistance(p, tri[0]!, tri[1]!, tri[2]!) <= 0.75 * h) out.add(n);
            }
      }
    }
    if (!out.size)
      throw new FeaError(
        `The ${label} faces are too thin to check at this detail.`,
        'Pick bigger faces, or a thicker part.',
      );
    return out;
  };
  const fixed = near(input.fixed, 'fixed');
  const loaded = near(input.loaded, 'loaded');
  for (const n of fixed) loaded.delete(n);
  if (!loaded.size) throw new FeaError('The loaded faces are all held still.', 'Pick other faces.');

  // Assemble K as CSR, with fixed DOFs replaced by identity rows.
  const Ke = brick(material.E, material.nu).map((v) => v * h);
  const isFixed = new Uint8Array(N);
  for (const n of fixed) for (let d = 0; d < 3; d++) isFixed[dofOf[n]! * 3 + d] = 1;
  const rows: Map<number, number>[] = Array.from({ length: N }, () => new Map());
  for (const ns of elements) {
    const dofs: number[] = [];
    for (const n of ns) for (let d = 0; d < 3; d++) dofs.push(dofOf[n]! * 3 + d);
    for (let a = 0; a < 24; a++) {
      const ra = dofs[a]!;
      if (isFixed[ra]) continue;
      const row = rows[ra]!;
      for (let b = 0; b < 24; b++) {
        const cb = dofs[b]!;
        if (isFixed[cb]) continue;
        row.set(cb, (row.get(cb) ?? 0) + Ke[a * 24 + b]!);
      }
    }
  }
  for (let r = 0; r < N; r++) if (isFixed[r]) rows[r]!.set(r, 1);
  const ptr = new Int32Array(N + 1);
  for (let r = 0; r < N; r++) ptr[r + 1] = ptr[r]! + rows[r]!.size;
  const col = new Int32Array(ptr[N]!);
  const val = new Float64Array(ptr[N]!);
  const diag = new Float64Array(N);
  for (let r = 0; r < N; r++) {
    let at = ptr[r]!;
    for (const [c, v] of rows[r]!) {
      col[at] = c;
      val[at++] = v;
      if (c === r) diag[r] = v;
    }
  }
  rows.length = 0;

  // Spread the force by each node's share of the face: corners get less than middles.
  const f = new Float64Array(N);
  let shares = 0;
  for (const n of loaded) shares += cellsAt[n]!;
  for (const n of loaded)
    for (let d = 0; d < 3; d++) f[dofOf[n]! * 3 + d] = (input.force[d]! * cellsAt[n]!) / shares;

  const { x: u, iterations } = pcg(ptr, col, val, diag, f, 4000, 1e-7);

  // Von Mises at each element's centre, then at mesh vertices.
  const D = elasticity(material.E, material.nu);
  const Bc = strainAtCentre(h);
  const stress = new Float32Array(nx * ny * nz);
  let maxStress = 0;
  let e = 0;
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const cell = i + nx * (j + ny * k);
        if (!solid[cell]) continue;
        const ns = elements[e++]!;
        const ue = ns.flatMap((n) => [0, 1, 2].map((d) => u[dofOf[n]! * 3 + d]!));
        const eps = Bc.map((row) => row.reduce((s, b, q) => s + b * ue[q]!, 0));
        const sig = D.map((row) => row.reduce((s, dv, q) => s + dv * eps[q]!, 0));
        const [sx, sy, sz, txy, tyz, tzx] = sig as [number, number, number, number, number, number];
        const vm = Math.sqrt(
          0.5 * ((sx - sy) ** 2 + (sy - sz) ** 2 + (sz - sx) ** 2) +
            3 * (txy ** 2 + tyz ** 2 + tzx ** 2),
        );
        stress[cell] = vm;
        maxStress = Math.max(maxStress, vm);
      }
  let maxDisplacement = 0;
  for (let n = 0; n < nDof; n++)
    maxDisplacement = Math.max(
      maxDisplacement,
      Math.hypot(u[n * 3]!, u[n * 3 + 1]!, u[n * 3 + 2]!),
    );

  const nv = mesh.positions.length / 3;
  const vertexStress = new Float32Array(nv);
  for (let v = 0; v < nv; v++) {
    const p = [mesh.positions[v * 3]!, mesh.positions[v * 3 + 1]!, mesh.positions[v * 3 + 2]!];
    const c = [
      Math.floor((p[0]! - grid.x0) / h),
      Math.floor((p[1]! - grid.y0) / h),
      Math.floor((p[2]! - grid.z0) / h),
    ];
    // The vertex's own cube, or the most stressed solid neighbour.
    let best = 0;
    for (let dk = -1; dk <= 1; dk++)
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const i = c[0]! + di;
          const j = c[1]! + dj;
          const k = c[2]! + dk;
          if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue;
          const cell = i + nx * (j + ny * k);
          if (solid[cell]) best = Math.max(best, stress[cell]!);
        }
    vertexStress[v] = best;
  }

  return {
    maxStress,
    maxDisplacement,
    safety: maxStress > 0 ? material.yield / maxStress : Infinity,
    cell: h,
    cells: elements.length,
    iterations,
    vertexStress,
    cellStress: { n: [nx, ny, nz], h, origin: [grid.x0, grid.y0, grid.z0], values: stress },
  };
}

/** Plain words for a safety factor. */
export function safetyWords(safety: number): string {
  if (safety < 1) return 'Likely to give way under this load.';
  if (safety < 1.5) return 'Holds, with very little to spare.';
  if (safety < 3) return 'Holds, with some margin.';
  return `About ${Math.floor(safety)}× stronger than this load needs.`;
}

// ---------- voxels ----------

interface Grid {
  nx: number;
  ny: number;
  nz: number;
  h: number;
  x0: number;
  y0: number;
  z0: number;
  solid: Uint8Array;
}

/** Fills the closed mesh with cubes by casting rays up each column. */
export function voxelize(mesh: MeshData, target: number): Grid {
  const P = mesh.positions;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3)
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a]!, P[i + a]!);
      hi[a] = Math.max(hi[a]!, P[i + a]!);
    }
  const size = [0, 1, 2].map((a) => Math.max(hi[a]! - lo[a]!, 1e-6));
  const volume = Math.abs(meshVolume(mesh)) || size[0]! * size[1]! * size[2]!;
  let h = Math.cbrt(volume / target);
  h = Math.max(h, Math.max(...size) / 160);
  // Fit the thinnest side exactly, so a plain bar isn't fattened by half a cube.
  const thin = Math.min(...size);
  h = thin / Math.max(1, Math.round(thin / h));
  const [nx, ny, nz] = size.map((s) => Math.max(1, Math.ceil(s / h - 1e-9))) as [
    number,
    number,
    number,
  ];
  const [x0, y0, z0] = [0, 1, 2].map((a) => lo[a]! + (size[a]! - [nx, ny, nz][a]! * h) / 2) as [
    number,
    number,
    number,
  ];
  const solid = new Uint8Array(nx * ny * nz);
  // Triangles by column for the ray cast.
  const tris: number[][] = Array.from({ length: nx * ny }, () => []);
  const I = mesh.indices;
  for (let t = 0; t < I.length; t += 3) {
    const xs = [0, 1, 2].map((q) => P[I[t + q]! * 3]!);
    const ys = [0, 1, 2].map((q) => P[I[t + q]! * 3 + 1]!);
    const i0 = Math.max(0, Math.floor((Math.min(...xs) - x0) / h - 0.5));
    const i1 = Math.min(nx - 1, Math.ceil((Math.max(...xs) - x0) / h - 0.5));
    const j0 = Math.max(0, Math.floor((Math.min(...ys) - y0) / h - 0.5));
    const j1 = Math.min(ny - 1, Math.ceil((Math.max(...ys) - y0) / h - 0.5));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) tris[i + nx * j]!.push(t);
  }
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      // Nudge off the grid so rays don't run along edges.
      const x = x0 + (i + 0.5) * h + 1.3e-7 * h;
      const y = y0 + (j + 0.5) * h + 0.7e-7 * h;
      const hits: number[] = [];
      for (const t of tris[i + nx * j]!) {
        const z = rayZ(P, I, t, x, y);
        if (z !== null) hits.push(z);
      }
      hits.sort((a, b) => a - b);
      for (let q = 0; q + 1 < hits.length; q += 2) {
        const k0 = Math.max(0, Math.ceil((hits[q]! - z0) / h - 0.5));
        const k1 = Math.min(nz - 1, Math.floor((hits[q + 1]! - z0) / h - 0.5));
        for (let k = k0; k <= k1; k++) solid[i + nx * (j + ny * k)] = 1;
      }
    }
  return { nx, ny, nz, h, x0, y0, z0, solid };
}

/** Where a vertical line at (x, y) crosses triangle t, or null. */
function rayZ(P: Float32Array, I: Uint32Array, t: number, x: number, y: number): number | null {
  const a = I[t]! * 3;
  const b = I[t + 1]! * 3;
  const c = I[t + 2]! * 3;
  const ax = P[a]!;
  const ay = P[a + 1]!;
  const bx = P[b]!;
  const by = P[b + 1]!;
  const cx = P[c]!;
  const cy = P[c + 1]!;
  const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (Math.abs(d) < 1e-14) return null;
  const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d;
  const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
  const l3 = 1 - l1 - l2;
  if (l1 < 0 || l2 < 0 || l3 < 0) return null;
  return l1 * P[a + 2]! + l2 * P[b + 2]! + l3 * P[c + 2]!;
}

function meshVolume(mesh: MeshData): number {
  const P = mesh.positions;
  const I = mesh.indices;
  let v = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t]! * 3;
    const b = I[t + 1]! * 3;
    const c = I[t + 2]! * 3;
    v +=
      (P[a]! * (P[b + 1]! * P[c + 2]! - P[b + 2]! * P[c + 1]!) -
        P[a + 1]! * (P[b]! * P[c + 2]! - P[b + 2]! * P[c]!) +
        P[a + 2]! * (P[b]! * P[c + 1]! - P[b + 1]! * P[c]!)) /
      6;
  }
  return v;
}

type P3 = readonly [number, number, number];

function pointTriangleDistance(p: P3, a: P3, b: P3, c: P3): number {
  // Closest point on a triangle (Ericson, Real-Time Collision Detection 5.1.5).
  const sub = (u: P3, v: P3): P3 => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
  const dot = (u: P3, v: P3) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const at = (s: number, t: number): P3 => [
    a[0] + s * ab[0] + t * ac[0],
    a[1] + s * ab[1] + t * ac[1],
    a[2] + s * ab[2] + t * ac[2],
  ];
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  const dist = (q: P3) => Math.hypot(...sub(p, q));
  if (d1 <= 0 && d2 <= 0) return dist(a);
  const bp = sub(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return dist(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return dist(at(d1 / (d1 - d3), 0));
  const cp = sub(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return dist(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return dist(at(0, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return dist([b[0] + w * (c[0] - b[0]), b[1] + w * (c[1] - b[1]), b[2] + w * (c[2] - b[2])]);
  }
  const den = 1 / (va + vb + vc);
  return dist(at(vb * den, vc * den));
}

// ---------- the brick element ----------

/** Corner offsets in the order the element uses. */
const CORNERS: [number, number, number][] = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1],
];

function elasticity(E: number, nu: number): number[][] {
  const l = (E * nu) / ((1 + nu) * (1 - 2 * nu));
  const m = E / (2 * (1 + nu));
  return [
    [l + 2 * m, l, l, 0, 0, 0],
    [l, l + 2 * m, l, 0, 0, 0],
    [l, l, l + 2 * m, 0, 0, 0],
    [0, 0, 0, m, 0, 0],
    [0, 0, 0, 0, m, 0],
    [0, 0, 0, 0, 0, m],
  ];
}

/** Strain-displacement matrix of a unit-free cube of side s at local (x, y, z) in 0..1. */
function strainMatrix(x: number, y: number, z: number, s: number): number[][] {
  const B = Array.from({ length: 6 }, () => new Array<number>(24).fill(0));
  CORNERS.forEach(([a, b, c], n) => {
    const fx = a ? x : 1 - x;
    const fy = b ? y : 1 - y;
    const fz = c ? z : 1 - z;
    const dx = ((a ? 1 : -1) * fy * fz) / s;
    const dy = ((b ? 1 : -1) * fx * fz) / s;
    const dz = ((c ? 1 : -1) * fx * fy) / s;
    const q = n * 3;
    B[0]![q] = dx;
    B[1]![q + 1] = dy;
    B[2]![q + 2] = dz;
    B[3]![q] = dy;
    B[3]![q + 1] = dx;
    B[4]![q + 1] = dz;
    B[4]![q + 2] = dy;
    B[5]![q] = dz;
    B[5]![q + 2] = dx;
  });
  return B;
}

const strainAtCentre = (h: number) => strainMatrix(0.5, 0.5, 0.5, h);

/** Stiffness of a unit cube, 24×24 row-major; scale by the side length. */
function brick(E: number, nu: number): Float64Array {
  const D = elasticity(E, nu);
  const K = new Float64Array(576);
  const g = [0.5 - 0.5 / Math.sqrt(3), 0.5 + 0.5 / Math.sqrt(3)];
  for (const x of g)
    for (const y of g)
      for (const z of g) {
        const B = strainMatrix(x, y, z, 1);
        const DB = D.map((row) =>
          Array.from({ length: 24 }, (_, j) => row.reduce((s, d, q) => s + d * B[q]![j]!, 0)),
        );
        for (let i = 0; i < 24; i++)
          for (let j = 0; j < 24; j++) {
            let s = 0;
            for (let q = 0; q < 6; q++) s += B[q]![i]! * DB[q]![j]!;
            K[i * 24 + j] = K[i * 24 + j]! + s / 8;
          }
      }
  return K;
}

/** Jacobi-preconditioned conjugate gradients on a CSR matrix. */
function pcg(
  ptr: Int32Array,
  col: Int32Array,
  val: Float64Array,
  diag: Float64Array,
  b: Float64Array,
  maxIter: number,
  tol: number,
): { x: Float64Array; iterations: number } {
  const n = b.length;
  const x = new Float64Array(n);
  const r = Float64Array.from(b);
  const z = new Float64Array(n);
  const p = new Float64Array(n);
  const q = new Float64Array(n);
  const inv = diag.map((d) => (d > 0 ? 1 / d : 1));
  for (let i = 0; i < n; i++) p[i] = z[i] = r[i]! * inv[i]!;
  let rz = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    rz += r[i]! * z[i]!;
    bb += b[i]! * b[i]!;
  }
  if (bb === 0) return { x, iterations: 0 };
  for (let it = 1; it <= maxIter; it++) {
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = ptr[i]!; k < ptr[i + 1]!; k++) s += val[k]! * p[col[k]!]!;
      q[i] = s;
    }
    let pq = 0;
    for (let i = 0; i < n; i++) pq += p[i]! * q[i]!;
    const alpha = rz / pq;
    let rr = 0;
    for (let i = 0; i < n; i++) {
      x[i] = x[i]! + alpha * p[i]!;
      r[i] = r[i]! - alpha * q[i]!;
      rr += r[i]! * r[i]!;
    }
    if (rr <= tol * tol * bb) return { x, iterations: it };
    let rzNew = 0;
    for (let i = 0; i < n; i++) {
      z[i] = r[i]! * inv[i]!;
      rzNew += r[i]! * z[i]!;
    }
    const beta = rzNew / rz;
    rz = rzNew;
    for (let i = 0; i < n; i++) p[i] = z[i]! + beta * p[i]!;
  }
  throw new FeaError(
    'The solver did not settle.',
    'Check that the fixed faces hold the whole part, then try again.',
  );
}
