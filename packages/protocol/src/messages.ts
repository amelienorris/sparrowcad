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
  points: readonly Vec2[];
}

/** One piece of a closed outline, in plane (u, v) coordinates. */
export type ProfileSegment =
  | { kind: 'line'; from: Vec2; to: Vec2 }
  /** A circular arc through three points. */
  | { kind: 'arc'; from: Vec2; mid: Vec2; to: Vec2 };

/** A closed outline: segments joined head to tail, or a full circle. */
export type ProfileLoop =
  | { kind: 'segments'; segments: readonly ProfileSegment[] }
  | { kind: 'circle'; center: Vec2; radius: number };

/** A face on a plane: one outer outline with optional holes. */
export interface RegionProfile {
  kind: 'region';
  plane: PlaneId;
  outer: ProfileLoop;
  holes: readonly ProfileLoop[];
}

export type Profile = PolygonProfile | RegionProfile;

export type ExtrudeDirection = 'one' | 'symmetric' | 'reverse';

export type ExportFormat = 'step' | 'stl';

/** All requests, keyed by op. Add new ops here and in RequestResultMap. */
export type GeometryRequest =
  | { op: 'hello'; clientVersion: number }
  | { op: 'extrude'; profile: Profile; depth: number; direction: ExtrudeDirection }
  | { op: 'fuse'; shapes: ShapeId[] }
  | { op: 'fillet'; shape: ShapeId; radius: number; edges: EdgeSelector }
  | { op: 'tessellate'; shape: ShapeId; tolerance?: number }
  | { op: 'measure'; shape: ShapeId }
  | { op: 'export'; shape: ShapeId; format: ExportFormat }
  | { op: 'release'; shapes: ShapeId[] };

/**
 * Which edges an operation applies to. Raw edge indices are deliberately not
 * allowed: they change when upstream geometry changes. Generated names come
 * with the topological naming work.
 */
export type EdgeSelector = { kind: 'all' };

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
}

export interface MeasureResult {
  /** mm^3 */
  volume: number;
  /** mm, axis-aligned */
  bbox: { min: Vec3; max: Vec3 };
}

export interface ExportResult {
  format: ExportFormat;
  mimeType: string;
  data: Uint8Array;
}

export interface RequestResultMap {
  hello: HelloResult;
  extrude: ShapeResult;
  fuse: ShapeResult;
  fillet: ShapeResult;
  tessellate: MeshData;
  measure: MeasureResult;
  export: ExportResult;
  release: { released: number };
}

export type RequestOf<Op extends GeometryOp> = Extract<GeometryRequest, { op: Op }>;
export type ResultOf<Op extends GeometryOp> = RequestResultMap[Op];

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
