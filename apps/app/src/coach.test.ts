import { describe, expect, it } from 'vitest';
import {
  addRectangle,
  createDocument,
  extrude,
  fillet,
  sketch,
  type Feature,
  type FeatureStatus,
} from '@sparrowcad/core';
import { tourStep, type TourState } from './coach';

const doc = createDocument('Part');
const empty = sketch(doc, 'XY');
const drawn = { ...empty, sketch: addRectangle(empty.sketch, 0, 0, 20, 10).sketch };
const solid = extrude(doc, drawn);
const round = fillet(doc);

const at = (features: Feature[], more: Partial<TourState> = {}) =>
  tourStep({
    features,
    sketching: null,
    selected: null,
    picking: false,
    status: undefined,
    canExtrude: features.length === 1,
    hasBody: features.length > 1,
    ...more,
  })?.target;

describe('starter tour', () => {
  it('has a next step all the way through', () => {
    expect(at([])).toBe('toolbar.sketch');
    expect(at([empty], { sketching: empty })).toBe('sketch.tool.rect');
    expect(at([drawn], { sketching: drawn })).toBe('sketch.done');
    expect(at([drawn], { selected: drawn })).toBe('toolbar.extrude');
    expect(at([drawn, solid], { selected: solid })).toBe('properties.done');
    expect(at([drawn, solid])).toBe('toolbar.fillet');
    expect(at([drawn, solid, round], { selected: round })).toBe('properties.done');
    expect(at([drawn, solid, round])).toBe('header.skills');
  });

  it('points at a step that failed, open or closed', () => {
    const status = new Map<string, FeatureStatus>([
      [round.id, { state: 'error', message: 'Too big' } as FeatureStatus],
    ]);
    const all = [drawn, solid, round];
    expect(at(all, { selected: round, status })).toBe('properties.error');
    expect(at(all, { status })).toBe(`tree.feature:${round.name}`);
  });

  it('points at the pick buttons while picking', () => {
    expect(at([drawn, solid, round], { selected: round, picking: true })).toBe(
      'properties.donePick',
    );
  });
});
