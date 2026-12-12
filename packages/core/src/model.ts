import type { ExtrudeDirection, PlaneId } from '@sparrowcad/protocol';

/**
 * The document model. The feature history is the source of truth; geometry
 * is a cache rebuilt from it. Everything here is plain JSON so it can be
 * saved, diffed, sent to agents and replayed.
 */

export const DOCUMENT_SCHEMA = 1;

export type Id = string;

export interface SparrowDocument {
  schema: number;
  id: Id;
  name: string;
  units: 'mm';
  part: Part;
}

export interface Part {
  id: Id;
  name: string;
  features: Feature[];
  /**
   * Rollback bar position: how many features are active. null means the bar
   * sits at the end and every feature is active.
   */
  rollback: number | null;
}

interface FeatureBase {
  id: Id;
  name: string;
  suppressed?: boolean;
}

/** A rectangle on a sketch plane, placed by its first corner. */
export interface RectangleEntity {
  kind: 'rectangle';
  id: Id;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SketchEntity = RectangleEntity;

export interface SketchFeature extends FeatureBase {
  type: 'sketch';
  plane: PlaneId;
  entities: SketchEntity[];
}

export interface ExtrudeFeature extends FeatureBase {
  type: 'extrude';
  /** The sketch whose profile is extruded. */
  sketch: Id;
  depth: number;
  direction: ExtrudeDirection;
}

export interface FilletFeature extends FeatureBase {
  type: 'fillet';
  radius: number;
  edges: { kind: 'all' };
}

export type Feature = SketchFeature | ExtrudeFeature | FilletFeature;
export type FeatureType = Feature['type'];

/** Parameters an edit command may change, per feature type. */
export type FeatureParams<T extends FeatureType> = T extends 'sketch'
  ? { plane?: PlaneId; width?: number; height?: number; x?: number; y?: number }
  : T extends 'extrude'
    ? { depth?: number; direction?: ExtrudeDirection }
    : T extends 'fillet'
      ? { radius?: number }
      : never;

export function newId(): Id {
  return globalThis.crypto.randomUUID();
}

export function createDocument(name = 'Part 1'): SparrowDocument {
  return {
    schema: DOCUMENT_SCHEMA,
    id: newId(),
    name,
    units: 'mm',
    part: { id: newId(), name, features: [], rollback: null },
  };
}

/** Features in front of the rollback bar, in order. */
export function activeFeatures(part: Part): Feature[] {
  return part.rollback === null ? part.features : part.features.slice(0, part.rollback);
}

export function findFeature(doc: SparrowDocument, id: Id): Feature | undefined {
  return doc.part.features.find((f) => f.id === id);
}

/** Next free default name such as "Sketch 2". */
export function nextName(doc: SparrowDocument, type: FeatureType): string {
  const base = { sketch: 'Sketch', extrude: 'Extrude', fillet: 'Fillet' }[type];
  const taken = new Set(doc.part.features.map((f) => f.name));
  for (let i = 1; ; i++) if (!taken.has(`${base} ${i}`)) return `${base} ${i}`;
}
