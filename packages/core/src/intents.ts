import { applyCommand, type Command } from './commands.js';
import { cut, extrude, fillet } from './factory.js';
import { sketchesOf, type SketchFeature, type SparrowDocument } from './model.js';
import { pointOf } from './sketch/model.js';
import { sketchRegions } from './sketch/profile.js';

/**
 * Intent cards: a few ready ways to turn a fresh sketch into a solid, each
 * with real numbers taken from the sketch, so a learner picks one instead of
 * guessing settings. Each card is plain commands, so it previews and undoes
 * like any other edit.
 */
export interface Intent {
  id: string;
  title: string;
  /** What it makes, with sizes. */
  blurb: string;
  commands: Command[];
}

/** Rounds to a size a person would type. */
const nice = (v: number) => (v >= 10 ? Math.round(v) : Math.max(0.5, Math.round(v * 2) / 2));
const mm = (v: number) => `${Number(v.toFixed(1))} mm`;

/** Width and height of a sketch's drawn curves, and whether it is one circle. */
export function sketchSize(f: SketchFeature): { w: number; h: number; round: boolean } | null {
  const s = f.sketch;
  const xs: number[] = [];
  const ys: number[] = [];
  const curves = s.geometry.filter((g) => g.kind !== 'point' && !g.construction);
  for (const g of curves) {
    if (g.kind === 'circle') {
      const c = pointOf(s, g.center);
      if (!c) continue;
      xs.push(c.x - g.radius, c.x + g.radius);
      ys.push(c.y - g.radius, c.y + g.radius);
    } else {
      const ids =
        g.kind === 'line' ? [g.a, g.b] : g.kind === 'arc' ? [g.start, g.end, g.center] : [];
      for (const id of ids) {
        const p = pointOf(s, id);
        if (p) (xs.push(p.x), ys.push(p.y));
      }
    }
  }
  if (!xs.length) return null;
  return {
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
    round: curves.length === 1 && curves[0]!.kind === 'circle',
  };
}

/**
 * Two or three ways to build on a sketch nothing uses yet. Empty when the
 * sketch has no closed outline or something already builds on it.
 * `bodySize` is the longest side of the solid so far, if there is one.
 */
export function intentsFor(doc: SparrowDocument, sketchId: string, bodySize?: number): Intent[] {
  const f = doc.part.features.find((x) => x.id === sketchId);
  if (!f || f.type !== 'sketch' || f.suppressed) return [];
  if (doc.part.features.some((x) => sketchesOf(x).includes(f.id))) return [];
  if (!sketchRegions(f.sketch, f.plane).regions.length) return [];
  const size = sketchSize(f);
  if (!size) return [];
  const small = Math.min(size.w, size.h);
  const big = Math.max(size.w, size.h);

  // Builds one card's commands on a working copy, so names and sizes line up.
  const card = (
    id: string,
    title: string,
    blurb: string,
    steps: ((d: SparrowDocument) => Command)[],
  ): Intent => {
    let d = doc;
    const commands: Command[] = [];
    for (const step of steps) {
      const c = step(d);
      d = applyCommand(d, c).doc;
      commands.push(c);
    }
    return { id, title, blurb, commands };
  };
  const ext = (depth: number) => (d: SparrowDocument) =>
    ({ type: 'feature.add', feature: extrude(d, f, depth) }) as Command;
  const round = (r: number) => (d: SparrowDocument) =>
    ({ type: 'feature.add', feature: fillet(d, r) }) as Command;
  const dims = (depth: number) =>
    size.round
      ? `⌀${mm(size.w)}, ${mm(depth)} tall`
      : `${mm(size.w)} × ${mm(size.h)} × ${mm(depth)}`;

  if (bodySize === undefined) {
    if (size.round) {
      const tall = nice(Math.min(2 * size.w, 200));
      const thin = nice(Math.max(2, size.w / 8));
      const r = nice(Math.min(thin * 0.4, 2));
      return [
        card('peg', 'Peg', dims(tall), [ext(tall)]),
        card('disc', 'Disc', dims(thin), [ext(thin)]),
        card('coin', 'Soft-edged disc', `${dims(thin)}, ${mm(r)} round edges`, [
          ext(thin),
          round(r),
        ]),
      ];
    }
    const block = nice(Math.max(1, small / 2));
    const plate = nice(Math.max(2, Math.min(5, small / 10)));
    const r = nice(Math.min(2, block * 0.25));
    return [
      card('block', 'Block', dims(block), [ext(block)]),
      card('plate', 'Plate', dims(plate), [ext(plate)]),
      card('soft', 'Soft-edged block', `${dims(block)}, ${mm(r)} round edges`, [
        ext(block),
        round(r),
      ]),
    ];
  }

  // On a solid: cut into it, or build up from it.
  const through = nice(2 * Math.max(bodySize, big));
  const into = (f.offset ?? 0) > 0 ? 'reverse' : 'one';
  const pocket = nice(Math.max(1, Math.min(5, bodySize / 4)));
  const boss = nice(Math.max(2, small / 2));
  return [
    card('through', size.round ? 'Hole through' : 'Cut through', 'All the way through the part', [
      (d) => ({ type: 'feature.add', feature: { ...cut(d, f, through), direction: 'symmetric' } }),
    ]),
    card('pocket', 'Pocket', `${mm(pocket)} deep`, [
      (d) => ({ type: 'feature.add', feature: { ...cut(d, f, pocket), direction: into } }),
    ]),
    card('boss', size.round ? 'Post' : 'Raised pad', `${mm(boss)} out from the part`, [
      (d) => ({
        type: 'feature.add',
        feature: { ...extrude(d, f, boss), direction: into === 'reverse' ? 'one' : 'reverse' },
      }),
    ]),
  ];
}
