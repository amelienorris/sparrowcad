/**
 * Geometry service protocol.
 *
 * This file is the contract between the TypeScript app and any geometry
 * service implementation: the OCCT WebAssembly service in a Web Worker today,
 * and the native C++ service (geometry-service/) on desktop later. Change this
 * file first, then both sides. Bump PROTOCOL_VERSION on any breaking change.
 *
 * Shapes live inside the service and are referred to by opaque ShapeIds, so
 * heavy B-rep data never crosses the boundary. Only meshes, measurements and
 * exported files come back.
 */

export const PROTOCOL_VERSION = 1;

/** Opaque handle to a shape held by the service. */
export type ShapeId = string;

export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];

/**
 * Standard sketch planes. Each has an in-plane (u, v) frame and a normal
 * n = u x v that extrusions follow. Z is up.
 *   XY "Top":   u = +X, v = +Y, n = +Z
 *   XZ "Front": u = +X, v = +Z, n = -Y
 *   YZ "Right": u = +Y, v = +Z, n = +X
 */
export type PlaneId = 'XY' | 'XZ' | 'YZ';

/** A closed 2D loop on a plane. Points are in plane (u, v) coordinates, mm. */
export interface PolygonProfile {
  kind: 'polygon';
  plane: PlaneId;
  /** mm along the plane normal; 0 when left out. */
  offset?: number;
  points: readonly Vec2[];
}

/** One piece of a closed outline, in plane (u, v) coordinates. */
export type ProfileSegment =
  | { kind: 'line'; from: Vec2; to: Vec2; tag?: string }
  /** A circular arc through three points. */
  | { kind: 'arc'; from: Vec2; mid: Vec2; to: Vec2; tag?: string };

/** A closed outline: segments joined head to tail, or a full circle. */
export type ProfileLoop =
  | { kind: 'segments'; segments: readonly ProfileSegment[] }
  | { kind: 'circle'; center: Vec2; radius: number; tag?: string };

/** A face on a plane: one outer outline with optional holes. */
export interface RegionProfile {
  kind: 'region';
  plane: PlaneId;
  /** mm along the plane normal; 0 when left out. */
  offset?: number;
  outer: ProfileLoop;
  holes: readonly ProfileLoop[];
}

export type Profile = PolygonProfile | RegionProfile;

/**
 * A path on a plane for a sweep to follow: lines and arcs joined head to
 * tail, in plane (u, v) coordinates. It may be open or closed.
 */
export interface SweepPath {
  plane: PlaneId;
  /** mm along the plane normal; 0 when left out. */
  offset?: number;
  segments: readonly ProfileSegment[];
}

export type ExtrudeDirection = 'one' | 'symmetric' | 'reverse';

/** A line in a sketch plane, in plane (u, v) coordinates. */
export interface Axis2 {
  origin: Vec2;
  direction: Vec2;
}

export type AlignMode = 'parallel' | 'perpendicular' | 'concentric';

/**
 * What a face lines up with: another face of the same shape (flat for
 * parallel or perpendicular, round for concentric), a plane given by its
 * normal, or an axis in model space.
 */
export type AlignReference =
  { face: string } | { normal: Vec3 } | { axis: { origin: Vec3; direction: Vec3 } };

export type ExportFormat = 'step' | 'stl';

/** Which axis of an imported file points up. */
export type ImportUp = 'X' | 'Y' | 'Z';

/** A hole's cross-section, from where it starts inward. mm and degrees. */
export interface HoleSpec {
  diameter: number;
  depth: number;
  /** A wider, flat-bottomed recess at the start, for a bolt head. */
  counterbore?: { diameter: number; depth: number };
  /** A cone at the start, `diameter` across its top, `angle` degrees point to point. */
  countersink?: { diameter: number; angle: number };
}

/** Where one hole goes, in plane (u, v) coordinates, and the tag its faces are named by. */
export interface HoleCenter {
  at: Vec2;
  tag: string;
}

/** All requests, keyed by op. Add new ops here and in RequestResultMap. */
export type GeometryRequest =
  | { op: 'hello'; clientVersion: number }
  | { op: 'extrude'; profile: Profile; depth: number; direction: ExtrudeDirection; name?: string }
  /**
   * Sweeps a profile round an axis in its plane by `angle` degrees (0 < angle
   * <= 360), counterclockwise looking down the axis direction.
   */
  | { op: 'revolve'; profile: Profile; axis: Axis2; angle: number; name?: string }
  /**
   * A solid through two or more outlines, in order. Each profile is a single
   * outline with no holes. `ruled` joins neighbours with straight surfaces
   * instead of smooth ones. Sides are named after the first profile's curves.
   */
  | { op: 'loft'; profiles: readonly Profile[]; ruled?: boolean; name?: string }
  /**
   * Moves a profile along a path, keeping it at the same angle to the path.
   * Sides are named `side:<profile tag>.<path tag>`, caps `start:` and `end:`
   * after the profile's first tag. A closed path has no caps.
   */
  | { op: 'sweep'; profile: Profile; path: SweepPath; name?: string }
  | { op: 'fuse'; shapes: ShapeId[] }
  /** Removes every tool from the shape. Faces the tools leave behind keep the tools' names. */
  | { op: 'cut'; shape: ShapeId; tools: ShapeId[] }
  | { op: 'fillet'; shape: ShapeId; radius: number; edges: EdgeSelector; name?: string }
  /** Bevels edges by an equal setback on both faces. */
  | { op: 'chamfer'; shape: ShapeId; distance: number; edges: EdgeSelector; name?: string }
  /**
   * Hollows a solid: walls `thickness` thick, measured inward, with the named
   * faces (at least one) left open.
   */
  | { op: 'shell'; shape: ShapeId; thickness: number; faces: readonly string[]; name?: string }
  /**
   * Tilts the named faces by `angle` degrees (non-zero, under 90 either way)
   * so the part pulls out of a mould along the plane normal. Each face keeps
   * its section where it crosses the plane, `offset` mm along the normal. A
   * positive angle takes material off on the normal's side, so the part
   * narrows that way. Drafted faces keep their names.
   */
  | {
      op: 'draft';
      shape: ShapeId;
      faces: readonly string[];
      angle: number;
      plane: PlaneId;
      offset?: number;
      name?: string;
    }
  /**
   * Moves the named faces along their normals by `distance` mm: positive out
   * of the material, negative into it. Faces tangent to a named face move
   * with it. A round face grows or shrinks about its axis. Faces keep their
   * names.
   */
  | {
      op: 'offset';
      shape: ShapeId;
      faces: readonly string[];
      distance: number;
    }
  /**
   * Lines a face up with a reference. `parallel` and `perpendicular` turn a
   * flat face about a line through its middle until its plane is parallel or
   * square to the reference plane. `concentric` slides a round face, with the
   * faces around it on the same axis (a hole's bottom, a boss's top), across
   * until its axis lies on the reference axis; the axes must already point the
   * same way. A face already lined up comes back unchanged. Faces keep their
   * names.
   */
  | {
      op: 'align';
      shape: ShapeId;
      face: string;
      to: AlignMode;
      reference: AlignReference;
    }
  /**
   * Takes the named faces out of a shape and closes the gap by extending the
   * faces around them: rounds, chamfers, holes or bosses disappear. The
   * remaining faces keep their names.
   */
  | {
      op: 'defeature';
      shape: ShapeId;
      faces: readonly string[];
    }
  /**
   * Drills round holes into a shape, square to a plane. Each starts `start` mm
   * along the plane normal and runs against the normal, or with it when
   * `flip`. The drill reaches 1 mm back past the start so the entry is clean.
   * Faces are named `<name>/side:<part>.<tag>`, part being bore, bottom,
   * cbore, seat or csink.
   */
  | {
      op: 'hole';
      shape: ShapeId;
      plane: PlaneId;
      start: number;
      flip?: boolean;
      centers: readonly HoleCenter[];
      hole: HoleSpec;
      name?: string;
    }
  /**
   * Cuts a right-handed ISO metric thread of `pitch` mm into a cylindrical
   * face, along its whole length: an outside thread on a shaft, an inside one
   * in a bore. The face's radius is the major radius on a shaft and the minor
   * radius in a bore. New faces are named `<name>/root` and
   * `<name>/flank:lower` or `<name>/flank:upper`. With `leadIn`, each open
   * end (a shaft's tip, a bore's mouth) gets a 45° chamfer as deep as the
   * thread, named `<name>/lead`, so a nut or bolt finds the start.
   */
  | {
      op: 'thread';
      shape: ShapeId;
      face: string;
      pitch: number;
      leadIn?: boolean;
      name?: string;
    }
  /**
   * Swaps a flat face with no holes for a smooth one through the same edges
   * that passes `height` mm out along the face's outward normal at its
   * middle; a negative height dips into the part. The edges stay where they
   * are. The new face is named `<name>/top`.
   */
  | { op: 'bulge'; shape: ShapeId; face: string; height: number; name?: string }
  /**
   * Copies shapes into one compound, each moved by a placement: a position in
   * mm and a unit quaternion, x y z w. Face names carry over, each behind its
   * part's `prefix`. Used to draw and export assemblies.
   */
  | {
      op: 'compose';
      parts: readonly {
        shape: ShapeId;
        position: Vec3;
        rotation: readonly [number, number, number, number];
        prefix?: string;
      }[];
    }
  /**
   * Reads a STEP file (its text) into a shape: its solids, one compound if
   * there are several. Faces are named `<name>/face:<n>`, n from 1 in the
   * file's own order, so names hold as long as the file is the same. `up`
   * says which of the file's axes should point up (+Z); Z, the default,
   * leaves it as it is. Lengths come in as mm whatever the file's units.
   * A file with no solids is a BAD_REQUEST.
   */
  | { op: 'import'; format: 'step'; data: string; up?: ImportUp; name?: string }
  /**
   * A copy of a shape moved by a placement: a position in mm and a unit
   * quaternion, x y z w, turning round the origin first. Face names stay the
   * same, so features can work on a part turned to face them.
   */
  | {
      op: 'move';
      shape: ShapeId;
      position: Vec3;
      rotation: readonly [number, number, number, number];
    }
  /**
   * The opposite-hand copy of a shape: reflected across a standard plane
   * through the origin. Face names stay the same.
   */
  | {
      op: 'reflect';
      shape: ShapeId;
      plane: PlaneId;
    }
  /**
   * A hidden-line view of a shape, for drawings. `toward` points from the
   * model to the viewer and `right` is the view's x axis, square to it. Lines
   * come back flat: x along `right`, y along `toward` × `right`.
   */
  | { op: 'project'; shape: ShapeId; toward: Vec3; right: Vec3; tolerance?: number }
  | { op: 'tessellate'; shape: ShapeId; tolerance?: number }
  | { op: 'measure'; shape: ShapeId }
  /**
   * The shortest distance between two things on a shape, exact (not from the
   * mesh). Adds the angle between them when both are flat faces or straight
   * edges.
   */
  | { op: 'distance'; shape: ShapeId; a: MeasureTarget; b: MeasureTarget }
  /**
   * Wall thickness at a point on a face: how far a ray from `at` straight
   * into the material travels before it leaves the solid.
   */
  | { op: 'thickness'; shape: ShapeId; face: string; at: Vec3 }
  | { op: 'export'; shape: ShapeId; format: ExportFormat }
  | { op: 'release'; shapes: ShapeId[] };

/**
 * Which edges an operation applies to. Raw edge indices are deliberately not
 * allowed: they change when upstream geometry changes. Use generated names
 * instead (see "Generated names" in docs/protocol.md).
 */
export type EdgeSelector = { kind: 'all' } | { kind: 'names'; names: readonly string[] };

/** Something to measure from or to: a face or edge by generated name, or a point in space. */
export type MeasureTarget = { face: string } | { edge: string } | { point: Vec3 };

export type GeometryOp = GeometryRequest['op'];

export interface HelloResult {
  protocolVersion: number;
  service: string;
  kernel: string;
  ops: GeometryOp[];
}

export interface ShapeResult {
  shape: ShapeId;
}

export interface MeshData {
  /** xyz per vertex. */
  positions: Float32Array;
  /** xyz per vertex. */
  normals: Float32Array;
  /** Three vertex indices per triangle. */
  indices: Uint32Array;
  /** Feature edges as line segments: pairs of xyz points. */
  edges: Float32Array;
  /** One entry per face: [firstIndex, indexCount] into `indices`, then its generated name. */
  faceRanges: Uint32Array;
  faceNames: string[];
  /** One entry per edge: [firstSegment, segmentCount] into `edges`, then its generated name. */
  edgeRanges: Uint32Array;
  edgeNames: string[];
}

export interface MeasureResult {
  /** mm^3 */
  volume: number;
  /** mm, axis-aligned */
  bbox: { min: Vec3; max: Vec3 };
  /** How many separate solids (bodies) the shape holds. Older services leave it out. */
  solids?: number;
  /**
   * Edges where the material has no thickness: shared by more than two faces,
   * as where two blocks touch only along an edge. Older services leave it out.
   */
  thinEdges?: number;
}

export interface DistanceResult {
  /** mm */
  distance: number;
  /**
   * Degrees, 0 to 90, when both targets are flat faces or straight edges:
   * between two planes or two lines, or 90 less the angle between a plane's
   * normal and a line.
   */
  angle?: number;
}

export interface ThicknessResult {
  /** mm, or null when the ray leaves without crossing another face. */
  thickness: number | null;
  /** Where the ray leaves the material. */
  exit?: Vec3;
}

/** Line segments in the view plane, four numbers each: x1 y1 x2 y2, in mm. */
export interface ProjectResult {
  visible: Float32Array;
  /** Edges behind the model, for dashed lines. */
  hidden: Float32Array;
}

export interface ExportResult {
  format: ExportFormat;
  mimeType: string;
  data: Uint8Array;
}

export interface RequestResultMap {
  hello: HelloResult;
  extrude: ShapeResult;
  revolve: ShapeResult;
  loft: ShapeResult;
  sweep: ShapeResult;
  fuse: ShapeResult;
  cut: ShapeResult;
  fillet: ShapeResult;
  chamfer: ShapeResult;
  shell: ShapeResult;
  draft: ShapeResult;
  offset: ShapeResult;
  defeature: ShapeResult;
  align: ShapeResult;
  thread: ShapeResult;
  bulge: ShapeResult;
  hole: ShapeResult;
  compose: ShapeResult;
  import: ShapeResult;
  move: ShapeResult;
  reflect: ShapeResult;
  project: ProjectResult;
  tessellate: MeshData;
  measure: MeasureResult;
  distance: DistanceResult;
  thickness: ThicknessResult;
  export: ExportResult;
  release: { released: number };
}

export type RequestOf<Op extends GeometryOp> = Extract<GeometryRequest, { op: Op }>;
export type ResultOf<Op extends GeometryOp> = RequestResultMap[Op];

/**
 * NOT_FOUND also covers named edges or faces that no longer exist; the message
 * then starts with "missing edges:" or "missing faces:" followed by the names,
 * comma separated.
 */
export type GeometryErrorCode =
  | 'BAD_REQUEST'
  | 'VERSION_MISMATCH'
  | 'NOT_FOUND'
  | 'UNSUPPORTED'
  | 'CONSTRUCTION_FAILED'
  | 'INTERNAL';

export interface GeometryError {
  code: GeometryErrorCode;
  message: string;
}

export interface RequestEnvelope {
  v: number;
  id: number;
  req: GeometryRequest;
}

export type ResponseEnvelope =
  | { v: number; id: number; ok: true; result: unknown }
  | { v: number; id: number; ok: false; error: GeometryError };
