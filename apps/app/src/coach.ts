import type { Feature, FeatureStatus, SketchFeature } from '@sparrowcad/core';

/** One tip of the starter tour: a control to ring, and what to do with it. */
export interface CoachTip {
  /** The control's data-ui-id. */
  target: string;
  text: string;
  /** The closing tip. */
  last?: boolean;
}

export interface TourState {
  features: readonly Feature[];
  /** The sketch being drawn, if any. */
  sketching: SketchFeature | null;
  /** The feature whose settings are open, if any. */
  selected: Feature | null;
  /** Edges or faces are being picked in the view. */
  picking: boolean;
  status: ReadonlyMap<string, FeatureStatus> | undefined;
  /** There is a sketch no feature uses yet. */
  canExtrude: boolean;
  hasBody: boolean;
}

export const DONE_HINT = 'Happy with it? Press Done';

/**
 * The starter tour: sketch, extrude, round the edges, then where to go next.
 * It reads the part, so every state on the way has a next step and any route
 * through the tools counts.
 */
export function tourStep(s: TourState): CoachTip | null {
  if (s.sketching)
    return s.sketching.sketch.geometry.length
      ? { target: 'sketch.done', text: 'Done? Finish the sketch' }
      : { target: 'sketch.tool.rect', text: 'Pick Rectangle, then click two corners' };
  if (s.features.length === 0)
    return { target: 'toolbar.sketch', text: 'Start here: draw a sketch' };

  const failed = (f: Feature) => s.status?.get(f.id)?.state === 'error';
  // Settings are open: finish with them before moving on.
  if (s.selected && s.selected.type !== 'sketch') {
    if (s.picking)
      return { target: 'properties.donePick', text: 'Click the ones you want, then press Done' };
    if (failed(s.selected))
      return { target: 'properties.error', text: 'That did not fit. Fix it or try a smaller size' };
    if (s.selected.type === 'extrude')
      return { target: 'properties.done', text: 'Set the depth, then press Done' };
    if (s.selected.type === 'fillet')
      return { target: 'properties.done', text: 'Set the radius, then press Done' };
    return { target: 'properties.done', text: DONE_HINT };
  }

  const broken = s.features.find(failed);
  if (broken)
    return { target: `tree.feature:${broken.name}`, text: 'This step needs fixing. Click it' };
  if (!s.hasBody)
    return s.canExtrude ? { target: 'toolbar.extrude', text: 'Extrude it into 3D' } : null;
  if (!s.features.some((f) => f.type === 'fillet'))
    return { target: 'toolbar.fillet', text: 'Round the edges' };
  return {
    target: 'header.skills',
    text: "That's your first part! Pick what to make next",
    last: true,
  };
}
