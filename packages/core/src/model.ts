import type { PointRef } from './points.js';
import type { EdgeSelector, ExtrudeDirection, ImportUp, PlaneId } from '@sparrowcad/protocol';
import type { Sketch, SketchId } from './sketch/model.js';
import { createAssemblyData, type Assembly } from './assembly.js';
import type { Branches } from './branches.js';
import type { PartProperties } from './properties.js';
import type { SheetSize } from './drawing.js';

/**
 * The document model. The feature history is the source of truth; geometry
 * is a cache rebuilt from it. Everything here is plain JSON so it can be
 * saved, diffed, sent to agents and replayed.
 */

export const DOCUMENT_SCHEMA = 2;

export type Id = string;

export interface SparrowDocument {
  schema: number;
  id: Id;
  name: string;
  units: 'mm';
  part: Part;
  /**
   * Present when the document is an assembly. Its parts live in the
   * assembly's components; `part` then stays empty.
   */
  assembly?: Assembly;
  /** Other versions of the part's history. Left out until a branch is made. */
  branches?: Branches;
  /** How the document's drawing is set up. Left out until it is first drawn. */
  drawing?: DrawingSettings;
}

/** Saved with the document, so its drawing opens the same way each time. */
export interface DrawingSettings {
  size: SheetSize;
  /** The variant to draw; left out to draw the part as it is. */
  variant?: string;
  /** A section through the front or right view; `at` left out cuts through the middle. */
  section?: { view: 'front' | 'right'; at?: number };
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
  /** Named values that settings and dimensions can use. Left out when there are none. */
  variables?: Variable[];
  /**
   * Named sets of variable values, such as Small and Large. Left out when
   * there are none.
   */
  variants?: Variant[];
  /** The variant the variables were last set from, if any. */
  variant?: string;
  /** Part number, description and material. Left out when none are set. */
  properties?: PartProperties;
  /** Tree folders. Left out when there are none. */
  folders?: Folder[];
  /** Review notes pinned to features. Left out when there are none. */
  comments?: FeatureComment[];
}

/** A note pinned to a feature, and optionally to one of its faces by generated name. */
export interface FeatureComment {
  id: Id;
  feature: Id;
  face?: string;
  text: string;
  /** The name the writer chose to sign with, if any. */
  author?: string;
  /** ISO time it was written. */
  at: string;
  resolved?: boolean;
}

/** A named set of variable values: one size or version of the part. */
export interface Variant {
  name: string;
  /** Expressions by variable name. Variables left out keep their value. */
  values: Record<string, string>;
}

/** A named value: a number, or an expression over other variables. */
export interface Variable {
  name: string;
  expr: string;
}

interface FeatureBase {
  id: Id;
  name: string;
  suppressed?: boolean;
  /**
   * Settings that follow an expression, by key: "depth", "counterbore.depth",
   * or "dim:<constraint id>" for a sketch dimension. The stored number is
   * kept in line by settle().
   */
  bindings?: Record<string, string>;
  /** The tree folder it sits in, by id. Folders only group; they change no geometry. */
  folder?: Id;
}

/** A named group of features in the tree. */
export interface Folder {
  id: Id;
  name: string;
}

export interface SketchFeature extends FeatureBase {
  type: 'sketch';
  plane: PlaneId;
  /** mm along the plane normal, so a sketch can sit on top of a part. 0 when left out. */
  offset?: number;
  sketch: Sketch;
}

export interface ExtrudeFeature extends FeatureBase {
  type: 'extrude';
  /** The sketch whose profile is extruded. */
  sketch: Id;
  depth: number;
  direction: ExtrudeDirection;
  /** false: a new body of its own instead of joining the part. Left out means true. */
  merge?: boolean;
  /** mm the solid shrinks by all round, so it stops just short of what it would only touch. */
  gap?: number;
}

/** Removes material: the sketch's profile, extruded, is cut out of the body. */
export interface CutFeature extends FeatureBase {
  type: 'cut';
  /** The sketch whose profile is cut. */
  sketch: Id;
  depth: number;
  direction: ExtrudeDirection;
  /** Keep what the cut takes off as a body of its own, like a lid cut from a box. */
  keep?: boolean;
  /** mm the cut grows by all round, so it leaves no wall of zero thickness. */
  gap?: number;
}

export interface FilletFeature extends FeatureBase {
  type: 'fillet';
  radius: number;
  /** Every edge, or edges by generated name (never by index). */
  edges: EdgeSelector;
}

/**
 * The line a revolve turns round: the sketch's own horizontal or vertical
 * axis through its origin, or a line drawn in the sketch (usually construction).
 */
export type RevolveAxis =
  | { kind: 'horizontal' }
  | { kind: 'vertical' }
  | { kind: 'line'; line: SketchId }
  | { kind: 'datum'; axis: DatumAxis };

/** The part's own X, Y and Z axes, through the origin. Z is up. */
export type DatumAxis = 'X' | 'Y' | 'Z';

export const DATUM_DIRECTIONS: Record<DatumAxis, readonly [number, number, number]> = {
  X: [1, 0, 0],
  Y: [0, 1, 0],
  Z: [0, 0, 1],
};

/** Adds material by turning the sketch's profile round an axis. */
export interface RevolveFeature extends FeatureBase {
  type: 'revolve';
  sketch: Id;
  axis: RevolveAxis;
  /** Degrees, more than 0 and at most 360. */
  angle: number;
  /** false: a new body of its own instead of joining the part. Left out means true. */
  merge?: boolean;
}

/** Bevels edges by an equal setback on both faces. */
export interface ChamferFeature extends FeatureBase {
  type: 'chamfer';
  distance: number;
  /** Every edge, or edges by generated name (never by index). */
  edges: EdgeSelector;
}

/** Hollows the body, leaving the named faces open. */
export interface ShellFeature extends FeatureBase {
  type: 'shell';
  /** Wall thickness, measured inward. */
  thickness: number;
  /** Faces to leave open, by generated name (never by index). Empty until picked. */
  faces: string[];
}

/**
 * Tilts picked faces so the part pulls out of a mould: away from a standard
 * plane, along its normal. Each face keeps its size where it crosses the
 * plane moved `offset` mm along the normal.
 */
export interface DraftFeature extends FeatureBase {
  type: 'draft';
  /** Degrees. Positive narrows the part along the pull, negative widens it. */
  angle: number;
  /** The neutral plane; the pull goes along its normal. */
  plane: PlaneId;
  offset: number;
  /** Faces to tilt, by generated name (never by index). Empty until picked. */
  faces: string[];
}

/** Cuts ISO metric threads into picked round faces: shafts outside, bores inside. */
export interface ThreadFeature extends FeatureBase {
  type: 'thread';
  /** mm per turn. */
  pitch: number;
  /** Round faces to thread, by generated name (never by index). Empty until picked. */
  faces: string[];
  /** A 45° chamfer at each open end so the thread starts easily, as printed threads need. */
  leadIn?: boolean;
  /** The standard size the pitch was set from, such as "M5" or "1/4-20 UNC". */
  size?: string;
}

/**
 * Swaps picked flat faces for smooth curved ones through the same edges: a
 * pillow top, a domed lid, a dished seat. The middle of each face moves
 * `height` mm out of the part; negative dips in.
 */
export interface BulgeFeature extends FeatureBase {
  type: 'bulge';
  /** mm at the middle of the face, out of the part; negative dips in. */
  height: number;
  /** Flat faces to bulge, by generated name (never by index). Empty until picked. */
  faces: string[];
}

/**
 * A solid read from a STEP file, as a base body to build on. The file's text
 * is kept in the part, so the part rebuilds anywhere without the file. Its
 * faces are named `<id>/face:<n>` in the file's order.
 */
export interface ImportFeature extends FeatureBase {
  type: 'import';
  /** The file's name, as it was picked. */
  file: string;
  /** The STEP file's text. */
  step: string;
  /** Which of the file's axes points up here; Z leaves it as it is. */
  up: ImportUp;
}

export type HoleKind = 'simple' | 'counterbore' | 'countersink';

/**
 * Round holes square to a sketch, one at each lone point in it. A hole drawn
 * on a face starts at that face. Drawn anywhere else, it starts at the part's
 * near side, coming from the sketch's front, or from its back when flipped.
 */
export interface HoleFeature extends FeatureBase {
  type: 'hole';
  /** The sketch whose lone points mark the hole centers. Unset when `at` is set. */
  sketch?: Id;
  /**
   * Hole centers picked on the body instead of a sketch: corners and edge
   * middles, drilled square to `plane`. Points are empty until picked.
   */
  at?: { plane: PlaneId; points: PointRef[] };
  kind: HoleKind;
  diameter: number;
  depth: number;
  /** Go all the way through; depth is then ignored. */
  through: boolean;
  flip: boolean;
  counterbore: { diameter: number; depth: number };
  countersink: { diameter: number; angle: number };
  /** The standard screw size the hole was set from, such as "M5" or "1/4-20 UNC". */
  size?: string;
  /** Sized for the screw to pass through, or for tapping its thread. */
  fit?: 'clearance' | 'tap';
}

/**
 * Repeats sketch-based features (extrude, cut, hole) by moving their sketches:
 * in a row, or round the sketch origin. Copies are counted with the original.
 */
export interface PatternFeature extends FeatureBase {
  type: 'pattern';
  /** The features to repeat, in tree order. */
  features: Id[];
  kind: 'linear' | 'circular';
  /** How many in all, the original included. At least 2. */
  count: number;
  /** Linear: mm between copies. */
  spacing: number;
  /** Linear: the direction in the sketch, degrees from its horizontal axis. */
  direction: number;
  /** Circular: degrees the copies spread over; 360 spaces them evenly round. */
  angle: number;
  /**
   * Circular: turn round this axis of the part instead of round the sketch
   * origin. Left out for the sketch origin.
   */
  axis?: DatumAxis;
}

/** Copies sketch-based features (extrude, cut, hole) reflected across a sketch axis. */
export interface MirrorFeature extends FeatureBase {
  type: 'mirror';
  /** The features to mirror, in tree order. */
  features: Id[];
  /** The sketch axis to reflect across, through its origin. */
  across: 'vertical' | 'horizontal';
}

/** Adds material through two or more sketches' outlines, in order. */
export interface LoftFeature extends FeatureBase {
  type: 'loft';
  /** The sketches to pass through, first to last. Each holds one outline. */
  sketches: Id[];
  /** Straight surfaces between neighbouring outlines instead of smooth ones. */
  ruled: boolean;
}

/** Moves one sketch's outline along another sketch's path. */
export interface SweepFeature extends FeatureBase {
  type: 'sweep';
  /** The sketch holding the outline to move. */
  sketch: Id;
  /** The sketch holding the path: lines and arcs joined end to end. */
  path: Id;
}

/**
 * Sheet metal: an open side-view sketch of straight lines becomes a sheet of
 * even thickness with round bends, as wide as `width` (centred on the sketch).
 */
export interface SheetFeature extends FeatureBase {
  type: 'sheet';
  /** The sketch holding the side view: straight lines joined end to end, open. */
  sketch: Id;
  thickness: number;
  /** Inside bend radius. */
  radius: number;
  width: number;
  /** Neutral line position for the flat pattern, 0..1 of the thickness. */
  kFactor: number;
  /** Thickness on the other side of the lines. */
  flip: boolean;
}

/**
 * Moves picked faces along their normals: positive out of the material,
 * negative into it. Tangent faces follow; a bore grows or shrinks.
 */
export interface OffsetFeature extends FeatureBase {
  type: 'offset';
  distance: number;
  /** Faces to move, by generated name (never by index). Empty until picked. */
  faces: string[];
}

/**
 * Lines a picked face up with a reference: turns a flat face until it is
 * parallel or square to a plane, or slides a round face (with the hole or
 * boss it belongs to) onto an axis.
 */
export interface AlignFeature extends FeatureBase {
  type: 'align';
  to: 'parallel' | 'perpendicular' | 'concentric';
  /** A second picked face, a standard plane (parallel, perpendicular) or a datum axis (concentric). */
  reference: 'face' | PlaneId | DatumAxis;
  /**
   * The face that moves, then the face it lines up with when `reference` is
   * 'face'. By generated name (never by index). Empty until picked.
   */
  faces: string[];
}

/**
 * Takes one body out of a part with several. The body is named by the
 * feature that started it (see `BodyInfo.id` in the rebuilder).
 */
export interface DeleteBodyFeature extends FeatureBase {
  type: 'deleteBody';
  body: string;
}

/**
 * Turns the whole part into its opposite hand, reflected across a standard
 * plane. Mirror part copies end their history with one.
 */
export interface MirrorPartFeature extends FeatureBase {
  type: 'mirrorPart';
  plane: PlaneId;
}

/** Features a pattern or mirror can repeat. */
export const PATTERNABLE: readonly FeatureType[] = ['extrude', 'cut', 'hole'];

export type Feature =
  | SketchFeature
  | ExtrudeFeature
  | RevolveFeature
  | LoftFeature
  | SweepFeature
  | SheetFeature
  | CutFeature
  | FilletFeature
  | ChamferFeature
  | ShellFeature
  | DraftFeature
  | ThreadFeature
  | BulgeFeature
  | ImportFeature
  | HoleFeature
  | PatternFeature
  | MirrorFeature
  | DeleteBodyFeature
  | OffsetFeature
  | AlignFeature
  | MirrorPartFeature;
export type FeatureType = Feature['type'];

/** Parameters an edit command may change, per feature type. */
export type FeatureParams<T extends FeatureType> = T extends 'sketch'
  ? { plane?: PlaneId; offset?: number }
  : T extends 'extrude'
    ? { depth?: number; direction?: ExtrudeDirection; merge?: boolean; gap?: number }
    : T extends 'cut'
      ? { depth?: number; direction?: ExtrudeDirection; keep?: boolean; gap?: number }
      : T extends 'revolve'
        ? { axis?: RevolveAxis; angle?: number; merge?: boolean }
        : T extends 'fillet'
          ? { radius?: number; edges?: EdgeSelector }
          : T extends 'chamfer'
            ? { distance?: number; edges?: EdgeSelector }
            : T extends 'shell'
              ? { thickness?: number; faces?: string[] }
              : T extends 'thread'
                ? Partial<Pick<ThreadFeature, 'pitch' | 'faces' | 'leadIn' | 'size'>>
                : T extends 'bulge'
                  ? Partial<Pick<BulgeFeature, 'height' | 'faces'>>
                  : T extends 'draft'
                    ? Partial<Pick<DraftFeature, 'angle' | 'plane' | 'offset' | 'faces'>>
                    : T extends 'hole'
                      ? Partial<Omit<HoleFeature, 'id' | 'type' | 'name' | 'sketch' | 'suppressed'>>
                      : T extends 'pattern'
                        ? Partial<
                            Pick<
                              PatternFeature,
                              | 'features'
                              | 'kind'
                              | 'count'
                              | 'spacing'
                              | 'direction'
                              | 'angle'
                              | 'axis'
                            >
                          >
                        : T extends 'mirror'
                          ? Partial<Pick<MirrorFeature, 'features' | 'across'>>
                          : T extends 'loft'
                            ? Partial<Pick<LoftFeature, 'sketches' | 'ruled'>>
                            : T extends 'sweep'
                              ? Partial<Pick<SweepFeature, 'sketch' | 'path'>>
                              : T extends 'sheet'
                                ? Partial<
                                    Pick<
                                      SheetFeature,
                                      | 'sketch'
                                      | 'thickness'
                                      | 'radius'
                                      | 'width'
                                      | 'kFactor'
                                      | 'flip'
                                    >
                                  >
                                : T extends 'import'
                                  ? Partial<Pick<ImportFeature, 'up'>>
                                  : T extends 'deleteBody'
                                    ? { body?: string }
                                    : T extends 'mirrorPart'
                                      ? { plane?: PlaneId }
                                      : T extends 'offset'
                                        ? Partial<Pick<OffsetFeature, 'distance' | 'faces'>>
                                        : T extends 'align'
                                          ? Partial<
                                              Pick<AlignFeature, 'to' | 'reference' | 'faces'>
                                            >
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

export function createAssembly(name = 'Assembly 1'): SparrowDocument {
  return { ...createDocument(name), assembly: createAssemblyData() };
}

/** Features that build from a sketch. */
export function usesSketch(
  f: Feature,
): f is ExtrudeFeature | RevolveFeature | CutFeature | HoleFeature {
  return (
    f.type === 'extrude' ||
    f.type === 'revolve' ||
    f.type === 'cut' ||
    (f.type === 'hole' && !!f.sketch)
  );
}

/** Every sketch a feature builds from. */
export function sketchesOf(f: Feature): Id[] {
  if (usesSketch(f)) return f.sketch ? [f.sketch] : [];
  if (f.type === 'loft') return f.sketches;
  if (f.type === 'sweep') return [f.sketch, f.path];
  if (f.type === 'sheet') return [f.sketch];
  return [];
}

/** Features that work on picked faces of the body. */
export function usesFaces(
  f: Feature,
): f is ShellFeature | DraftFeature | ThreadFeature | BulgeFeature | OffsetFeature | AlignFeature {
  return (
    f.type === 'shell' ||
    f.type === 'draft' ||
    f.type === 'thread' ||
    f.type === 'bulge' ||
    f.type === 'offset' ||
    f.type === 'align'
  );
}

/** Features that work on picked edges of the body. */
export function usesEdges(f: Feature): f is FilletFeature | ChamferFeature {
  return f.type === 'fillet' || f.type === 'chamfer';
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
  const base = {
    sketch: 'Sketch',
    extrude: 'Extrude',
    revolve: 'Revolve',
    deleteBody: 'Delete body',
    mirrorPart: 'Mirror part',
    offset: 'Offset face',
    align: 'Align face',
    loft: 'Loft',
    sweep: 'Sweep',
    sheet: 'Sheet',
    bulge: 'Bulge',
    import: 'Import',
    cut: 'Cut',
    fillet: 'Fillet',
    chamfer: 'Chamfer',
    shell: 'Shell',
    draft: 'Draft',
    thread: 'Thread',
    hole: 'Hole',
    pattern: 'Pattern',
    mirror: 'Mirror',
  }[type];
  const taken = new Set(doc.part.features.map((f) => f.name));
  for (let i = 1; ; i++) if (!taken.has(`${base} ${i}`)) return `${base} ${i}`;
}
