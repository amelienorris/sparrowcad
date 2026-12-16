import type { GeometryRequest, RequestEnvelope } from './messages.js';

const PLANES = new Set(['XY', 'XZ', 'YZ']);
const DIRECTIONS = new Set(['one', 'symmetric', 'reverse']);
const FORMATS = new Set(['step', 'stl']);

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isStr = (x: unknown): x is string => typeof x === 'string' && x.length > 0;
/** Tags and names end up inside generated names, which use | and # as separators. */
const isOptName = (x: unknown) => x === undefined || (isStr(x) && !/[|#&]/.test(x));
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
      const bad = checkProfile(r.profile, 'extrude');
      if (bad) return bad;
      if (!isNum(r.depth) || r.depth <= 0) return 'extrude.depth must be a positive number';
      if (!DIRECTIONS.has(r.direction as string))
        return 'extrude.direction must be one, symmetric or reverse';
      if (!isOptName(r.name)) return 'extrude.name must be a name without |, # or &';
      return null;
    }
    case 'revolve': {
      const bad = checkProfile(r.profile, 'revolve');
      if (bad) return bad;
      const a = r.axis;
      if (!isObj(a) || !isVec2(a.origin) || !isVec2(a.direction))
        return 'revolve.axis needs an origin and a direction';
      const [dx, dy] = a.direction as [number, number];
      if (Math.hypot(dx, dy) < 1e-9) return 'revolve.axis.direction must not be zero';
      if (!isNum(r.angle) || r.angle <= 0 || r.angle > 360)
        return 'revolve.angle must be more than 0 and at most 360 degrees';
      if (!isOptName(r.name)) return 'revolve.name must be a name without |, # or &';
      return null;
    }
    case 'fuse':
      return Array.isArray(r.shapes) && r.shapes.length >= 2 && r.shapes.every(isStr)
        ? null
        : 'fuse.shapes must list at least 2 shape ids';
    case 'cut':
      if (!isStr(r.shape)) return 'cut.shape must be a shape id';
      return Array.isArray(r.tools) && r.tools.length >= 1 && r.tools.every(isStr)
        ? null
        : 'cut.tools must list at least 1 shape id';
    case 'fillet':
    case 'chamfer': {
      if (!isStr(r.shape)) return `${r.op}.shape must be a shape id`;
      const size = r.op === 'fillet' ? 'radius' : 'distance';
      if (!isNum(r[size]) || (r[size] as number) <= 0)
        return `${r.op}.${size} must be a positive number`;
      return checkEdgeOp(r, r.op as string);
    }
    case 'shell':
      if (!isStr(r.shape)) return 'shell.shape must be a shape id';
      if (!isNum(r.thickness) || r.thickness <= 0)
        return 'shell.thickness must be a positive number';
      if (!Array.isArray(r.faces) || !r.faces.length || !r.faces.every(isStr))
        return 'shell.faces must list at least one face name';
      if (!isOptName(r.name)) return 'shell.name must be a name without |, # or &';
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

/** Shape, edge selector and name, shared by the edge operations. */
function checkEdgeOp(r: Record<string, unknown>, op: string): string | null {
  if (!isObj(r.edges)) return `${op}.edges must be an edge selector`;
  if (r.edges.kind === 'names') {
    if (!Array.isArray(r.edges.names) || !r.edges.names.length || !r.edges.names.every(isStr))
      return `${op}.edges.names must list at least one edge name`;
  } else if (r.edges.kind !== 'all') return `${op}.edges.kind must be all or names`;
  if (!isOptName(r.name)) return `${op}.name must be a name without |, # or &`;
  return null;
}

function checkProfile(p: unknown, op: string): string | null {
  if (!isObj(p) || (p.kind !== 'polygon' && p.kind !== 'region'))
    return `${op}.profile must be a polygon or a region`;
  if (!PLANES.has(p.plane as string)) return `${op}.profile.plane must be XY, XZ or YZ`;
  if (p.kind === 'polygon') {
    if (!Array.isArray(p.points) || p.points.length < 3 || !p.points.every(isVec2))
      return `${op}.profile.points must hold at least 3 [u, v] pairs`;
    return null;
  }
  const bad = checkLoop(p.outer, `${op}.profile.outer`);
  if (bad) return bad;
  if (!Array.isArray(p.holes)) return `${op}.profile.holes must be a list`;
  for (const h of p.holes) {
    const badHole = checkLoop(h, `${op}.profile.holes[]`);
    if (badHole) return badHole;
  }
  return null;
}

function checkLoop(loop: unknown, at: string): string | null {
  if (!isObj(loop)) return `${at} must be a loop`;
  if (!isOptName(loop.tag)) return `${at}.tag must be a name without |, # or &`;
  if (loop.kind === 'circle')
    return isVec2(loop.center) && isNum(loop.radius) && loop.radius > 0
      ? null
      : `${at} circle needs a center and a positive radius`;
  if (loop.kind !== 'segments' || !Array.isArray(loop.segments) || loop.segments.length < 1)
    return `${at} must be a circle or a list of segments`;
  for (const seg of loop.segments) {
    if (!isObj(seg) || !isVec2(seg.from) || !isVec2(seg.to)) return `${at} has a bad segment`;
    if (seg.kind === 'arc' && !isVec2(seg.mid)) return `${at} arc needs a mid point`;
    if (seg.kind !== 'line' && seg.kind !== 'arc') return `${at} segments must be lines or arcs`;
    if (!isOptName(seg.tag)) return `${at} segment tag must be a name without |, # or &`;
  }
  return null;
}

export function isRequestEnvelope(x: unknown): x is RequestEnvelope {
  return isObj(x) && isNum(x.v) && isNum(x.id) && isObj(x.req);
}
