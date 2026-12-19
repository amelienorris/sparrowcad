import {
  newId,
  nextName,
  type ChamferFeature,
  type CutFeature,
  type ExtrudeFeature,
  type RevolveFeature,
  type LoftFeature,
  type SweepFeature,
  type SheetFeature,
  type DeleteBodyFeature,
  type MirrorPartFeature,
  type OffsetFeature,
  type AlignFeature,
  type ShellFeature,
  type DraftFeature,
  type ThreadFeature,
  type BulgeFeature,
  type ImportFeature,
  type HoleFeature,
  type PatternFeature,
  type MirrorFeature,
  type Feature,
  type FilletFeature,
  type SketchFeature,
  type SparrowDocument,
} from './model.js';
import type { PlaneId } from '@sparrowcad/protocol';
import { addConstraint, addRectangle } from './sketch/edit.js';
import { emptySketch } from './sketch/model.js';

/** An empty sketch, ready for drawing. */
export function sketch(doc: SparrowDocument, plane: PlaneId = 'XY'): SketchFeature {
  return {
    id: newId(),
    type: 'sketch',
    name: nextName(doc, 'sketch'),
    plane,
    sketch: emptySketch(),
  };
}

/** A centred, dimensioned rectangle, so a first click makes something. */
export function rectangleSketch(
  doc: SparrowDocument,
  plane: PlaneId = 'XY',
  width = 40,
  height = 20,
): SketchFeature {
  const f = sketch(doc, plane);
  const r = addRectangle(f.sketch, -width / 2, -height / 2, width / 2, height / 2);
  const [, , , , bottom, right] = r.ids;
  let s = addConstraint(r.sketch, { kind: 'length', line: bottom!, value: width }).sketch;
  s = addConstraint(s, { kind: 'length', line: right!, value: height }).sketch;
  return { ...f, sketch: s };
}

export function extrude(doc: SparrowDocument, sketch: SketchFeature, depth = 10): ExtrudeFeature {
  return {
    id: newId(),
    type: 'extrude',
    name: nextName(doc, 'extrude'),
    sketch: sketch.id,
    depth,
    direction: 'one',
  };
}

export function cut(doc: SparrowDocument, sketch: SketchFeature, depth = 10): CutFeature {
  return {
    id: newId(),
    type: 'cut',
    name: nextName(doc, 'cut'),
    sketch: sketch.id,
    depth,
    direction: 'one',
  };
}

/**
 * A size that suits every edge: after a shell, edges on its thin walls only
 * take a radius well under the wall, so the default shrinks to fit them.
 */
function edgeSize(doc: SparrowDocument, usual: number): number {
  const walls = doc.part.features
    .filter((f): f is ShellFeature => f.type === 'shell' && !f.suppressed)
    .map((f) => f.thickness);
  if (!walls.length) return usual;
  const fit = Math.min(...walls) * 0.4;
  return fit >= usual ? usual : Math.max(0.1, Math.floor(fit * 10) / 10);
}

export function fillet(doc: SparrowDocument, radius = edgeSize(doc, 2)): FilletFeature {
  return {
    id: newId(),
    type: 'fillet',
    name: nextName(doc, 'fillet'),
    radius,
    edges: { kind: 'all' },
  };
}

export function chamfer(doc: SparrowDocument, distance = edgeSize(doc, 1)): ChamferFeature {
  return {
    id: newId(),
    type: 'chamfer',
    name: nextName(doc, 'chamfer'),
    distance,
    edges: { kind: 'all' },
  };
}

/** A full turn round the sketch's first construction line, or its vertical axis. */
export function revolve(doc: SparrowDocument, sketch: SketchFeature, angle = 360): RevolveFeature {
  const line = sketch.sketch.geometry.find((g) => g.kind === 'line' && g.construction);
  return {
    id: newId(),
    type: 'revolve',
    name: nextName(doc, 'revolve'),
    sketch: sketch.id,
    axis: line ? { kind: 'line', line: line.id } : { kind: 'vertical' },
    angle,
  };
}

/** A smooth loft through sketches, in the order given. */
export function loft(doc: SparrowDocument, sketches: SketchFeature[]): LoftFeature {
  return {
    id: newId(),
    type: 'loft',
    name: nextName(doc, 'loft'),
    sketches: sketches.map((s) => s.id),
    ruled: false,
  };
}

/** Moves an outline sketch along a path sketch. */
export function sweep(
  doc: SparrowDocument,
  outline: SketchFeature,
  path: SketchFeature,
): SweepFeature {
  return {
    id: newId(),
    type: 'sweep',
    name: nextName(doc, 'sweep'),
    sketch: outline.id,
    path: path.id,
  };
}

/** Sheet metal from a side-view sketch: 1.5 mm sheet, 40 mm wide. */
export function sheet(doc: SparrowDocument, side: SketchFeature): SheetFeature {
  return {
    id: newId(),
    type: 'sheet',
    name: nextName(doc, 'sheet'),
    sketch: side.id,
    thickness: 1.5,
    radius: 1.5,
    width: 40,
    kFactor: 0.44,
    flip: false,
  };
}

/** Takes the body `body` (a `BodyInfo.id`) out of the part. */
export function deleteBody(doc: SparrowDocument, body: string): DeleteBodyFeature {
  return { id: newId(), type: 'deleteBody', name: nextName(doc, 'deleteBody'), body };
}

/** Moves faces 1 mm out of the material; faces still to pick. */
export function offsetFace(doc: SparrowDocument, distance = 1): OffsetFeature {
  return { id: newId(), type: 'offset', name: nextName(doc, 'offset'), distance, faces: [] };
}

/** Lines a face up with another; both faces still to pick. */
export function alignFace(doc: SparrowDocument, to: AlignFeature['to'] = 'parallel'): AlignFeature {
  return {
    id: newId(),
    type: 'align',
    name: nextName(doc, 'align'),
    to,
    reference: 'face',
    faces: [],
  };
}

/** Turns the part into its opposite hand across `plane`. */
export function mirrorPart(doc: SparrowDocument, plane: PlaneId = 'YZ'): MirrorPartFeature {
  return { id: newId(), type: 'mirrorPart', name: nextName(doc, 'mirrorPart'), plane };
}

export function shell(doc: SparrowDocument, thickness = 1): ShellFeature {
  return { id: newId(), type: 'shell', name: nextName(doc, 'shell'), thickness, faces: [] };
}

/** An M8-coarse 1.25 mm pitch thread, faces still to pick. */
export function thread(doc: SparrowDocument, pitch = 1.25): ThreadFeature {
  return { id: newId(), type: 'thread', name: nextName(doc, 'thread'), pitch, faces: [] };
}

/** A STEP file as a base body, named after the file. */
export function importStep(
  doc: SparrowDocument,
  file: string,
  step: string,
  up: ImportFeature['up'] = 'Z',
): ImportFeature {
  const name = file.replace(/\.(step|stp)$/i, '').trim() || nextName(doc, 'import');
  return { id: newId(), type: 'import', name, file, step, up };
}

/** A 5 mm bulge, faces still to pick. */
export function bulge(doc: SparrowDocument, height = 5): BulgeFeature {
  return { id: newId(), type: 'bulge', name: nextName(doc, 'bulge'), height, faces: [] };
}

/** A 3° draft away from the top plane, faces still to pick. */
export function draft(doc: SparrowDocument, angle = 3): DraftFeature {
  return {
    id: newId(),
    type: 'draft',
    name: nextName(doc, 'draft'),
    angle,
    plane: 'XY',
    offset: 0,
    faces: [],
  };
}

/** A 5 mm through hole at each lone point of the sketch, with M5-sized head recesses ready. */
export function hole(doc: SparrowDocument, sketch: SketchFeature): HoleFeature {
  return {
    id: newId(),
    type: 'hole',
    name: nextName(doc, 'hole'),
    sketch: sketch.id,
    kind: 'simple',
    diameter: 5.5,
    depth: 10,
    through: true,
    flip: false,
    counterbore: { diameter: 10, depth: 5.5 },
    countersink: { diameter: 11, angle: 90 },
  };
}

/** A hole on points picked on the body, drilled square to `plane`; points still to pick. */
export function holeOnPoints(doc: SparrowDocument, plane: PlaneId = 'XY'): HoleFeature {
  const { sketch: _sketch, ...rest } = hole(doc, { id: '' } as SketchFeature);
  return { ...rest, at: { plane, points: [] } };
}

/** Three in a row, 20 mm apart along the sketch's horizontal axis. */
export function pattern(doc: SparrowDocument, seeds: Feature[]): PatternFeature {
  return {
    id: newId(),
    type: 'pattern',
    name: nextName(doc, 'pattern'),
    features: seeds.map((f) => f.id),
    kind: 'linear',
    count: 3,
    spacing: 20,
    direction: 0,
    angle: 360,
  };
}

/** A copy reflected across the sketch's vertical axis. */
export function mirror(doc: SparrowDocument, seeds: Feature[]): MirrorFeature {
  return {
    id: newId(),
    type: 'mirror',
    name: nextName(doc, 'mirror'),
    features: seeds.map((f) => f.id),
    across: 'vertical',
  };
}
