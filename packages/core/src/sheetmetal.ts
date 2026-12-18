import type { ProfileSegment, Vec2 } from '@sparrowcad/protocol';

/**
 * Sheet metal from a side profile: an open path of straight lines becomes a
 * strip of even thickness with a round bend at every corner. The path is one
 * face of the sheet; the thickness goes to its left, or its right when
 * flipped. The flat pattern unrolls it with a bend allowance per bend.
 */
export interface SheetOptions {
  thickness: number;
  /** Inside bend radius. */
  radius: number;
  /** Where the neutral line sits, 0..1 of the thickness from the inside. */
  kFactor: number;
  /** Thickness on the right of the path instead of the left. */
  flip?: boolean;
}

export interface FlatPattern {
  /** Unrolled length along the path, mm. */
  length: number;
  /** Bend lines: distance from the start along the flat, and the bend angle in degrees. */
  bends: { at: number; angle: number }[];
}

export class SheetError extends Error {
  constructor(
    message: string,
    readonly hint: string,
  ) {
    super(message);
  }
}

type V = { x: number; y: number };
const v = (p: Vec2): V => ({ x: p[0], y: p[1] });
const out = (p: V): Vec2 => [p.x, p.y];
const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
const mul = (a: V, k: number): V => ({ x: a.x * k, y: a.y * k });
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
const cross = (a: V, b: V) => a.x * b.y - a.y * b.x;
const len = (a: V) => Math.hypot(a.x, a.y);
const unit = (a: V) => mul(a, 1 / len(a));
const EPS = 1e-6;

/** The path's corner points, when it is all straight lines joined end to end. */
export function sheetPoints(path: readonly ProfileSegment[]): Vec2[] {
  if (path.some((s) => s.kind !== 'line'))
    throw new SheetError(
      'Sheet metal takes straight lines.',
      'Draw the side view with lines; bends are rounded for you.',
    );
  const pts = [path[0]!.from, ...path.map((s) => s.to)];
  const first = v(pts[0]!);
  const last = v(pts.at(-1)!);
  if (pts.length > 2 && len(sub(first, last)) < EPS)
    throw new SheetError(
      'The side view is closed.',
      'Leave one gap so the sheet has two ends, like an L or a U.',
    );
  return pts;
}

/**
 * The closed outline of the sheet's side view, and its flat pattern.
 * Throws SheetError with what to change when the bends don't fit.
 */
export function sheetProfile(
  path: readonly ProfileSegment[],
  o: SheetOptions,
): { outline: ProfileSegment[]; flat: FlatPattern } {
  const t = o.thickness;
  const r = o.radius;
  if (!(t > 0)) throw new SheetError('Thickness must be more than 0 mm.', 'Try 1 to 3 mm.');
  if (!(r >= 0)) throw new SheetError('Bend radius can’t be negative.', 'Try the thickness.');
  const P = sheetPoints(path).map(v);
  const s = o.flip ? -1 : 1;
  const dirs = P.slice(1).map((p, i) => unit(sub(p, P[i]!)));
  const norms = dirs.map((u) => mul({ x: -u.y, y: u.x }, s)); // toward the material
  const n = dirs.length;

  // Per bend: centre offset c along the normals, and its turn angle.
  const bends: { c: number; center: V; angle: number }[] = [];
  for (let k = 1; k < n; k++) {
    const u0 = dirs[k - 1]!;
    const u1 = dirs[k]!;
    const z = cross(u0, u1);
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(u0, u1))));
    if (Math.abs(z) < EPS && angle < 0.5)
      throw new SheetError(
        'Two lines in the side view run straight on.',
        'Join them into one line.',
      );
    if (angle > Math.PI - 0.05)
      throw new SheetError('A bend folds back on itself.', 'Open it up a little.');
    // Turning toward the material puts the far face on the inside of the bend.
    const c = Math.sign(z) === s ? t + r : -r;
    const a = add(P[k]!, mul(norms[k - 1]!, c));
    const b = add(P[k]!, mul(norms[k]!, c));
    // Intersect a + u0·p with b + u1·q.
    const p = cross(sub(b, a), u1) / cross(u0, u1);
    bends.push({ c, center: add(a, mul(u0, p)), angle });
  }

  // Straight runs between tangent points, measured along the path.
  const tangentAt = (k: number, seg: number) => dot(sub(bends[k - 1]!.center, P[seg]!), dirs[seg]!);
  const runs: number[] = [];
  for (let i = 0; i < n; i++) {
    const segLen = len(sub(P[i + 1]!, P[i]!));
    const from = i > 0 ? tangentAt(i, i) : 0;
    const to = i < n - 1 ? tangentAt(i + 1, i) : segLen;
    if (to - from < -EPS)
      throw new SheetError(
        'A flange is too short for its bends.',
        'Make the short lines longer, or the bend radius smaller.',
      );
    runs.push(Math.max(0, to - from));
  }

  // One face of the sheet at offset d: lines along each run, arcs at each bend.
  const face = (d: number): ProfileSegment[] => {
    const segs: ProfileSegment[] = [];
    let at = add(P[0]!, mul(norms[0]!, d));
    for (let i = 0; i < n; i++) {
      const end =
        i < n - 1
          ? sub(bends[i]!.center, mul(norms[i]!, bends[i]!.c - d))
          : add(P[n]!, mul(norms[n - 1]!, d));
      if (len(sub(end, at)) > EPS) segs.push({ kind: 'line', from: out(at), to: out(end) });
      at = end;
      if (i < n - 1) {
        const b = bends[i]!;
        const radius = b.c - d;
        const next = sub(b.center, mul(norms[i + 1]!, radius));
        if (Math.abs(radius) > EPS) {
          const mid = sub(b.center, mul(unit(add(norms[i]!, norms[i + 1]!)), radius));
          segs.push({ kind: 'arc', from: out(at), mid: out(mid), to: out(next) });
        }
        at = next;
      }
    }
    return segs;
  };
  const reverse = (segs: ProfileSegment[]): ProfileSegment[] =>
    segs
      .slice()
      .reverse()
      .map((g) =>
        g.kind === 'line'
          ? { kind: 'line', from: g.to, to: g.from }
          : { kind: 'arc', from: g.to, mid: g.mid, to: g.from },
      );
  const near = face(0);
  const far = face(t);
  const endNear = near.at(-1)!.to;
  const startNear = near[0]!.from;
  const outline: ProfileSegment[] = [
    ...near,
    { kind: 'line', from: endNear, to: far.at(-1)!.to },
    ...reverse(far),
    { kind: 'line', from: far[0]!.from, to: startNear },
  ];

  // Flat pattern: straight runs plus a bend allowance θ·(r + K·t) per bend.
  let length = 0;
  const flat: FlatPattern['bends'] = [];
  for (let i = 0; i < n; i++) {
    length += runs[i]!;
    if (i < n - 1) {
      const allowance = bends[i]!.angle * (r + o.kFactor * t);
      flat.push({ at: length + allowance / 2, angle: (bends[i]!.angle * 180) / Math.PI });
      length += allowance;
    }
  }
  return { outline, flat: { length, bends: flat } };
}

/**
 * The flat pattern as a DXF: the blank's outline on layer CUT and dashed
 * bend lines on layer BEND, in mm. Holes in the part are not unrolled yet.
 */
export function flatPatternDxf(flat: FlatPattern, width: number): string {
  const lines: string[] = [];
  const line = (layer: string, x1: number, y1: number, x2: number, y2: number, dashed = false) =>
    lines.push(
      '0',
      'LINE',
      '8',
      layer,
      ...(dashed ? ['6', 'DASHED'] : []),
      '10',
      String(x1),
      '20',
      String(y1),
      '11',
      String(x2),
      '21',
      String(y2),
    );
  const L = round(flat.length);
  const W = round(width);
  line('CUT', 0, 0, L, 0);
  line('CUT', L, 0, L, W);
  line('CUT', L, W, 0, W);
  line('CUT', 0, W, 0, 0);
  for (const b of flat.bends) line('BEND', round(b.at), 0, round(b.at), W, true);
  return [
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$INSUNITS',
    '70',
    '4',
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES',
    ...lines,
    '0',
    'ENDSEC',
    '0',
    'EOF',
    '',
  ].join('\n');
}

const round = (x: number) => Math.round(x * 1000) / 1000;
