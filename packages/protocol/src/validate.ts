import type { GeometryRequest, RequestEnvelope } from './messages.js';

const PLANES = new Set(['XY', 'XZ', 'YZ']);
const DIRECTIONS = new Set(['one', 'symmetric', 'reverse']);
const FORMATS = new Set(['step', 'stl']);

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isStr = (x: unknown): x is string => typeof x === 'string' && x.length > 0;
const isVec2 = (x: unknown) => Array.isArray(x) && x.length === 2 && x.every(isNum);

/**
 * Checks the shape of an incoming request. Returns an error message, or null
 * when the request is well formed. Services must call this before acting.
 */
export function validateRequest(req: unknown): string | null {
  if (!isObj(req) || typeof req.op !== 'string') return 'request must be an object with an op';
  const r = req as Record<string, unknown>;
  switch (r.op as GeometryRequest['op']) {
    case 'hello':
      return isNum(r.clientVersion) ? null : 'hello.clientVersion must be a number';
    case 'extrude': {
      const p = r.profile;
      if (!isObj(p) || p.kind !== 'polygon') return 'extrude.profile must be a polygon';
      if (!PLANES.has(p.plane as string)) return 'extrude.profile.plane must be XY, XZ or YZ';
      if (!Array.isArray(p.points) || p.points.length < 3 || !p.points.every(isVec2))
        return 'extrude.profile.points must hold at least 3 [u, v] pairs';
      if (!isNum(r.depth) || r.depth <= 0) return 'extrude.depth must be a positive number';
      if (!DIRECTIONS.has(r.direction as string))
        return 'extrude.direction must be one, symmetric or reverse';
      return null;
    }
    case 'fuse':
      return Array.isArray(r.shapes) && r.shapes.length >= 2 && r.shapes.every(isStr)
        ? null
        : 'fuse.shapes must list at least 2 shape ids';
    case 'fillet':
      if (!isStr(r.shape)) return 'fillet.shape must be a shape id';
      if (!isNum(r.radius) || r.radius <= 0) return 'fillet.radius must be a positive number';
      if (!isObj(r.edges) || r.edges.kind !== 'all') return 'fillet.edges must be { kind: "all" }';
      return null;
    case 'tessellate':
      if (!isStr(r.shape)) return 'tessellate.shape must be a shape id';
      if (r.tolerance !== undefined && (!isNum(r.tolerance) || r.tolerance <= 0))
        return 'tessellate.tolerance must be a positive number';
      return null;
    case 'measure':
      return isStr(r.shape) ? null : 'measure.shape must be a shape id';
    case 'export':
      if (!isStr(r.shape)) return 'export.shape must be a shape id';
      return FORMATS.has(r.format as string) ? null : 'export.format must be step or stl';
    case 'release':
      return Array.isArray(r.shapes) && r.shapes.every(isStr)
        ? null
        : 'release.shapes must be a list of shape ids';
    default:
      return `unknown op "${String(r.op)}"`;
  }
}

export function isRequestEnvelope(x: unknown): x is RequestEnvelope {
  return isObj(x) && isNum(x.v) && isNum(x.id) && isObj(x.req);
}
