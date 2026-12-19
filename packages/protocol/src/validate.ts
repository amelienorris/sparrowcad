import type { GeometryRequest, RequestEnvelope } from './messages.js';
import { countersinkDepth } from './holes.js';

const PLANES = new Set(['XY', 'XZ', 'YZ']);
const DIRECTIONS = new Set(['one', 'symmetric', 'reverse']);
const FORMATS = new Set(['step', 'stl']);
const ALIGN_MODES = new Set(['parallel', 'perpendicular', 'concentric']);

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isStr = (x: unknown): x is string => typeof x === 'string' && x.length > 0;
/** Tags and names end up inside generated names, which use | and # as separators. */
const isOptName = (x: unknown) => x === undefined || (isStr(x) && !/[|#&]/.test(x));
const isVec2 = (x: unknown) => Array.isArray(x) && x.length === 2 && x.every(isNum);
const isVec3 = (x: unknown) => Array.isArray(x) && x.length === 3 && x.every(isNum);
const isUnitish = (x: unknown) => isVec3(x) && Math.hypot(...(x as number[])) > 1e-9;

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
    case 'loft': {
      if (!Array.isArray(r.profiles) || r.profiles.length < 2)
        return 'loft.profiles must list at least 2 profiles';
      for (const p of r.profiles) {
        const bad = checkProfile(p, 'loft');
        if (bad) return bad;
        if ((p as { kind: string; holes?: unknown[] }).holes?.length)
          return 'loft.profiles must be outlines without holes';
      }
      if (r.ruled !== undefined && typeof r.ruled !== 'boolean')
        return 'loft.ruled must be true or false';
      if (!isOptName(r.name)) return 'loft.name must be a name without |, # or &';
      return null;
    }
    case 'sweep': {
      const bad = checkProfile(r.profile, 'sweep');
      if (bad) return bad;
      return (
        checkPath(r.path) ??
        (isOptName(r.name) ? null : 'sweep.name must be a name without |, # or &')
      );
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
    case 'draft':
      if (!isStr(r.shape)) return 'draft.shape must be a shape id';
      if (!Array.isArray(r.faces) || !r.faces.length || !r.faces.every(isStr))
        return 'draft.faces must list at least one face name';
      if (!isNum(r.angle) || r.angle === 0 || Math.abs(r.angle) >= 90)
        return 'draft.angle must be a non-zero number of degrees under 90 either way';
      if (!PLANES.has(r.plane as string)) return 'draft.plane must be XY, XZ or YZ';
      if (r.offset !== undefined && !isNum(r.offset)) return 'draft.offset must be a number';
      if (!isOptName(r.name)) return 'draft.name must be a name without |, # or &';
      return null;
    case 'defeature':
      if (!isStr(r.shape)) return 'defeature.shape must be a shape id';
      if (!Array.isArray(r.faces) || !r.faces.length || !r.faces.every(isStr))
        return 'defeature.faces must list at least one face name';
      return null;
    case 'align': {
      if (!isStr(r.shape)) return 'align.shape must be a shape id';
      if (!isStr(r.face)) return 'align.face must be a face name';
      if (!ALIGN_MODES.has(r.to as string))
        return 'align.to must be parallel, perpendicular or concentric';
      const ref = r.reference;
      if (!isObj(ref)) return 'align.reference must be an object';
      const round = r.to === 'concentric';
      if ('face' in ref) {
        if (!isStr(ref.face)) return 'align.reference.face must be a face name';
        if (ref.face === r.face) return 'align.reference.face must be another face';
      } else if (!round && 'normal' in ref) {
        if (!isUnitish(ref.normal)) return 'align.reference.normal must be a non-zero vector';
      } else if (round && 'axis' in ref) {
        const a = ref.axis;
        if (!isObj(a) || !isVec3(a.origin) || !isUnitish(a.direction))
          return 'align.reference.axis needs an origin and a non-zero direction';
      } else {
        return round
          ? 'align.reference must be a face or an axis'
          : 'align.reference must be a face or a normal';
      }
      return null;
    }
    case 'offset':
      if (!isStr(r.shape)) return 'offset.shape must be a shape id';
      if (!Array.isArray(r.faces) || !r.faces.length || !r.faces.every(isStr))
        return 'offset.faces must list at least one face name';
      if (!isNum(r.distance) || r.distance === 0)
        return 'offset.distance must be a non-zero number';
      return null;
    case 'bulge':
      if (!isStr(r.shape)) return 'bulge.shape must be a shape id';
      if (!isStr(r.face)) return 'bulge.face must be a face name';
      if (!isNum(r.height) || r.height === 0) return 'bulge.height must be a non-zero number';
      if (!isOptName(r.name)) return 'bulge.name must be a name without |, # or &';
      return null;
    case 'thread':
      if (!isStr(r.shape)) return 'thread.shape must be a shape id';
      if (!isStr(r.face)) return 'thread.face must be a face name';
      if (!isNum(r.pitch) || r.pitch <= 0) return 'thread.pitch must be a positive number';
      if (r.leadIn !== undefined && typeof r.leadIn !== 'boolean')
        return 'thread.leadIn must be true or false';
      if (!isOptName(r.name)) return 'thread.name must be a name without |, # or &';
      return null;
    case 'hole':
      return checkHole(r);
    case 'import':
      if (r.format !== 'step') return 'import.format must be step';
      if (!isStr(r.data)) return 'import.data must be the file as text';
      if (r.up !== undefined && !['X', 'Y', 'Z'].includes(r.up as string))
        return 'import.up must be X, Y or Z';
      if (!isOptName(r.name)) return 'import.name must be a name without |, # or &';
      return null;
    case 'compose': {
      if (!Array.isArray(r.parts) || !r.parts.length)
        return 'compose.parts must list at least one part';
      for (const p of r.parts) {
        if (!isObj(p) || !isStr(p.shape)) return 'compose.parts need a shape id each';
        if (!isVec3(p.position)) return 'compose.parts[].position must be three numbers';
        const q = p.rotation;
        if (
          !Array.isArray(q) ||
          q.length !== 4 ||
          !q.every(isNum) ||
          Math.abs(Math.hypot(...q) - 1) > 1e-6
        )
          return 'compose.parts[].rotation must be a unit quaternion x y z w';
        if (!isOptName(p.prefix)) return 'compose.parts[].prefix must be a name without |, # or &';
      }
      return null;
    }
    case 'move': {
      if (!isStr(r.shape)) return 'move.shape must be a shape id';
      if (!isVec3(r.position)) return 'move.position must be three numbers';
      const q = r.rotation;
      if (
        !Array.isArray(q) ||
        q.length !== 4 ||
        !q.every(isNum) ||
        Math.abs(Math.hypot(...q) - 1) > 1e-6
      )
        return 'move.rotation must be a unit quaternion x y z w';
      return null;
    }
    case 'reflect':
      if (!isStr(r.shape)) return 'reflect.shape must be a shape id';
      if (r.plane !== 'XY' && r.plane !== 'XZ' && r.plane !== 'YZ')
        return 'reflect.plane must be XY, XZ or YZ';
      return null;
    case 'project': {
      if (!isStr(r.shape)) return 'project.shape must be a shape id';
      if (!isVec3(r.toward) || !isVec3(r.right))
        return 'project.toward and project.right must be three numbers each';
      const t = r.toward as number[];
      const x = r.right as number[];
      const lt = Math.hypot(...t);
      const lx = Math.hypot(...x);
      if (lt < 1e-9 || lx < 1e-9) return 'project.toward and project.right must not be zero';
      if (Math.abs(t[0]! * x[0]! + t[1]! * x[1]! + t[2]! * x[2]!) > 1e-6 * lt * lx)
        return 'project.right must be square to project.toward';
      if (r.tolerance !== undefined && (!isNum(r.tolerance) || r.tolerance <= 0))
        return 'project.tolerance must be a positive number';
      return null;
    }
    case 'tessellate':
      if (!isStr(r.shape)) return 'tessellate.shape must be a shape id';
      if (r.tolerance !== undefined && (!isNum(r.tolerance) || r.tolerance <= 0))
        return 'tessellate.tolerance must be a positive number';
      return null;
    case 'measure':
      return isStr(r.shape) ? null : 'measure.shape must be a shape id';
    case 'distance': {
      if (!isStr(r.shape)) return 'distance.shape must be a shape id';
      for (const k of ['a', 'b'] as const) {
        const t = r[k];
        const n = isObj(t) ? ['face', 'edge', 'point'].filter((f) => t[f] !== undefined) : [];
        if (!isObj(t) || n.length !== 1)
          return `distance.${k} must have one of face, edge or point`;
        if (n[0] === 'point' ? !isVec3(t.point) : !isStr(t[n[0]!]))
          return `distance.${k}.${n[0]} must be ${n[0] === 'point' ? 'three numbers' : 'a name'}`;
      }
      return null;
    }
    case 'thickness':
      if (!isStr(r.shape)) return 'thickness.shape must be a shape id';
      if (!isStr(r.face)) return 'thickness.face must be a face name';
      return isVec3(r.at) ? null : 'thickness.at must be three numbers';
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

function checkHole(r: Record<string, unknown>): string | null {
  if (!isStr(r.shape)) return 'hole.shape must be a shape id';
  if (!PLANES.has(r.plane as string)) return 'hole.plane must be XY, XZ or YZ';
  if (!isNum(r.start)) return 'hole.start must be a number';
  if (r.flip !== undefined && typeof r.flip !== 'boolean') return 'hole.flip must be true or false';
  if (!isOptName(r.name)) return 'hole.name must be a name without |, # or &';
  const c = r.centers;
  if (!Array.isArray(c) || !c.length) return 'hole.centers must list at least one center';
  const tags = new Set<unknown>();
  for (const x of c) {
    if (!isObj(x) || !isVec2(x.at) || !isStr(x.tag) || !isOptName(x.tag))
      return 'hole.centers need a point and a tag without |, # or &';
    tags.add(x.tag);
  }
  if (tags.size !== c.length) return 'hole.centers tags must be unique';
  const h = r.hole;
  if (!isObj(h)) return 'hole.hole must describe the hole';
  const pos = (x: unknown) => isNum(x) && x > 0;
  if (!pos(h.diameter)) return 'hole.hole.diameter must be a positive number';
  if (!pos(h.depth)) return 'hole.hole.depth must be a positive number';
  const d = h.diameter as number;
  if (h.counterbore !== undefined && h.countersink !== undefined)
    return 'hole.hole takes a counterbore or a countersink, not both';
  if (h.counterbore !== undefined) {
    const cb = h.counterbore;
    if (!isObj(cb) || !pos(cb.diameter) || !pos(cb.depth))
      return 'hole.hole.counterbore needs a positive diameter and depth';
    if ((cb.diameter as number) <= d) return 'hole.hole.counterbore must be wider than the hole';
    if ((cb.depth as number) >= (h.depth as number))
      return 'hole.hole.counterbore must be shallower than the hole';
  }
  if (h.countersink !== undefined) {
    const cs = h.countersink;
    if (!isObj(cs) || !pos(cs.diameter) || !isNum(cs.angle) || cs.angle <= 0 || cs.angle >= 180)
      return 'hole.hole.countersink needs a positive diameter and an angle between 0 and 180';
    if ((cs.diameter as number) <= d) return 'hole.hole.countersink must be wider than the hole';
    if (countersinkDepth(d, cs.diameter as number, cs.angle) >= (h.depth as number))
      return 'hole.hole.countersink must be shallower than the hole';
  }
  return null;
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
  if (p.offset !== undefined && !isNum(p.offset)) return `${op}.profile.offset must be a number`;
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

function checkPath(p: unknown): string | null {
  if (!isObj(p)) return 'sweep.path must be a path';
  if (!PLANES.has(p.plane as string)) return 'sweep.path.plane must be XY, XZ or YZ';
  if (p.offset !== undefined && !isNum(p.offset)) return 'sweep.path.offset must be a number';
  const segs = p.segments;
  if (!Array.isArray(segs) || !segs.length)
    return 'sweep.path.segments must list at least one segment';
  const bad = checkLoop({ kind: 'segments', segments: segs }, 'sweep.path');
  if (bad) return bad;
  for (let i = 1; i < segs.length; i++) {
    const [a, b] = [segs[i - 1].to as number[], segs[i].from as number[]];
    if (Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!) > 1e-6)
      return 'sweep.path.segments must join head to tail';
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
