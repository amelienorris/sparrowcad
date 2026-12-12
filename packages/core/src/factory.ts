import {
  newId,
  nextName,
  type ExtrudeFeature,
  type FilletFeature,
  type SketchFeature,
  type SparrowDocument,
} from './model.js';
import type { PlaneId } from '@sparrowcad/protocol';

/** Default features with sensible starting sizes, so a first click makes something. */
export function rectangleSketch(
  doc: SparrowDocument,
  plane: PlaneId = 'XY',
  width = 40,
  height = 20,
): SketchFeature {
  return {
    id: newId(),
    type: 'sketch',
    name: nextName(doc, 'sketch'),
    plane,
    entities: [{ kind: 'rectangle', id: newId(), x: -width / 2, y: -height / 2, width, height }],
  };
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

export function fillet(doc: SparrowDocument, radius = 2): FilletFeature {
  return {
    id: newId(),
    type: 'fillet',
    name: nextName(doc, 'fillet'),
    radius,
    edges: { kind: 'all' },
  };
}
