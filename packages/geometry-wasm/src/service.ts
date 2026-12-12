import { OcctError, OcctErrorCode, type OcctKernel, type ShapeHandle } from 'occt-wasm';
import {
  PROTOCOL_VERSION,
  planeToWorld,
  PLANE_FRAMES,
  validateRequest,
  type GeometryError,
  type GeometryOp,
  type GeometryRequest,
  type PlaneId,
  type ProfileLoop,
  type Vec2,
  type RequestEnvelope,
  type RequestResultMap,
  type ResponseEnvelope,
  type ShapeId,
  type Vec3,
} from '@sparrowcad/protocol';

const OPS: GeometryOp[] = [
  'hello',
  'extrude',
  'fuse',
  'fillet',
  'tessellate',
  'measure',
  'export',
  'release',
];

class ServiceError extends Error {
  constructor(
    readonly code: GeometryError['code'],
    message: string,
  ) {
    super(message);
  }
}

/**
 * The geometry service: turns protocol requests into OCCT calls.
 *
 * Every intermediate OCCT handle made while serving a request is released
 * before the response goes out; only the handles behind returned ShapeIds stay
 * alive until the client releases them.
 */
export class OcctGeometryService {
  private shapes = new Map<ShapeId, ShapeHandle>();
  private nextShape = 1;

  constructor(private readonly k: OcctKernel) {}

  get liveShapes(): number {
    return this.shapes.size;
  }

  async handle(msg: RequestEnvelope): Promise<ResponseEnvelope> {
    const { id } = msg;
    try {
      if (msg.v !== PROTOCOL_VERSION)
        throw new ServiceError(
          'VERSION_MISMATCH',
          `service speaks protocol ${PROTOCOL_VERSION}, got ${msg.v}`,
        );
      const problem = validateRequest(msg.req);
      if (problem) throw new ServiceError('BAD_REQUEST', problem);
      const result = this.dispatch(msg.req);
      return { v: PROTOCOL_VERSION, id, ok: true, result };
    } catch (e) {
      return { v: PROTOCOL_VERSION, id, ok: false, error: toError(e) };
    }
  }

  private dispatch(req: GeometryRequest): RequestResultMap[GeometryOp] {
    switch (req.op) {
      case 'hello':
        return {
          protocolVersion: PROTOCOL_VERSION,
          service: 'sparrowcad-geometry-wasm',
          kernel: 'occt-wasm',
          ops: OPS,
        };
      case 'extrude':
        return { shape: this.extrude(req) };
      case 'fuse': {
        const [first, ...rest] = req.shapes.map((id) => this.get(id));
        let acc = first!;
        const temp: ShapeHandle[] = [];
        for (const s of rest) {
          acc = this.k.fuse(acc, s);
          temp.push(acc);
        }
        temp.pop();
        for (const h of temp) this.k.release(h);
        return { shape: this.keep(acc) };
      }
      case 'fillet':
        return { shape: this.fillet(req) };
      case 'tessellate':
        return this.tessellate(req.shape, req.tolerance ?? 0.05);
      case 'measure': {
        const s = this.get(req.shape);
        const b = this.k.getBoundingBox(s);
        return {
          volume: this.k.getVolume(s),
          bbox: { min: [b.xmin, b.ymin, b.zmin], max: [b.xmax, b.ymax, b.zmax] },
        };
      }
      case 'export': {
        const s = this.get(req.shape);
        if (req.format === 'step') {
          return {
            format: 'step',
            mimeType: 'model/step',
            data: new TextEncoder().encode(this.k.exportStep(s)),
          };
        }
        return { format: 'stl', mimeType: 'model/stl', data: this.k.exportStl(s, 0.05, false) };
      }
      case 'release': {
        let released = 0;
        for (const id of req.shapes) {
          const h = this.shapes.get(id);
          if (h === undefined) continue;
          this.k.release(h);
          this.shapes.delete(id);
          released++;
        }
        return { released };
      }
    }
  }

  private extrude(req: Extract<GeometryRequest, { op: 'extrude' }>): ShapeId {
    const { plane } = req.profile;
    const temp: ShapeHandle[] = [];
    const t = <H extends ShapeHandle>(h: H): H => (temp.push(h), h);
    try {
      let face: ShapeHandle;
      if (req.profile.kind === 'polygon') {
        const pts = req.profile.points;
        const loop: ProfileLoop = {
          kind: 'segments',
          segments: pts.map((p, i) => ({ kind: 'line', from: p, to: pts[(i + 1) % pts.length]! })),
        };
        face = t(this.k.makeFace(this.wire(plane, loop, t)));
      } else {
        face = t(this.k.makeFace(this.wire(plane, req.profile.outer, t)));
        if (req.profile.holes.length) {
          const holes = req.profile.holes.map((h) => this.wire(plane, h, t));
          face = t(this.k.addHolesInFace(face, holes));
        }
      }

      const n = PLANE_FRAMES[plane].normal;
      let dist = req.depth;
      if (req.direction === 'reverse') dist = -req.depth;
      if (req.direction === 'symmetric') {
        const half = -req.depth / 2;
        face = t(this.k.translate(face, n[0] * half, n[1] * half, n[2] * half));
      }
      const solid = this.k.extrude(face, n[0] * dist, n[1] * dist, n[2] * dist);
      return this.keep(solid);
    } finally {
      for (const h of temp) this.k.release(h);
    }
  }

  /** Builds a closed wire on a plane. Intermediate edges go through t() for release. */
  private wire(
    plane: PlaneId,
    loop: ProfileLoop,
    t: <H extends ShapeHandle>(h: H) => H,
  ): ShapeHandle {
    const w = (p: Vec2) => xyz(planeToWorld(plane, p));
    if (loop.kind === 'circle') {
      const n = PLANE_FRAMES[plane].normal;
      const edge = t(this.k.makeCircleEdge(w(loop.center), xyz(n), loop.radius));
      return t(this.k.makeWire([edge]));
    }
    const edges = loop.segments.map((s) =>
      t(
        s.kind === 'line'
          ? this.k.makeLineEdge(w(s.from), w(s.to))
          : this.k.makeArcEdge(w(s.from), w(s.mid), w(s.to)),
      ),
    );
    return t(this.k.makeWire(edges));
  }

  private fillet(req: Extract<GeometryRequest, { op: 'fillet' }>): ShapeId {
    const src = this.get(req.shape);
    const [solid] = this.k.getSubShapes(src, 'solid');
    if (solid === undefined) throw new ServiceError('BAD_REQUEST', 'fillet needs a solid');
    const edges = this.k.getSubShapes(solid, 'edge');
    try {
      return this.keep(this.k.fillet(solid, edges, req.radius));
    } finally {
      for (const e of edges) this.k.release(e);
      if (solid !== src) this.k.release(solid);
    }
  }

  private tessellate(id: ShapeId, tolerance: number) {
    const s = this.get(id);
    const mesh = this.k.tessellate(s, { linearDeflection: tolerance, angularDeflection: 0.3 });
    const wire = this.k.wireframe(s, { deflection: tolerance });
    // Wireframe comes back as polylines; turn them into line segment pairs.
    // edgeGroups holds [floatStart, floatCount, hash] per edge.
    const segs: number[] = [];
    const g = wire.edgeGroups;
    const p = wire.points;
    for (let i = 0; i < g.length; i += 3) {
      const start = g[i]!;
      const end = start + g[i + 1]!;
      for (let a = start; a + 5 < end; a += 3) {
        segs.push(p[a]!, p[a + 1]!, p[a + 2]!, p[a + 3]!, p[a + 4]!, p[a + 5]!);
      }
    }
    return {
      positions: mesh.positions,
      normals: mesh.normals,
      indices: mesh.indices,
      edges: new Float32Array(segs),
    };
  }

  private get(id: ShapeId): ShapeHandle {
    const h = this.shapes.get(id);
    if (h === undefined) throw new ServiceError('NOT_FOUND', `no shape ${id}`);
    return h;
  }

  private keep(h: ShapeHandle): ShapeId {
    const id = `s${this.nextShape++}`;
    this.shapes.set(id, h);
    return id;
  }
}

const xyz = (p: Vec3) => ({ x: p[0], y: p[1], z: p[2] });

function toError(e: unknown): GeometryError {
  if (e instanceof ServiceError) return { code: e.code, message: e.message };
  if (e instanceof OcctError) {
    const failed =
      e.code === OcctErrorCode.ConstructionFailed || e.code === OcctErrorCode.BooleanFailed;
    return { code: failed ? 'CONSTRUCTION_FAILED' : 'INTERNAL', message: e.message };
  }
  return { code: 'INTERNAL', message: e instanceof Error ? e.message : String(e) };
}
