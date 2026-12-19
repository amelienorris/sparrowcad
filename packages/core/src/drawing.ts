/**
 * Drawings: standard views of a part or assembly laid out on a sheet with a
 * title block, overall dimensions and, for assemblies, a parts list. The
 * lines come from the geometry service's `project` op; everything here is
 * plain layout and file writing, so it runs anywhere and is easy to test.
 *
 * Sheet coordinates are millimetres from the bottom-left corner, y up, the
 * same as PDF and DXF.
 */

import type { GeometryClient, MeshData, ShapeId } from '@sparrowcad/protocol';
import { faceFrame, solveMates, type Assembly } from './assembly.js';
import type { Id, SparrowDocument } from './model.js';
import type { Rebuilder } from './rebuild.js';
import type { BomRow } from './properties.js';
import type { ThreadCallout } from './callouts.js';

export type V2 = [number, number];
type V3 = [number, number, number];

export type SheetSize = 'A4' | 'A3' | 'Letter' | 'Tabloid';

/** Landscape width and height in mm. */
export const SHEETS: Record<SheetSize, V2> = {
  A4: [297, 210],
  A3: [420, 297],
  Letter: [279.4, 215.9],
  Tabloid: [431.8, 279.4],
};

export type ViewName = 'front' | 'top' | 'right' | 'iso';

/** Where each view looks from: third-angle projection, z up. */
export const VIEWS: Record<ViewName, { toward: V3; right: V3; label: string }> = {
  front: { toward: [0, -1, 0], right: [1, 0, 0], label: 'FRONT' },
  top: { toward: [0, 0, 1], right: [1, 0, 0], label: 'TOP' },
  right: { toward: [1, 0, 0], right: [0, 1, 0], label: 'RIGHT' },
  iso: {
    toward: [1 / Math.sqrt(3), -1 / Math.sqrt(3), 1 / Math.sqrt(3)],
    right: [Math.SQRT1_2, Math.SQRT1_2, 0],
    label: 'ISOMETRIC',
  },
};

/** Segments as the service returns them: x1 y1 x2 y2, four numbers each. */
export interface ViewLines {
  visible: ArrayLike<number>;
  hidden: ArrayLike<number>;
  /** For a section view: where the cut meets material, as segments, filled with hatching. */
  cut?: ArrayLike<number>;
}

/**
 * A section: the front or right view cut through a plane square to it, the
 * near side taken away. `at` is where the plane crosses Y (front) or X (right).
 */
export interface SectionSpec {
  view: 'front' | 'right';
  at: number;
}

export type LineKind = 'visible' | 'hidden' | 'thin';

export interface Sheet {
  size: SheetSize;
  width: number;
  height: number;
  /** Model mm per sheet mm, as shown in the title block: 0.5 is 1:2. */
  scale: number;
  lines: { a: V2; b: V2; kind: LineKind }[];
  texts: { at: V2; text: string; size: number; anchor: 'start' | 'middle' | 'end' }[];
}

export interface DrawingInput {
  title: string;
  size: SheetSize;
  views: Record<ViewName, ViewLines>;
  /** Parts list rows, for assemblies. */
  bom?: BomRow[];
  /** Shown in the title block, for example "2026-12-18". */
  date: string;
  /** Which view is a section, if any. Its lines must already be of the cut shape. */
  section?: SectionSpec;
  /** Thread callouts, in model mm. */
  callouts?: ThreadCallout[];
}

const MARGIN = 10;
const GAP = 18;
const TITLE_W = 170;
const TITLE_H = 28;
const ROW_H = 6;
/** Standard scales, largest first. */
const SCALES = [10, 5, 2, 1, 1 / 2, 1 / 5, 1 / 10, 1 / 20, 1 / 50, 1 / 100];

export const scaleLabel = (s: number) => (s >= 1 ? `${s}:1` : `1:${Math.round(1 / s)}`);

interface Box {
  min: V2;
  max: V2;
}

function extent(lines: ViewLines): Box | null {
  const min: V2 = [Infinity, Infinity];
  const max: V2 = [-Infinity, -Infinity];
  for (const s of [lines.visible, lines.hidden])
    for (let i = 0; i < s.length; i += 2) {
      const x = s[i]!;
      const y = s[i + 1]!;
      if (x < min[0]) min[0] = x;
      if (y < min[1]) min[1] = y;
      if (x > max[0]) max[0] = x;
      if (y > max[1]) max[1] = y;
    }
  return min[0] <= max[0] ? { min, max } : null;
}

const w = (b: Box | null) => (b ? b.max[0] - b.min[0] : 0);
const h = (b: Box | null) => (b ? b.max[1] - b.min[1] : 0);

/**
 * Drops hidden segments that lie on a visible one, which hidden-line removal
 * reports for edges behind a face's own outline. A coarse grid keeps it fast.
 */
export function dropCovered(visible: ArrayLike<number>, hidden: ArrayLike<number>, tol = 0.01) {
  const cell = 5;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  for (let i = 0; i < visible.length; i += 4) {
    const [x1, y1, x2, y2] = [visible[i]!, visible[i + 1]!, visible[i + 2]!, visible[i + 3]!];
    for (
      let cx = Math.floor(Math.min(x1, x2) / cell);
      cx <= Math.floor(Math.max(x1, x2) / cell);
      cx++
    )
      for (
        let cy = Math.floor(Math.min(y1, y2) / cell);
        cy <= Math.floor(Math.max(y1, y2) / cell);
        cy++
      ) {
        const k = `${cx},${cy}`;
        const list = grid.get(k);
        if (list) list.push(i);
        else grid.set(k, [i]);
      }
  }
  const onVisible = (x: number, y: number) =>
    (grid.get(key(x, y)) ?? []).some((i) => {
      const ax = visible[i]!;
      const ay = visible[i + 1]!;
      const dx = visible[i + 2]! - ax;
      const dy = visible[i + 3]! - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
      return Math.hypot(ax + t * dx - x, ay + t * dy - y) < tol;
    });
  const out: number[] = [];
  for (let i = 0; i < hidden.length; i += 4) {
    const [x1, y1, x2, y2] = [hidden[i]!, hidden[i + 1]!, hidden[i + 2]!, hidden[i + 3]!];
    if (onVisible(x1, y1) && onVisible(x2, y2) && onVisible((x1 + x2) / 2, (y1 + y2) / 2)) continue;
    out.push(x1, y1, x2, y2);
  }
  return out;
}

/** Lays the views, overall dimensions, title block and parts list out on a sheet. */
export function layoutDrawing(input: DrawingInput): Sheet {
  const [W, H] = SHEETS[input.size];
  const sheet: Sheet = { size: input.size, width: W, height: H, scale: 1, lines: [], texts: [] };
  const line = (a: V2, b: V2, kind: LineKind = 'thin') => sheet.lines.push({ a, b, kind });
  const text = (at: V2, t: string, size = 3.5, anchor: 'start' | 'middle' | 'end' = 'start') =>
    sheet.texts.push({ at, text: t, size, anchor });
  const rect = (x0: number, y0: number, x1: number, y1: number, kind: LineKind = 'thin') => {
    line([x0, y0], [x1, y0], kind);
    line([x1, y0], [x1, y1], kind);
    line([x1, y1], [x0, y1], kind);
    line([x0, y1], [x0, y0], kind);
  };

  // Border and title block.
  rect(MARGIN, MARGIN, W - MARGIN, H - MARGIN, 'visible');
  const tx = W - MARGIN - TITLE_W;
  const ty = MARGIN;
  rect(tx, ty, W - MARGIN, ty + TITLE_H);
  line([tx, ty + TITLE_H / 2], [W - MARGIN, ty + TITLE_H / 2]);
  line([tx + 110, ty], [tx + 110, ty + TITLE_H / 2]);
  text([tx + 3, ty + TITLE_H - 9], input.title, 5);
  text([tx + 3, ty + 4], `Units: mm · ${input.date}`, 3);
  text([tx + 113, ty + 4], 'SparrowCAD', 3);

  // Parts list above the title block, header row on top.
  let bomTop = ty + TITLE_H;
  if (input.bom?.length) {
    // ITEM | PART NO. (when any part has one) | DESCRIPTION | MATERIAL (when any has one) | QTY
    const hasNo = input.bom.some((r) => r.number);
    const hasMat = input.bom.some((r) => r.material);
    const cols: { w: number; get: (r: BomRow) => string; head: string; mid?: boolean }[] = [
      { w: 12, get: (r) => String(r.item), head: 'ITEM', mid: true },
      ...(hasNo ? [{ w: 30, get: (r: BomRow) => r.number ?? '', head: 'PART NO.' }] : []),
      { w: 0, get: (r) => r.description ?? r.name, head: hasNo || hasMat ? 'DESCRIPTION' : 'PART' },
      ...(hasMat ? [{ w: 32, get: (r: BomRow) => r.material ?? '', head: 'MATERIAL' }] : []),
      { w: 14, get: (r) => String(r.qty), head: 'QTY', mid: true },
    ];
    const fixed = cols.reduce((a, c) => a + c.w, 0);
    for (const c of cols) if (!c.w) c.w = TITLE_W - fixed;
    // About 1.7 mm per character at 3 mm text; longer cells end in an ellipsis.
    const fit = (t: string, w: number) => {
      const n = Math.floor((w - 3) / 1.7);
      return t.length > n ? t.slice(0, Math.max(1, n - 1)) + '…' : t;
    };
    const y0 = ty + TITLE_H;
    const rows = [null, ...input.bom].reverse();
    rows.forEach((r, i) => {
      const y = y0 + i * ROW_H;
      rect(tx, y, W - MARGIN, y + ROW_H);
      let x = tx;
      cols.forEach((c, k) => {
        if (k) line([x, y], [x, y + ROW_H]);
        const t = fit(r ? c.get(r) : c.head, c.w);
        if (c.mid) text([x + c.w / 2, y + 1.8], t, 3, 'middle');
        else text([x + 3, y + 1.8], t, 3);
        x += c.w;
      });
    });
    bomTop = y0 + rows.length * ROW_H;
  }

  // Front, top above it, right beside it; the iso view takes the top right.
  const box = {
    front: extent(input.views.front),
    top: extent(input.views.top),
    right: extent(input.views.right),
    iso: extent(input.views.iso),
  };
  // Views sit above the title block and parts list, so they never run into them.
  const left = MARGIN + GAP + 6;
  const bottom = bomTop + GAP;
  const areaW = W - MARGIN - GAP - left;
  const areaH = H - MARGIN - GAP - bottom;
  const modelW = w(box.front) + w(box.right);
  const modelH = h(box.front) + h(box.top);
  const scale =
    SCALES.find((s) => modelW * s + GAP <= areaW * 0.8 && modelH * s + GAP <= areaH) ??
    SCALES.at(-1)!;
  sheet.scale = scale;
  text([tx + 113, ty + TITLE_H - 9], `Scale ${scaleLabel(scale)}`, 3.5);

  // The three views sit together, centred up and down above the title block.
  const groupH = modelH * scale + GAP;
  const base = bottom + 12 + Math.max(0, (areaH - 12 - groupH) / 2);
  const frontAt: V2 = [left, base];
  const topAt: V2 = [left, base + h(box.front) * scale + GAP];
  const rightAt: V2 = [left + w(box.front) * scale + GAP, base];
  const maps: Partial<Record<ViewName, (x: number, y: number) => V2>> = {};
  const section = input.section;
  const place = (name: ViewName, at: V2, s: number, labelDrop = 9) => {
    const b = box[name];
    if (!b) return;
    const map = (x: number, y: number): V2 => [
      at[0] + (x - b.min[0]) * s,
      at[1] + (y - b.min[1]) * s,
    ];
    maps[name] = map;
    const v = input.views[name];
    const cut = section?.view === name;
    for (let i = 0; i < v.visible.length; i += 4)
      line(
        map(v.visible[i]!, v.visible[i + 1]!),
        map(v.visible[i + 2]!, v.visible[i + 3]!),
        'visible',
      );
    // Pictorial views and sections read better without hidden lines.
    const hidden = name === 'iso' || cut ? [] : dropCovered(v.visible, v.hidden);
    for (let i = 0; i < hidden.length; i += 4)
      line(map(hidden[i]!, hidden[i + 1]!), map(hidden[i + 2]!, hidden[i + 3]!), 'hidden');
    if (cut && v.cut) {
      const edges: number[] = [];
      for (let i = 0; i < v.cut.length; i += 4)
        edges.push(...map(v.cut[i]!, v.cut[i + 1]!), ...map(v.cut[i + 2]!, v.cut[i + 3]!));
      for (const h of hatch(edges, HATCH_GAP)) line(h.a, h.b);
    }
    const label = cut ? 'SECTION A-A' : VIEWS[name].label;
    text([at[0] + (w(b) * s) / 2, at[1] - labelDrop], label, 3, 'middle');
  };
  place('front', frontAt, scale, 20);
  place('top', topAt, scale);
  place('right', rightAt, scale);

  // The iso view fills what is left at the top right, at its own scale if need be.
  if (box.iso) {
    const x0 = rightAt[0];
    const y0 = base + h(box.right) * scale + GAP;
    const room: V2 = [W - MARGIN - GAP - x0, H - MARGIN - GAP - y0];
    const s = Math.min(scale, room[0] / w(box.iso), room[1] / h(box.iso));
    if (s > 0) place('iso', [x0 + (room[0] - w(box.iso) * s) / 2, y0 + 6], s);
  }

  // The cutting plane, seen edge on in the top view, with arrows the way the section looks.
  const topMap = maps.top;
  if (section && topMap && box.top) {
    const t = box.top;
    const pad = 5;
    const front = section.view === 'front';
    // Top view: x is model X, y is model Y.
    const a = front ? topMap(t.min[0], section.at) : topMap(section.at, t.min[1]);
    const b = front ? topMap(t.max[0], section.at) : topMap(section.at, t.max[1]);
    const dir: V2 = front ? [1, 0] : [0, 1];
    const p0: V2 = [a[0] - dir[0] * pad, a[1] - dir[1] * pad];
    const p1: V2 = [b[0] + dir[0] * pad, b[1] + dir[1] * pad];
    chainLine(sheet, p0, p1);
    // Front sections look toward +Y (up the top view); right sections toward -X.
    const look: V2 = front ? [0, 1] : [-1, 0];
    for (const p of [p0, p1]) {
      const tip: V2 = [p[0] + look[0] * 7, p[1] + look[1] * 7];
      line(p, tip, 'visible');
      const n: V2 = [-look[1], look[0]];
      line(tip, [tip[0] - look[0] * 2.5 + n[0] * 1, tip[1] - look[1] * 2.5 + n[1] * 1], 'visible');
      line(tip, [tip[0] - look[0] * 2.5 - n[0] * 1, tip[1] - look[1] * 2.5 - n[1] * 1], 'visible');
      text([tip[0] + look[0] * 2, tip[1] + look[1] * 2 - (front ? 0 : 1.2)], 'A', 3.5, 'middle');
    }
  }

  // Thread callouts: a leader to each thread, in the view that shows it best.
  (input.callouts ?? []).forEach((c, k) => {
    const pick = (['front', 'top', 'right'] as const).filter((n) => maps[n]);
    if (!pick.length) return;
    const facing = (n: ViewName) => Math.abs(dot(c.axis, VIEWS[n].toward));
    // End on shows the thread as a circle, which reads best; else side on.
    const endOn = pick.reduce((p, n) => (facing(n) > facing(p) ? n : p));
    const sideOn = pick.reduce((p, n) => (facing(n) < facing(p) ? n : p));
    const name = facing(endOn) > 0.9 ? endOn : sideOn;
    const v = VIEWS[name];
    const up = cross3(v.toward, v.right);
    let point: V3;
    if (name === endOn && facing(endOn) > 0.9) {
      // On the circle, up and right of its centre, at the end nearer the viewer.
      const near = dot(c.start, v.toward) > dot(c.end, v.toward) ? c.start : c.end;
      const d = norm3(add3(v.right, up));
      point = add3(near, scale3(d, c.radius));
    } else {
      // On the outline, halfway along, on the upper side.
      const mid = scale3(add3(c.start, c.end), 0.5);
      const perp = norm3(sub3(up, scale3(c.axis, dot(up, c.axis))));
      point = add3(mid, scale3(perp, c.radius));
    }
    const p = maps[name]!(dot(point, v.right), dot(point, up));
    leader(sheet, p, c.text, k);
  });

  // Overall sizes: width and height on the front view, depth on the top view.
  if (box.front) {
    const fw = w(box.front) * scale;
    const fh = h(box.front) * scale;
    dimension(sheet, [frontAt[0], frontAt[1]], [frontAt[0] + fw, frontAt[1]], -8, w(box.front));
    dimension(
      sheet,
      [frontAt[0], frontAt[1]],
      [frontAt[0], frontAt[1] + fh],
      8,
      h(box.front),
      true,
    );
  }
  if (box.top)
    dimension(
      sheet,
      [topAt[0], topAt[1]],
      [topAt[0], topAt[1] + h(box.top) * scale],
      8,
      h(box.top),
      true,
    );
  return sheet;
}

const HATCH_GAP = 2.5;

const dot = (a: readonly number[], b: readonly number[]) =>
  a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const add3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale3 = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const norm3 = (a: V3): V3 => scale3(a, 1 / (Math.hypot(...a) || 1));
const cross3 = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/**
 * 45° hatch lines inside the closed outline given as segments (x1 y1 x2 y2,
 * sheet mm), filled even-odd so holes stay clear.
 */
export function hatch(edges: ArrayLike<number>, gap: number): { a: V2; b: V2 }[] {
  // Turn by -45° so the hatch runs along x, scan, then turn back.
  const c = Math.SQRT1_2;
  const into = (x: number, y: number): V2 => [c * (x + y), c * (y - x)];
  const back = (u: number, v: number): V2 => [c * (u - v), c * (u + v)];
  const segs: [V2, V2][] = [];
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i + 3 < edges.length; i += 4) {
    const a = into(edges[i]!, edges[i + 1]!);
    const b = into(edges[i + 2]!, edges[i + 3]!);
    segs.push([a, b]);
    lo = Math.min(lo, a[1], b[1]);
    hi = Math.max(hi, a[1], b[1]);
  }
  const out: { a: V2; b: V2 }[] = [];
  if (!segs.length) return out;
  for (let v = Math.ceil(lo / gap) * gap; v <= hi; v += gap) {
    const xs: number[] = [];
    for (const [a, b] of segs) {
      // Half-open in v so a shared end counts once.
      if (a[1] <= v === b[1] <= v) continue;
      xs.push(a[0] + ((v - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2)
      if (xs[k + 1]! - xs[k]! > 0.2) out.push({ a: back(xs[k]!, v), b: back(xs[k + 1]!, v) });
  }
  return out;
}

/** A chain line (long dash, short dash) for a cutting plane, with thick ends. */
function chainLine(sheet: Sheet, a: V2, b: V2) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const d: V2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const at = (t: number): V2 => [a[0] + d[0] * t, a[1] + d[1] * t];
  const end = Math.min(6, len / 4);
  sheet.lines.push({ a, b: at(end), kind: 'visible' }, { a: at(len - end), b, kind: 'visible' });
  for (let t = end + 1.5; t < len - end - 1.5; t += 12) {
    sheet.lines.push({ a: at(t), b: at(Math.min(t + 8, len - end - 1.5)), kind: 'thin' });
    if (t + 9.5 < len - end - 1.5)
      sheet.lines.push({ a: at(t + 9.5), b: at(t + 10), kind: 'thin' });
  }
}

/** A leader from `p` up and to the right, then the text on a short shoulder. */
function leader(sheet: Sheet, p: V2, label: string, k: number) {
  const rise = 8 + (k % 3) * 5;
  const knee: V2 = [p[0] + rise, p[1] + rise];
  const shoulder: V2 = [knee[0] + 3, knee[1]];
  const d: V2 = [Math.SQRT1_2, Math.SQRT1_2];
  sheet.lines.push(
    { a: p, b: knee, kind: 'thin' },
    { a: knee, b: shoulder, kind: 'thin' },
    // Arrowhead at the thread.
    { a: p, b: [p[0] + d[0] * 2.5 - d[1] * 0.8, p[1] + d[1] * 2.5 + d[0] * 0.8], kind: 'thin' },
    { a: p, b: [p[0] + d[0] * 2.5 + d[1] * 0.8, p[1] + d[1] * 2.5 - d[0] * 0.8], kind: 'thin' },
  );
  sheet.texts.push({
    at: [shoulder[0] + 1, shoulder[1] - 1.2],
    text: label,
    size: 3,
    anchor: 'start',
  });
}

/** A dimension between two sheet points: extension lines, arrows and the model size. */
function dimension(sheet: Sheet, a: V2, b: V2, offset: number, value: number, vertical = false) {
  const push = (p: V2, q: V2) => sheet.lines.push({ a: p, b: q, kind: 'thin' });
  // A negative offset puts the dimension below (or right of) the points.
  const side = Math.sign(offset) || 1;
  const n: V2 = vertical ? [-side, 0] : [0, side];
  offset = Math.abs(offset);
  const d: V2 = vertical ? [0, 1] : [1, 0];
  const pa: V2 = [a[0] + n[0] * offset, a[1] + n[1] * offset];
  const pb: V2 = [b[0] + n[0] * offset, b[1] + n[1] * offset];
  push([a[0] + n[0] * 1.5, a[1] + n[1] * 1.5], [pa[0] + n[0] * 2, pa[1] + n[1] * 2]);
  push([b[0] + n[0] * 1.5, b[1] + n[1] * 1.5], [pb[0] + n[0] * 2, pb[1] + n[1] * 2]);
  push(pa, pb);
  const arrow = (p: V2, dir: 1 | -1) => {
    const back: V2 = [p[0] + d[0] * 3 * dir, p[1] + d[1] * 3 * dir];
    push(p, [back[0] + n[0], back[1] + n[1]]);
    push(p, [back[0] - n[0], back[1] - n[1]]);
  };
  arrow(pa, 1);
  arrow(pb, -1);
  const label = Number(value.toFixed(2)).toString();
  const lift = side > 0 ? 1.5 : 4.5;
  const mid: V2 = [(pa[0] + pb[0]) / 2 + n[0] * lift, (pa[1] + pb[1]) / 2 + n[1] * lift];
  // Vertical sizes read from the side, so they sit left of the line, text level.
  if (vertical)
    sheet.texts.push({ at: [mid[0] - 1, mid[1] - 1.2], text: label, size: 3, anchor: 'end' });
  else sheet.texts.push({ at: mid, text: label, size: 3, anchor: 'middle' });
}

// ---- writers ----------------------------------------------------------------

const WIDTH: Record<LineKind, number> = { visible: 0.5, hidden: 0.35, thin: 0.18 };
const DASH = '3 1.5';
const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f = (n: number) => Number(n.toFixed(3)).toString();

/** The sheet as SVG, sized in mm. */
export function sheetToSvg(sheet: Sheet): string {
  const y = (v: number) => f(sheet.height - v);
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${f(sheet.width)}mm" height="${f(sheet.height)}mm" viewBox="0 0 ${f(sheet.width)} ${f(sheet.height)}">`,
    `<rect width="100%" height="100%" fill="#fff"/>`,
  ];
  for (const kind of ['thin', 'hidden', 'visible'] as const) {
    const d = sheet.lines
      .filter((l) => l.kind === kind)
      .map((l) => `M${f(l.a[0])} ${y(l.a[1])}L${f(l.b[0])} ${y(l.b[1])}`)
      .join('');
    if (d)
      out.push(
        `<path d="${d}" fill="none" stroke="#000" stroke-width="${WIDTH[kind]}" stroke-linecap="round"${kind === 'hidden' ? ` stroke-dasharray="${DASH}"` : ''}/>`,
      );
  }
  for (const t of sheet.texts)
    out.push(
      `<text x="${f(t.at[0])}" y="${y(t.at[1])}" font-family="Helvetica, Arial, sans-serif" font-size="${t.size}" text-anchor="${t.anchor}">${esc(t.text)}</text>`,
    );
  out.push('</svg>');
  return out.join('\n');
}

/** Width of Helvetica text, near enough to centre labels. */
const textWidth = (t: string, size: number) => t.length * size * 0.55;

/** The sheet as a one-page vector PDF. Text uses the built-in Helvetica. */
export function sheetToPdf(sheet: Sheet): Uint8Array {
  const pt = (mm: number) => f((mm * 72) / 25.4);
  const ops: string[] = ['1 J 1 j'];
  for (const kind of ['thin', 'hidden', 'visible'] as const) {
    const lines = sheet.lines.filter((l) => l.kind === kind);
    if (!lines.length) continue;
    ops.push(`${pt(WIDTH[kind])} w`, kind === 'hidden' ? `[${pt(3)} ${pt(1.5)}] 0 d` : '[] 0 d');
    for (const l of lines) ops.push(`${pt(l.a[0])} ${pt(l.a[1])} m ${pt(l.b[0])} ${pt(l.b[1])} l`);
    ops.push('S');
  }
  for (const t of sheet.texts) {
    const width = textWidth(t.text, t.size);
    const x =
      t.anchor === 'middle' ? t.at[0] - width / 2 : t.anchor === 'end' ? t.at[0] - width : t.at[0];
    const safe = toLatin1(t.text).replace(/([\\()])/g, '\\$1');
    ops.push(`BT /F1 ${pt(t.size)} Tf ${pt(x)} ${pt(t.at[1])} Td (${safe}) Tj ET`);
  }
  const content = ops.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pt(sheet.width)} ${pt(sheet.height)}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Every character is Latin-1 by now, one byte each.
  return Uint8Array.from(pdf, (c) => c.charCodeAt(0));
}

/** Keeps Latin-1 text as is and swaps the rest for close ASCII. */
function toLatin1(s: string) {
  return s.replace(/·/g, '\xb7').replace(/[^\x20-\xff]/g, '?');
}

/** The sheet as a DXF (R12, mm): layers VISIBLE, HIDDEN (dashed), THIN and TEXT. */
export function sheetToDxf(sheet: Sheet): string {
  const out: (string | number)[] = [];
  const g = (code: number, value: string | number) => out.push(code, value);
  g(0, 'SECTION');
  g(2, 'HEADER');
  g(9, '$ACADVER');
  g(1, 'AC1009');
  g(9, '$INSUNITS');
  g(70, 4);
  g(0, 'ENDSEC');
  g(0, 'SECTION');
  g(2, 'TABLES');
  g(0, 'TABLE');
  g(2, 'LTYPE');
  g(70, 2);
  for (const [name, dashes] of [
    ['CONTINUOUS', [] as number[]],
    ['DASHED', [3, -1.5]],
  ] as const) {
    g(0, 'LTYPE');
    g(2, name);
    g(70, 0);
    g(3, name === 'DASHED' ? '__ __ __' : 'Solid line');
    g(72, 65);
    g(73, dashes.length);
    g(
      40,
      dashes.reduce((a, b) => a + Math.abs(b), 0),
    );
    for (const d of dashes) g(49, d);
  }
  g(0, 'ENDTAB');
  g(0, 'TABLE');
  g(2, 'LAYER');
  g(70, 4);
  for (const [name, color, type] of [
    ['VISIBLE', 7, 'CONTINUOUS'],
    ['HIDDEN', 8, 'DASHED'],
    ['THIN', 7, 'CONTINUOUS'],
    ['TEXT', 7, 'CONTINUOUS'],
  ] as const) {
    g(0, 'LAYER');
    g(2, name);
    g(70, 0);
    g(62, color);
    g(6, type);
  }
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');
  g(0, 'SECTION');
  g(2, 'ENTITIES');
  for (const l of sheet.lines) {
    g(0, 'LINE');
    g(8, l.kind.toUpperCase());
    g(10, f(l.a[0]));
    g(20, f(l.a[1]));
    g(30, 0);
    g(11, f(l.b[0]));
    g(21, f(l.b[1]));
    g(31, 0);
  }
  for (const t of sheet.texts) {
    g(0, 'TEXT');
    g(8, 'TEXT');
    g(10, f(t.at[0]));
    g(20, f(t.at[1]));
    g(30, 0);
    g(40, t.size);
    g(1, t.text);
    if (t.anchor !== 'start') {
      g(72, t.anchor === 'middle' ? 1 : 2);
      g(11, f(t.at[0]));
      g(21, f(t.at[1]));
      g(31, 0);
    }
  }
  g(0, 'ENDSEC');
  g(0, 'EOF');
  return out.join('\n') + '\n';
}

// ---- from a document ---------------------------------------------------------

/**
 * The shape to draw: the part's body, or every part of an assembly where its
 * mates put it, joined with `compose`. `release` lists shapes made only for
 * the drawing, to free afterwards.
 */
export async function drawingShape(
  doc: SparrowDocument,
  rebuilder: Rebuilder,
  geometry: GeometryClient,
): Promise<{ shape: ShapeId; release: ShapeId[]; mesh?: MeshData } | null> {
  if (!doc.assembly) {
    const r = await rebuilder.rebuild(doc);
    return r.body ? { shape: r.body.shape, release: [], mesh: r.body.mesh } : null;
  }
  const asm = doc.assembly;
  const built = new Map<Id, { shape: ShapeId; mesh: MeshData }>();
  for (const c of asm.components) {
    const partDoc: SparrowDocument = { ...doc, part: c.part };
    delete partDoc.assembly;
    const r = await rebuilder.rebuild(partDoc);
    if (r.body) built.set(c.id, { shape: r.body.shape, mesh: r.body.mesh });
  }
  const meshOf = (instance: Id) => {
    const inst = asm.instances.find((i) => i.id === instance);
    return inst && built.get(inst.component)?.mesh;
  };
  const solved = solveMates(asm, (ref) => {
    const m = meshOf(ref.instance);
    return m ? faceFrame(m, ref.face) : null;
  });
  const parts = asm.instances.flatMap((inst) => {
    const b = built.get(inst.component);
    const p = solved.placements.get(inst.id)!;
    return b ? [{ shape: b.shape, position: p.position, rotation: p.rotation }] : [];
  });
  if (!parts.length) return null;
  const { shape } = await geometry.request({ op: 'compose', parts });
  return { shape, release: [shape] };
}

/** The four standard views of a shape. */
export async function projectViews(
  geometry: GeometryClient,
  shape: ShapeId,
): Promise<Record<ViewName, ViewLines>> {
  const names = Object.keys(VIEWS) as ViewName[];
  const lines = await Promise.all(
    names.map((n) =>
      geometry.request({ op: 'project', shape, toward: VIEWS[n].toward, right: VIEWS[n].right }),
    ),
  );
  return Object.fromEntries(names.map((n, i) => [n, lines[i]!])) as unknown as Record<
    ViewName,
    ViewLines
  >;
}

/**
 * The shape cut for a section: everything on the viewer's side of the plane
 * taken away. The caller releases the returned shape.
 */
export async function sectionShape(
  geometry: GeometryClient,
  shape: ShapeId,
  spec: SectionSpec,
): Promise<ShapeId> {
  const { bbox } = await geometry.request({ op: 'measure', shape });
  const size = Math.hypot(...bbox.max.map((v, i) => v - bbox.min[i]!)) + 10;
  const front = spec.view === 'front';
  // Front: XZ plane (u = X, v = Z, normal -Y); right: YZ plane (u = Y, v = Z, normal +X).
  const u = front ? 0 : 1;
  const lo: V2 = [bbox.min[u]! - 5, bbox.min[2] - 5];
  const hi: V2 = [bbox.max[u]! + 5, bbox.max[2] + 5];
  const { shape: tool } = await geometry.request({
    op: 'extrude',
    profile: {
      kind: 'polygon',
      plane: front ? 'XZ' : 'YZ',
      // XZ's normal is -Y, so y = at sits at offset -at.
      offset: front ? -spec.at : spec.at,
      points: [lo, [hi[0], lo[1]], hi, [lo[0], hi[1]]],
    },
    depth: size,
    direction: 'one',
  });
  try {
    const { shape: cut } = await geometry.request({ op: 'cut', shape, tools: [tool] });
    return cut;
  } finally {
    await geometry.request({ op: 'release', shapes: [tool] });
  }
}

/**
 * Where a section plane meets the mesh, as segments in the view's own
 * coordinates, ready to hatch.
 */
export function sectionOutline(mesh: MeshData, spec: SectionSpec): number[] {
  const v = VIEWS[spec.view];
  const up = cross3(v.toward, v.right);
  const k = spec.view === 'front' ? 1 : 0;
  const P = mesh.positions;
  const I = mesh.indices;
  const out: number[] = [];
  const pt = (i: number): V3 => [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!];
  // Nudge points that sit on the plane, so each edge is clearly on one side.
  const side = (p: V3) => p[k] - spec.at || 1e-9;
  for (let t = 0; t < I.length; t += 3) {
    const tri = [pt(I[t]!), pt(I[t + 1]!), pt(I[t + 2]!)];
    const d = tri.map(side);
    const hits: V3[] = [];
    for (let e = 0; e < 3; e++) {
      const a = tri[e]!;
      const b = tri[(e + 1) % 3]!;
      const da = d[e]!;
      const db = d[(e + 1) % 3]!;
      if (da > 0 === db > 0) continue;
      const s = da / (da - db);
      hits.push(add3(a, scale3(sub3(b, a), s)));
    }
    if (hits.length === 2)
      out.push(
        dot(hits[0]!, v.right),
        dot(hits[0]!, up),
        dot(hits[1]!, v.right),
        dot(hits[1]!, up),
      );
  }
  return out;
}

/**
 * The four views, with one of them made a section when asked. A section with
 * no `at` cuts through the middle. Comes back with the plane used and how far
 * the part reaches across it, for a control to offer.
 */
export async function drawingViews(
  geometry: GeometryClient,
  shape: ShapeId,
  section?: { view: SectionSpec['view']; at?: number },
): Promise<{
  views: Record<ViewName, ViewLines>;
  section?: SectionSpec;
  span?: V2;
}> {
  const views = await projectViews(geometry, shape);
  if (!section) return { views };
  const { bbox } = await geometry.request({ op: 'measure', shape });
  const k = section.view === 'front' ? 1 : 0;
  const span: V2 = [bbox.min[k]!, bbox.max[k]!];
  const spec: SectionSpec = { view: section.view, at: section.at ?? (span[0] + span[1]) / 2 };
  const cut = await sectionShape(geometry, shape, spec);
  try {
    const v = VIEWS[spec.view];
    const lines = await geometry.request({
      op: 'project',
      shape: cut,
      toward: v.toward,
      right: v.right,
    });
    const mesh = await geometry.request({ op: 'tessellate', shape });
    views[spec.view] = { ...lines, cut: sectionOutline(mesh, spec) };
  } finally {
    await geometry.request({ op: 'release', shapes: [cut] });
  }
  return { views, section: spec, span };
}
