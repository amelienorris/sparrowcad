import type { MeshData } from '@sparrowcad/protocol';

/**
 * 2.5D CNC toolpaths from a body, cut from the top with a flat end mill.
 *
 * The body becomes a height map: for each small square, the highest point of
 * the part above it. At each depth the tool may go wherever it stays `r` clear
 * of every square that is taller than that depth, so walls, pockets, islands
 * and steps all come out of one rule. Tool centre paths are rings of equal
 * distance from what must stay, found with a distance transform and marching
 * squares: the ring at `r` finishes the walls, rings further in clear the
 * pocket. Units: mm, mm/min.
 */

export interface CamSettings {
  /** Flat end mill diameter. */
  tool: number;
  /** Depth per pass. */
  stepdown: number;
  /** Sideways step while clearing, as a share of the tool diameter (0–0.5]. */
  stepover: number;
  /** Cutting feed, mm/min. */
  feed: number;
  /** Plunge feed, mm/min. */
  plunge: number;
  /** Spindle speed, rpm. */
  spindle: number;
  /** Height above the top of the part for moves between cuts. */
  safe: number;
  /**
   * Cut the part out of a bigger sheet: a slot round the outside down past the
   * bottom by `through`. Off, the stock is the part's bounding box and only
   * what lies inside it is cleared.
   */
  cutOut: boolean;
  /** How far past the bottom a cut-out goes, mm. */
  through: number;
  /** Climb milling with a clockwise spindle; off is conventional. */
  climb: boolean;
}

export const CAM_DEFAULTS: CamSettings = {
  tool: 3.175,
  stepdown: 1,
  stepover: 0.4,
  feed: 800,
  plunge: 250,
  spindle: 12000,
  safe: 5,
  cutOut: true,
  through: 0.3,
  climb: true,
};

export interface CamResult {
  gcode: string;
  /** Cutting moves for a preview, model coordinates: pairs of xyz points. */
  cuts: Float32Array;
  /** Passes, top to bottom. */
  levels: number;
  /** Closed tool paths across all passes. */
  loops: number;
  /** mm of cutting. */
  length: number;
  /** Rough run time, minutes. */
  minutes: number;
  /**
   * Floor area the tool can't get to, mm², at the pass where it is largest:
   * slots narrower than the tool and the like, not the round inside corners
   * every end mill leaves.
   */
  missed: number;
  /** Size of a height-map square, mm: about how close walls come out. */
  cell: number;
  /** Where X0 Y0 Z0 sits, in model coordinates: front-left corner, top of the part. */
  origin: [number, number, number];
}

export class CamError extends Error {
  constructor(
    message: string,
    readonly hint: string,
  ) {
    super(message);
    this.name = 'CamError';
  }
}

type Loop = { pts: number[]; t: number };

const INF = 1e20;

/** Exact squared Euclidean distance transform (Felzenszwalb–Huttenlocher), in cells². */
function edt(f: Float64Array, nx: number, ny: number): Float64Array {
  const n = Math.max(nx, ny);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const g = new Float64Array(n);
  const pass = (get: (i: number) => number, set: (i: number, x: number) => void, len: number) => {
    for (let i = 0; i < len; i++) g[i] = get(i);
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s: number;
      for (;;) {
        const p = v[k]!;
        s = (g[q]! + q * q - (g[p]! + p * p)) / (2 * q - 2 * p);
        if (s <= z[k]! && k > 0) k--;
        else break;
      }
      if (s <= z[k]!) {
        // k is 0 and the new parabola wins everywhere.
        v[0] = q;
        z[0] = -INF;
        z[1] = INF;
        continue;
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1]! < q) k++;
      const p = v[k]!;
      d[q] = (q - p) * (q - p) + g[p]!;
    }
    for (let i = 0; i < len; i++) set(i, d[i]!);
  };
  const out = new Float64Array(f);
  for (let x = 0; x < nx; x++)
    pass(
      (j) => out[j * nx + x]!,
      (j, val) => (out[j * nx + x] = val),
      ny,
    );
  for (let y = 0; y < ny; y++)
    pass(
      (i) => out[y * nx + i]!,
      (i, val) => (out[y * nx + i] = val),
      nx,
    );
  return out;
}

/** Distance from each square to the nearest blocked one, mm; blocked squares get -h/2. */
function distance(blocked: Uint8Array, nx: number, ny: number, h: number): Float64Array {
  const f = new Float64Array(nx * ny);
  for (let i = 0; i < f.length; i++) f[i] = blocked[i] ? 0 : INF;
  const d2 = edt(f, nx, ny);
  const d = new Float64Array(nx * ny);
  for (let i = 0; i < d.length; i++) d[i] = blocked[i] ? -h / 2 : Math.sqrt(d2[i]!) * h - h / 2;
  return d;
}

/**
 * Closed rings where `d` crosses `t`, by marching squares over square centres.
 * Each ring keeps the free side (d > t) on its left.
 */
function contours(d: Float64Array, nx: number, ny: number, t: number): number[][] {
  // Crossing points, keyed by edge: horizontal edges 2*(j*nx+i), vertical +1.
  const point = (a: number, b: number, ax: number, ay: number, bx: number, by: number) => {
    const da = d[a]! - t;
    const db = d[b]! - t;
    const s = da / (da - db);
    return [ax + (bx - ax) * s, ay + (by - ay) * s] as const;
  };
  const next = new Map<number, number>();
  const where = new Map<number, readonly [number, number]>();
  const link = (from: number, to: number) => next.set(from, to);
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i; // bottom-left
      const b = a + 1; // bottom-right
      const c = a + nx + 1; // top-right
      const e = a + nx; // top-left
      const code =
        (d[a]! > t ? 1 : 0) | (d[b]! > t ? 2 : 0) | (d[c]! > t ? 4 : 0) | (d[e]! > t ? 8 : 0);
      if (code === 0 || code === 15) continue;
      const bottom = 2 * a;
      const top = 2 * e;
      const left = 2 * a + 1;
      const right = 2 * b + 1;
      const pt = (key: number) => {
        if (where.has(key)) return;
        if (key === bottom) where.set(key, point(a, b, i, j, i + 1, j));
        else if (key === top) where.set(key, point(e, c, i, j + 1, i + 1, j + 1));
        else if (key === left) where.set(key, point(a, e, i, j, i, j + 1));
        else where.set(key, point(b, c, i + 1, j, i + 1, j + 1));
      };
      const seg = (from: number, to: number) => {
        pt(from);
        pt(to);
        link(from, to);
      };
      switch (code) {
        case 1:
          seg(left, bottom);
          break;
        case 2:
          seg(bottom, right);
          break;
        case 3:
          seg(left, right);
          break;
        case 4:
          seg(right, top);
          break;
        case 6:
          seg(bottom, top);
          break;
        case 7:
          seg(left, top);
          break;
        case 8:
          seg(top, left);
          break;
        case 9:
          seg(top, bottom);
          break;
        case 11:
          seg(top, right);
          break;
        case 12:
          seg(right, left);
          break;
        case 13:
          seg(right, bottom);
          break;
        case 14:
          seg(bottom, left);
          break;
        case 5:
        case 10: {
          // Saddle: the centre decides whether the free corners join.
          const mid = (d[a]! + d[b]! + d[c]! + d[e]!) / 4 > t;
          if (code === 5) {
            if (mid) {
              seg(left, top);
              seg(right, bottom);
            } else {
              seg(left, bottom);
              seg(right, top);
            }
          } else if (mid) {
            seg(bottom, left);
            seg(top, right);
          } else {
            seg(top, left);
            seg(bottom, right);
          }
          break;
        }
      }
    }
  }
  const rings: number[][] = [];
  for (const start of next.keys()) {
    if (!next.has(start)) continue;
    const ring: number[] = [];
    let k: number | undefined = start;
    while (k !== undefined && next.has(k)) {
      const p = where.get(k)!;
      ring.push(p[0], p[1]);
      const n: number = next.get(k)!;
      next.delete(k);
      k = n;
    }
    // The segments above run with the free side on the right; turn them round.
    if (k === start && ring.length >= 6) {
      const flipped: number[] = [];
      for (let i = ring.length - 2; i >= 0; i -= 2) flipped.push(ring[i]!, ring[i + 1]!);
      rings.push(flipped);
    }
  }
  return rings;
}

/** Douglas–Peucker on a closed ring of xy pairs. */
function simplify(ring: number[], tol: number): number[] {
  const n = ring.length / 2;
  if (n < 4) return ring;
  const keep = new Uint8Array(n + 1);
  const x = (i: number) => ring[2 * (i % n)]!;
  const y = (i: number) => ring[2 * (i % n) + 1]!;
  keep[0] = keep[n] = 1;
  // Split the ring at its far point so each half is an open polyline.
  let far = 0;
  let best = -1;
  for (let i = 1; i < n; i++) {
    const dd = (x(i) - x(0)) ** 2 + (y(i) - y(0)) ** 2;
    if (dd > best) {
      best = dd;
      far = i;
    }
  }
  keep[far] = 1;
  const stack: [number, number][] = [
    [0, far],
    [far, n],
  ];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const ax = x(s);
    const ay = y(s);
    const dx = x(e) - ax;
    const dy = y(e) - ay;
    const len = Math.hypot(dx, dy) || 1;
    let m = -1;
    let md = tol;
    for (let i = s + 1; i < e; i++) {
      const dist = Math.abs((x(i) - ax) * dy - (y(i) - ay) * dx) / len;
      if (dist > md) {
        md = dist;
        m = i;
      }
    }
    if (m >= 0) {
      keep[m] = 1;
      stack.push([s, m], [m, e]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(x(i), y(i));
  return out;
}

const num = (v: number) => {
  const s = v.toFixed(3).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
};

/** Makes the toolpaths and G-code for cutting `mesh` from the top. */
export function makeToolpaths(mesh: MeshData, settings: Partial<CamSettings> = {}): CamResult {
  const s = { ...CAM_DEFAULTS, ...settings };
  const P = mesh.positions;
  const I = mesh.indices;
  if (!I.length) throw new CamError('There is no solid to cut.', 'Make a solid first.');
  if (!(s.tool > 0)) throw new CamError('The tool needs a size.', 'Set the tool diameter above 0.');
  if (!(s.stepdown > 0))
    throw new CamError('Depth per pass needs to be more than 0.', 'Try 1 mm, or half the tool.');
  if (!(s.stepover >= 0.05 && s.stepover <= 0.5))
    throw new CamError('Stepover is out of range.', 'Use between 5% and 50% of the tool.');
  if (!(s.feed > 0 && s.plunge > 0))
    throw new CamError('Feeds need to be more than 0.', 'Try 800 mm/min, plunging at 250.');

  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (let i = 0; i < P.length; i += 3) {
    x0 = Math.min(x0, P[i]!);
    x1 = Math.max(x1, P[i]!);
    y0 = Math.min(y0, P[i + 1]!);
    y1 = Math.max(y1, P[i + 1]!);
    z0 = Math.min(z0, P[i + 2]!);
    z1 = Math.max(z1, P[i + 2]!);
  }
  const r = s.tool / 2;
  // A cut-out needs room for a slot a bit wider than the tool round the outside.
  const slot = 2.5 * r;
  const pad = (s.cutOut ? slot : 0) + 2 * r;
  const w = x1 - x0 + 2 * pad;
  const l = y1 - y0 + 2 * pad;
  const h = Math.max(0.03, Math.sqrt((w * l) / 1e6));
  const nx = Math.ceil(w / h) + 1;
  const ny = Math.ceil(l / h) + 1;
  const gx = x0 - pad;
  const gy = y0 - pad;

  // Height map: the top of the part over each square centre.
  const H = new Float64Array(nx * ny).fill(-Infinity);
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t]!;
    const b = 3 * I[t + 1]!;
    const c = 3 * I[t + 2]!;
    const ax = P[a]!;
    const ay = P[a + 1]!;
    const az = P[a + 2]!;
    const bx = P[b]!;
    const by = P[b + 1]!;
    const bz = P[b + 2]!;
    const cx = P[c]!;
    const cy = P[c + 1]!;
    const cz = P[c + 2]!;
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-12) continue; // seen edge-on from above
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - gx) / h));
    const i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - gx) / h));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - gy) / h));
    const j1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - gy) / h));
    for (let j = j0; j <= j1; j++) {
      const py = gy + j * h;
      for (let i = i0; i <= i1; i++) {
        const px = gx + i * h;
        const u = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det;
        const v = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det;
        const wgt = 1 - u - v;
        const e = -1e-9;
        if (u < e || v < e || wgt < e) continue;
        const z = u * az + v * bz + wgt * cz;
        const k = j * nx + i;
        if (z > H[k]!) H[k] = z;
      }
    }
  }

  // What is never cut: far sheet round a cut-out, or everything outside the box.
  const outside = new Uint8Array(nx * ny);
  if (s.cutOut) {
    const foot = new Uint8Array(nx * ny);
    for (let k = 0; k < H.length; k++) foot[k] = H[k]! > -Infinity ? 1 : 0;
    const d = distance(foot, nx, ny, h);
    for (let k = 0; k < d.length; k++) outside[k] = d[k]! > slot ? 1 : 0;
  } else {
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const px = gx + i * h;
        const py = gy + j * h;
        if (px < x0 - 1e-9 || px > x1 + 1e-9 || py < y0 - 1e-9 || py > y1 + 1e-9)
          outside[j * nx + i] = 1;
      }
  }

  // Depths: every stepdown, plus each flat floor so floors come out exact.
  const bottom = s.cutOut ? z0 - Math.max(0, s.through) : z0;
  const counts = new Map<number, number>();
  for (const z of H) {
    if (z === -Infinity) continue;
    const q = Math.round(z * 1000) / 1000;
    counts.set(q, (counts.get(q) ?? 0) + 1);
  }
  const depths = new Set<number>();
  const floorMin = Math.max(20, (nx * ny) / 20000);
  for (const [z, n] of counts) if (n >= floorMin && z < z1 - 1e-3 && z > bottom) depths.add(z);
  for (let z = z1 - s.stepdown; z > bottom + 1e-6; z -= s.stepdown) depths.add(z);
  depths.add(bottom);
  const zs = [...depths].sort((a, b) => b - a);
  // Floors close to a stepdown make a sliver pass; fold anything under 0.05 mm away.
  const levels: number[] = [];
  for (const z of zs) {
    const last = levels[levels.length - 1];
    if (last !== undefined && last - z < 0.05) levels[levels.length - 1] = Math.min(last, z);
    else levels.push(z);
  }

  const step = Math.max(s.stepover * s.tool, h);
  const tol = Math.max(0.005, h / 4);
  let prev: Uint8Array | null = null;
  let rings: Loop[] = [];
  let missed = 0;
  let missedHere = 0;
  const passes: { z: number; rings: Loop[] }[] = [];
  for (const z of levels) {
    const blocked = new Uint8Array(nx * ny);
    for (let k = 0; k < H.length; k++) blocked[k] = outside[k] || H[k]! > z + 1e-4 ? 1 : 0;
    const same = prev && prev.every((v, k) => v === blocked[k]);
    if (!same) {
      const d = distance(blocked, nx, ny, h);
      let top = 0;
      for (const v of d) if (v > top) top = v;
      rings = [];
      // Clear from the middle out, then the ring that finishes the walls.
      const ts: number[] = [];
      for (let t = r; t <= top + 1e-9; t += step) ts.push(t);
      for (const t of ts.reverse()) {
        for (const ring of contours(d, nx, ny, t)) {
          const pts = simplify(ring, tol / h).map((v, i) => (i % 2 ? gy + v * h : gx + v * h));
          if (pts.length >= 6) rings.push({ pts, t });
        }
      }
      // What no tool position reaches, leaving out the slivers in inside corners.
      const legal = new Uint8Array(nx * ny);
      for (let k = 0; k < d.length; k++) legal[k] = d[k]! >= r ? 1 : 0;
      const reach = distance(legal, nx, ny, h);
      const left = (k: number) => !blocked[k] && reach[k]! > r + h;
      // Corner slivers are shallow; anything deeper than 0.3 r from the walls is a real miss.
      const seed = new Uint8Array(nx * ny);
      let seeds = 0;
      for (let k = 0; k < d.length; k++)
        if (left(k) && d[k]! > 0.3 * r) {
          seed[k] = 1;
          seeds++;
        }
      missedHere = 0;
      if (seeds) {
        const near = distance(seed, nx, ny, h);
        let n = 0;
        for (let k = 0; k < d.length; k++) if (left(k) && near[k]! <= 0.3 * r + h) n++;
        missedHere = n * h * h;
      }
      prev = blocked;
    }
    passes.push({ z, rings });
    missed = Math.max(missed, missedHere);
  }

  const cutLoops = passes.reduce((n, p) => n + p.rings.length, 0);
  if (!cutLoops)
    throw new CamError(
      'The tool doesn\u2019t fit anywhere it needs to cut.',
      'Try a smaller tool.',
    );

  // G-code, with X0 Y0 at the front-left corner and Z0 on top of the part.
  const ox = x0;
  const oy = y0;
  const oz = z1;
  const safe = Math.max(1, s.safe);
  const out: string[] = [
    '(SparrowCAD toolpath)',
    `(Tool: ${num(s.tool)} mm flat end mill)`,
    '(Zero: X0 Y0 at the front-left corner of the part, Z0 on its top)',
    `(Stock top to ${num(bottom - oz)} mm${s.cutOut ? ', cut out' : ''})`,
    'G21 G90 G17 G94',
    `G0 Z${num(safe)}`,
    `M3 S${Math.round(s.spindle)}`,
    'G4 P2',
  ];
  const cuts: number[] = [];
  let length = 0;
  let plunged = 0;
  let rapid = 0;
  let at = [0, 0, safe];
  const go = (code: 'G0' | 'G1', x: number, y: number, zz: number, f?: number) => {
    const parts: string[] = [code];
    if (Math.abs(x - at[0]!) > 5e-4) parts.push(`X${num(x)}`);
    if (Math.abs(y - at[1]!) > 5e-4) parts.push(`Y${num(y)}`);
    if (Math.abs(zz - at[2]!) > 5e-4) parts.push(`Z${num(zz)}`);
    if (parts.length === 1) return;
    if (f) parts.push(`F${Math.round(f)}`);
    out.push(parts.join(' '));
    at = [x, y, zz];
  };
  for (const pass of passes) {
    const zz = pass.z - oz;
    let lastFeed = 0;
    for (const ring of pass.rings) {
      const pts = ring.pts;
      // Rings keep the free side on the left, which is climb with a clockwise spindle.
      const order: number[] = [];
      const n = pts.length / 2;
      for (let i = 0; i <= n; i++) order.push(s.climb ? i % n : (n - i) % n);
      const sx = pts[2 * order[0]!]! - ox;
      const sy = pts[2 * order[0]! + 1]! - oy;
      rapid += Math.hypot(sx - at[0]!, sy - at[1]!) + (safe - at[2]!) + (safe - 1);
      go('G0', at[0]!, at[1]!, safe);
      go('G0', sx, sy, safe);
      // Rapid to just above the top, then feed down: stock may still be there.
      go('G0', sx, sy, 1);
      plunged += Math.abs(at[2]! - zz);
      go('G1', sx, sy, zz, s.plunge);
      lastFeed = s.plunge;
      for (let q = 1; q < order.length; q++) {
        const px = pts[2 * order[q]!]! - ox;
        const py = pts[2 * order[q]! + 1]! - oy;
        const seg = Math.hypot(px - at[0]!, py - at[1]!);
        length += seg;
        cuts.push(at[0]! + ox, at[1]! + oy, pass.z, px + ox, py + oy, pass.z);
        go('G1', px, py, zz, lastFeed !== s.feed ? s.feed : undefined);
        lastFeed = s.feed;
      }
    }
  }
  go('G0', at[0]!, at[1]!, safe);
  out.push('M5', 'G0 X0 Y0', 'M2');
  return {
    gcode: out.join('\n') + '\n',
    cuts: new Float32Array(cuts),
    levels: passes.length,
    loops: cutLoops,
    length,
    minutes: length / s.feed + plunged / s.plunge + rapid / 3000,
    missed,
    cell: h,
    origin: [ox, oy, oz],
  };
}
