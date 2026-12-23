import {
  BooleanOp,
  OcctError,
  OcctErrorCode,
  TransitionMode,
  type EvolutionData,
  type OcctKernel,
  type ShapeHandle,
  type SurfaceData,
  type Vec3 as OcctVec3,
} from 'occt-wasm';
import {
  HASH_BOUND,
  baseName,
  carryNames,
  dedupe,
  edgeNames,
  historyGroups,
  resolveEdges,
} from './naming.js';
import {
  PROTOCOL_VERSION,
  holeOutline,
  threadProfile,
  planeToWorld,
  type PlaneFrame,
  PLANE_FRAMES,
  validateRequest,
  type GeometryError,
  type GeometryOp,
  type GeometryRequest,
  type Profile,
  type ProfileLoop,
  type Vec2,
  type RequestEnvelope,
  type RequestResultMap,
  type ResponseEnvelope,
  type MeshData,
  type ProjectResult,
  type RequestOf,
  type ShapeId,
  type Vec3,
  type MeasureTarget,
} from '@sparrowcad/protocol';

const OPS: GeometryOp[] = [
  'hello',
  'move',
  'reflect',
  'extrude',
  'revolve',
  'loft',
  'sweep',
  'fuse',
  'cut',
  'fillet',
  'chamfer',
  'shell',
  'draft',
  'offset',
  'defeature',
  'align',
  'thread',
  'bulge',
  'hole',
  'compose',
  'import',
  'project',
  'tessellate',
  'measure',
  'distance',
  'thickness',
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
  /** Face names of each kept shape, in getSubShapes(shape, 'face') order. */
  private faceNames = new Map<ShapeId, string[]>();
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
      case 'revolve':
        return { shape: this.revolve(req) };
      case 'loft':
        return { shape: this.loft(req) };
      case 'sweep':
        return { shape: this.sweepAlong(req) };
      case 'fuse': {
        const ids = req.shapes;
        let acc = { shape: this.get(ids[0]!), names: this.names(ids[0]!) };
        const temp: ShapeHandle[] = [];
        for (const id of ids.slice(1)) {
          const next = { shape: this.get(id), names: this.names(id) };
          const hashes = [acc, next].flatMap((x) =>
            this.k.subShapeHashes(x.shape, 'face', HASH_BOUND),
          );
          const ev = this.k.booleanOp(BooleanOp.Fuse, [acc.shape], [next.shape], {
            simplifyAngularTolerance: 1e-6,
            inputFaceHashes: hashes,
            hashUpperBound: HASH_BOUND,
          });
          const names = carryNames(this.k, ev, [acc, next], () => {}, 'fuse/new');
          acc = { shape: ev.result, names };
          temp.push(ev.result);
        }
        temp.pop();
        for (const h of temp) this.k.release(h);
        return { shape: this.keep(acc.shape, acc.names) };
      }
      case 'cut':
        return { shape: this.cut(req) };
      case 'fillet':
        return { shape: this.edgeOp(req) };
      case 'chamfer':
        return { shape: this.edgeOp(req) };
      case 'shell':
        return { shape: this.shell(req) };
      case 'draft':
        return { shape: this.draft(req) };
      case 'offset':
        return { shape: this.offset(req) };
      case 'defeature':
        return { shape: this.defeature(req) };
      case 'align':
        return { shape: this.align(req) };
      case 'thread':
        return { shape: this.thread(req) };
      case 'bulge':
        return { shape: this.bulge(req) };
      case 'hole':
        return { shape: this.hole(req) };
      case 'move':
        return {
          shape: this.keep(
            this.k.located(this.get(req.shape), placementMatrix(req.position, req.rotation)),
            [...this.names(req.shape)],
          ),
        };
      case 'reflect': {
        const n = {
          x: req.plane === 'YZ' ? 1 : 0,
          y: req.plane === 'XZ' ? 1 : 0,
          z: req.plane === 'XY' ? 1 : 0,
        };
        return {
          shape: this.keep(this.k.mirror(this.get(req.shape), { x: 0, y: 0, z: 0 }, n), [
            ...this.names(req.shape),
          ]),
        };
      }
      case 'compose':
        return { shape: this.compose(req) };
      case 'import':
        return { shape: this.importStep(req) };
      case 'project':
        return this.project(req);
      case 'tessellate':
        return this.tessellate(req.shape, req.tolerance ?? 0.05);
      case 'measure': {
        const s = this.get(req.shape);
        const b = this.k.getBoundingBox(s);
        return {
          volume: this.k.getVolume(s),
          bbox: { min: [b.xmin, b.ymin, b.zmin], max: [b.xmax, b.ymax, b.zmax] },
          solids: this.k.subShapeCount(s, 'solid'),
          thinEdges: this.thinEdges(s),
        };
      }
      case 'distance':
        return this.distance(req);
      case 'thickness':
        return this.thickness(req);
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
          this.faceNames.delete(id);
          released++;
        }
        return { released };
      }
    }
  }

  private extrude(req: Extract<GeometryRequest, { op: 'extrude' }>): ShapeId {
    const frame = profileFrame(req.profile);
    const n = frame.normal;
    let dist = req.depth;
    let shift = 0;
    if (req.direction === 'reverse') dist = -req.depth;
    if (req.direction === 'symmetric') shift = -req.depth / 2;
    const out = this.sweep(
      loopsOf(req.profile),
      { ...frame, origin: add(frame.origin, n, shift) },
      req.name ?? 'extrude',
      (face) =>
        this.k.extrudeWithHistory(
          face,
          n[0] * dist,
          n[1] * dist,
          n[2] * dist,
          this.k.subShapeHashes(face, 'face', HASH_BOUND),
          HASH_BOUND,
        ),
    );
    return this.keep(out.shape, out.names);
  }

  private revolve(req: Extract<GeometryRequest, { op: 'revolve' }>): ShapeId {
    const frame = profileFrame(req.profile);
    const { u, v } = frame;
    const [ox, oy] = req.axis.origin;
    const [dx, dy] = req.axis.direction;
    const point = add(add(frame.origin, u, ox), v, oy);
    const direction = add(scale(u, dx), v, dy);
    const out = this.sweep(loopsOf(req.profile), frame, req.name ?? 'revolve', (face) =>
      this.turn(face, point, direction, req.angle),
    );
    return this.keep(out.shape, out.names);
  }

  /**
   * A solid through each profile's outline in turn. Sides are named after the
   * first outline's curves, caps after its first tag.
   */
  private loft(req: Extract<GeometryRequest, { op: 'loft' }>): ShapeId {
    const name = req.name ?? 'loft';
    const temp: ShapeHandle[] = [];
    const t = <H extends ShapeHandle>(h: H): H => (temp.push(h), h);
    const tagged: { edge: ShapeHandle; tag: string; loop: number }[] = [];
    try {
      const wires = req.profiles.map((profile, i) => {
        const frame = profileFrame(profile);
        const at = (p: Vec2) => {
          const { origin: o, u, v } = frame;
          return xyz([
            o[0] + p[0] * u[0] + p[1] * v[0],
            o[1] + p[0] * u[1] + p[1] * v[1],
            o[2] + p[0] * u[2] + p[1] * v[2],
          ]);
        };
        // Only the first outline's curves name the sides.
        return this.wire(frame.normal, loopsOf(profile)[0]!, at, t, i === 0 ? tagged : [], 0);
      });
      const firstEdges = this.k.getSubShapes(wires[0]!, 'edge').map(t);
      const centres = tagged.map((x) => this.k.getLinearCenterOfMass(x.edge));
      const edgeTag = firstEdges.map((e) => {
        const c = this.k.getLinearCenterOfMass(e);
        let best = 0;
        let bestD = Infinity;
        centres.forEach((m, i) => {
          const d = (m.x - c.x) ** 2 + (m.y - c.y) ** 2 + (m.z - c.z) ** 2;
          if (d < bestD) [best, bestD] = [i, d];
        });
        return tagged[best]?.tag ?? 'edge';
      });
      const cap = [...tagged.map((x) => x.tag)].sort()[0] ?? 'profile';
      let ev: EvolutionData;
      try {
        ev = this.k.loftWithHistory(wires, true, req.ruled ?? false, [], HASH_BOUND);
      } catch (e) {
        throw new ServiceError('CONSTRUCTION_FAILED', `loft failed: ${(e as Error).message}`);
      }
      const names = carryNames(
        this.k,
        ev,
        [],
        (out) => {
          for (const g of historyGroups(ev.edgeGeneratedIndexed))
            if (g.input === 0)
              for (const pos of g.faces) out[pos] ??= `${name}/side:${edgeTag[g.sub] ?? 'edge'}`;
          for (const pos of ev.firstShapeIndexed) out[pos] ??= `${name}/start:${cap}`;
          for (const pos of ev.lastShapeIndexed) out[pos] ??= `${name}/end:${cap}`;
        },
        `${name}/face`,
      );
      return this.keep(ev.result, names);
    } finally {
      for (const h of temp) this.k.release(h);
    }
  }

  /**
   * Moves a profile along a path. Each outline is swept on its own, with
   * square corners where the path turns, and the holes are cut from the
   * outer one. Sides are named after both the profile and the path curves.
   */
  private sweepAlong(req: Extract<GeometryRequest, { op: 'sweep' }>): ShapeId {
    const name = req.name ?? 'sweep';
    const temp: ShapeHandle[] = [];
    const t = <H extends ShapeHandle>(h: H): H => (temp.push(h), h);
    const nearest = (edges: ShapeHandle[], centres: { x: number; y: number; z: number }[]) =>
      edges.map((e) => {
        const c = this.k.getLinearCenterOfMass(e);
        let best = 0;
        let bestD = Infinity;
        centres.forEach((m, i) => {
          const d = (m.x - c.x) ** 2 + (m.y - c.y) ** 2 + (m.z - c.z) ** 2;
          if (d < bestD) [best, bestD] = [i, d];
        });
        return best;
      });
    const solids: Named[] = [];
    try {
      const pathAt = frameAt(
        profileFrame({
          kind: 'polygon',
          plane: req.path.plane,
          offset: req.path.offset,
          points: [],
        }),
      );
      const pathEdges = req.path.segments.map((s) =>
        t(
          s.kind === 'line'
            ? this.k.makeLineEdge(pathAt(s.from), pathAt(s.to))
            : this.k.makeArcEdge(pathAt(s.from), pathAt(s.mid), pathAt(s.to)),
        ),
      );
      const spine = t(this.k.makeWire(pathEdges));
      const spineTags = nearest(
        this.k.getSubShapes(spine, 'edge').map(t),
        pathEdges.map((e) => this.k.getLinearCenterOfMass(e)),
      ).map((i) => req.path.segments[i]?.tag ?? `path${i}`);

      const frame = profileFrame(req.profile);
      const loops = loopsOf(req.profile);
      let cap = 'profile';
      loops.forEach((loop, li) => {
        const tagged: { edge: ShapeHandle; tag: string; loop: number }[] = [];
        const wire = this.wire(frame.normal, loop, frameAt(frame), t, tagged, li);
        if (li === 0) cap = [...tagged.map((x) => x.tag)].sort()[0] ?? cap;
        const edgeTag = nearest(
          this.k.getSubShapes(wire, 'edge').map(t),
          tagged.map((x) => this.k.getLinearCenterOfMass(x.edge)),
        ).map((i) => tagged[i]?.tag ?? 'edge');
        let ev: EvolutionData;
        try {
          ev = this.k.sweepWithHistory(wire, spine, [], HASH_BOUND, {
            transitionMode: TransitionMode.RightCorner,
          });
        } catch (e) {
          throw new ServiceError('CONSTRUCTION_FAILED', `sweep failed: ${(e as Error).message}`);
        }
        const names = carryNames(
          this.k,
          ev,
          [],
          (out) => {
            const sg = ev.spineGeneratedIndexed;
            for (let i = 0; i + 2 < sg.length;) {
              const [spineEdge, profileEdge, count] = [sg[i]!, sg[i + 1]!, sg[i + 2]!];
              const tag = `${edgeTag[profileEdge] ?? 'edge'}.${spineTags[spineEdge] ?? 'path'}`;
              for (const pos of sg.slice(i + 3, i + 3 + count)) out[pos] ??= `${name}/side:${tag}`;
              i += 3 + count;
            }
            for (const g of historyGroups(ev.edgeGeneratedIndexed))
              for (const pos of g.faces) out[pos] ??= `${name}/side:${edgeTag[g.sub] ?? 'edge'}`;
            for (const pos of ev.firstShapeIndexed) out[pos] ??= `${name}/start:${cap}`;
            for (const pos of ev.lastShapeIndexed) out[pos] ??= `${name}/end:${cap}`;
          },
          `${name}/face`,
        );
        solids.push({ shape: ev.result, names });
      });
      if (solids.length === 1) {
        const only = solids.pop()!;
        return this.keep(only.shape, only.names);
      }
      const out = this.cutAll(solids[0]!, solids.slice(1));
      return this.keep(out.shape, out.names);
    } finally {
      for (const h of temp) this.k.release(h);
      for (const s of solids) this.k.release(s.shape);
    }
  }

  private turn(face: ShapeHandle, point: Vec3, direction: Vec3, degrees: number) {
    return this.k.revolveWithHistory(
      face,
      { point: xyz(point), direction: xyz(direction) },
      (degrees * Math.PI) / 180,
      this.k.subShapeHashes(face, 'face', HASH_BOUND),
      HASH_BOUND,
    );
  }

  /**
   * Turns each hole's outline round its axis and cuts it from the shape. The
   * outline lies in the plane through the axis and the sketch's u direction.
   */
  private hole(req: Extract<GeometryRequest, { op: 'hole' }>): ShapeId {
    const body = { shape: this.get(req.shape), names: this.names(req.shape) };
    const name = req.name ?? 'hole';
    const plane = PLANE_FRAMES[req.plane];
    const down = scale(plane.normal, req.flip ? 1 : -1);
    const outline = holeOutline(req.hole);
    const tools: Named[] = [];
    try {
      for (const c of req.centers) {
        const origin = add(planeToWorld(req.plane, c.at), plane.normal, req.start);
        const frame = { origin, u: plane.u, v: down, normal: cross(plane.u, down) };
        const loop: ProfileLoop = {
          kind: 'segments',
          segments: outline.map((s) => ({ ...s, kind: 'line', tag: `${s.tag}.${c.tag}` })),
        };
        tools.push(this.sweep([loop], frame, name, (face) => this.turn(face, origin, down, 360)));
      }
      const out = this.cutAll(body, tools);
      return this.keep(out.shape, out.names);
    } finally {
      for (const t of tools) this.k.release(t.shape);
    }
  }

  /**
   * Makes a face from loops laid out in a frame, sweeps it with `make` and
   * names the result: sides after the curves that made them, caps after the
   * outline's first tag.
   */
  private sweep(
    loops: ProfileLoop[],
    frame: PlaneFrame,
    name: string,
    make: (face: ShapeHandle) => EvolutionData,
  ): Named {
    const at = (p: Vec2) => {
      const { origin: o, u, v } = frame;
      return xyz([
        o[0] + p[0] * u[0] + p[1] * v[0],
        o[1] + p[0] * u[1] + p[1] * v[1],
        o[2] + p[0] * u[2] + p[1] * v[2],
      ]);
    };

    const temp: ShapeHandle[] = [];
    const t = <H extends ShapeHandle>(h: H): H => (temp.push(h), h);
    // Each profile edge we make, with the tag of the curve it came from.
    const tagged: { edge: ShapeHandle; tag: string; loop: number }[] = [];
    try {
      const wires = loops.map((loop, li) => this.wire(frame.normal, loop, at, t, tagged, li));
      let face = t(this.k.makeFace(wires[0]!));
      if (wires.length > 1) face = t(this.k.addHolesInFace(face, wires.slice(1)));

      // Match the face's edges to our tagged edges by their centres.
      const faceEdges = this.k.getSubShapes(face, 'edge').map(t);
      const centres = tagged.map((x) => this.k.getLinearCenterOfMass(x.edge));
      const edgeTag = faceEdges.map((e) => {
        const c = this.k.getLinearCenterOfMass(e);
        let best = 0;
        let bestD = Infinity;
        centres.forEach((m, i) => {
          const d = (m.x - c.x) ** 2 + (m.y - c.y) ** 2 + (m.z - c.z) ** 2;
          if (d < bestD) [best, bestD] = [i, d];
        });
        return tagged[best]?.tag ?? 'edge';
      });
      const outerTags = tagged.filter((x) => x.loop === 0).map((x) => x.tag);
      const cap = [...outerTags].sort()[0] ?? 'profile';

      const ev = make(face);
      const names = carryNames(
        this.k,
        ev,
        [],
        (out) => {
          for (const g of historyGroups(ev.edgeGeneratedIndexed))
            for (const pos of g.faces) out[pos] ??= `${name}/side:${edgeTag[g.sub] ?? 'edge'}`;
          for (const pos of ev.firstShapeIndexed) out[pos] ??= `${name}/start:${cap}`;
          for (const pos of ev.lastShapeIndexed) out[pos] ??= `${name}/end:${cap}`;
        },
        `${name}/face`,
      );
      return { shape: ev.result, names };
    } finally {
      for (const h of temp) this.k.release(h);
    }
  }

  /** Builds a closed wire. Edges go through t() for release and into `tagged`. */
  private wire(
    normal: Vec3,
    loop: ProfileLoop,
    at: (p: Vec2) => { x: number; y: number; z: number },
    t: <H extends ShapeHandle>(h: H) => H,
    tagged: { edge: ShapeHandle; tag: string; loop: number }[],
    li: number,
  ): ShapeHandle {
    if (loop.kind === 'circle') {
      const edge = t(this.k.makeCircleEdge(at(loop.center), xyz(normal), loop.radius));
      tagged.push({ edge, tag: loop.tag ?? `loop${li}`, loop: li });
      return t(this.k.makeWire([edge]));
    }
    const edges = loop.segments.map((s, i) => {
      const edge = t(
        s.kind === 'line'
          ? this.k.makeLineEdge(at(s.from), at(s.to))
          : this.k.makeArcEdge(at(s.from), at(s.mid), at(s.to)),
      );
      tagged.push({ edge, tag: s.tag ?? `loop${li}.${i}`, loop: li });
      return edge;
    });
    return t(this.k.makeWire(edges));
  }

  private cut(req: Extract<GeometryRequest, { op: 'cut' }>): ShapeId {
    const body = { shape: this.get(req.shape), names: this.names(req.shape) };
    const tools = req.tools.map((id) => ({ shape: this.get(id), names: this.names(id) }));
    const out = this.cutAll(body, tools);
    return this.keep(out.shape, out.names);
  }

  /** Cuts tools from a body one by one. The caller owns the inputs and the result. */
  private cutAll(body: Named, tools: Named[]): Named {
    let acc = body;
    const temp: ShapeHandle[] = [];
    try {
      for (const tool of tools) {
        const hashes = [acc, tool].flatMap((x) =>
          this.k.subShapeHashes(x.shape, 'face', HASH_BOUND),
        );
        const ev = this.k.booleanOp(BooleanOp.Cut, [acc.shape], [tool.shape], {
          simplifyAngularTolerance: 1e-6,
          inputFaceHashes: hashes,
          hashUpperBound: HASH_BOUND,
        });
        temp.push(ev.result);
        const names = carryNames(this.k, ev, [acc, tool], () => {}, 'cut/new');
        acc = { shape: ev.result, names };
      }
      temp.pop();
      return acc;
    } finally {
      for (const h of temp) this.k.release(h);
    }
  }

  /** Fillet or chamfer: both replace edges with new faces named after them. */
  private edgeOp(req: Extract<GeometryRequest, { op: 'fillet' | 'chamfer' }>): ShapeId {
    const src = this.get(req.shape);
    const srcNames = this.names(req.shape);
    if (this.k.subShapeCount(src, 'solid') === 0)
      throw new ServiceError('BAD_REQUEST', `${req.op} needs a solid`);
    const name = req.name ?? req.op;
    const all = edgeNames(this.k, src, srcNames);
    const edges = this.k.getSubShapes(src, 'edge');
    try {
      let picked = edges.map((_, i) => i);
      if (req.edges.kind === 'names') {
        const { positions, missing } = resolveEdges(all, req.edges.names);
        if (missing.length)
          throw new ServiceError('NOT_FOUND', `missing edges: ${missing.join(', ')}`);
        picked = positions;
      }
      const hashes = this.k.subShapeHashes(src, 'face', HASH_BOUND);
      const chosen = picked.map((i) => edges[i]!);
      let ev: ReturnType<OcctKernel['filletWithHistory']>;
      try {
        ev =
          req.op === 'fillet'
            ? this.k.filletWithHistory(src, chosen, req.radius, hashes, HASH_BOUND)
            : this.k.chamferWithHistory(src, chosen, req.distance, hashes, HASH_BOUND);
      } catch (e) {
        // A size the edges can't take can also come back as an invalid solid.
        throw new ServiceError('CONSTRUCTION_FAILED', `${req.op} failed: ${(e as Error).message}`);
      }
      const made = req.op === 'fillet' ? 'round' : 'bevel';
      const names = carryNames(
        this.k,
        ev,
        [{ shape: src, names: srcNames }],
        (out) => {
          for (const g of historyGroups(ev.edgeGeneratedIndexed)) {
            const edge = all[g.sub] ?? 'edge';
            for (const pos of g.faces) out[pos] ??= `${name}/${made}:${edge.replaceAll('|', '&')}`;
          }
        },
        `${name}/corner`,
      );
      return this.keep(ev.result, names);
    } finally {
      for (const e of edges) this.k.release(e);
    }
  }

  private shell(req: Extract<GeometryRequest, { op: 'shell' }>): ShapeId {
    const src = this.get(req.shape);
    const srcNames = this.names(req.shape);
    if (this.k.subShapeCount(src, 'solid') === 0)
      throw new ServiceError('BAD_REQUEST', 'shell needs a solid');
    const name = req.name ?? 'shell';
    const { positions, missing } = resolveEdges(srcNames, req.faces);
    if (missing.length) throw new ServiceError('NOT_FOUND', `missing faces: ${missing.join(', ')}`);
    const faces = this.k.getSubShapes(src, 'face');
    try {
      let ev: ReturnType<OcctKernel['shellWithHistory']>;
      try {
        ev = this.k.shellWithHistory(
          src,
          positions.map((i) => faces[i]!),
          req.thickness,
          1e-6,
          this.k.subShapeHashes(src, 'face', HASH_BOUND),
          HASH_BOUND,
        );
      } catch (e) {
        // OCCT's thick solid fails on some rounded bodies (a fillet on every
        // edge, for one). Build the same shell from an inward offset instead.
        const out = this.shellByOffset(
          { shape: src, names: srcNames },
          positions.map((i) => faces[i]!),
          req.thickness,
          name,
        );
        if (!out) throw e;
        return this.keep(out.shape, out.names);
      }
      // An open face becomes the rim and keeps its name; each wall gets an
      // inside face named after it.
      const names = carryNames(
        this.k,
        ev,
        [{ shape: src, names: srcNames }],
        (out) => {
          for (const g of historyGroups(ev.generatedIndexed))
            for (const pos of g.faces)
              out[pos] ??= `${name}/inner:${(srcNames[g.sub] ?? 'face').replaceAll('|', '&')}`;
        },
        `${name}/face`,
      );
      return this.keep(ev.result, names);
    } finally {
      for (const f of faces) this.k.release(f);
    }
  }

  /**
   * A shell as body less its inward offset, opened by pushing each open
   * face's inner copy out through the wall. Only for flat open faces; null
   * when that does not apply or does not give a valid solid.
   */
  private shellByOffset(
    body: Named,
    open: ShapeHandle[],
    thickness: number,
    name: string,
  ): Named | null {
    const temp: ShapeHandle[] = [];
    try {
      const hashes = this.k.subShapeHashes(body.shape, 'face', HASH_BOUND);
      const off = this.k.offsetWithHistory(body.shape, -thickness, 1e-6, hashes, HASH_BOUND);
      temp.push(off.result);
      const inner: Named = {
        shape: off.result,
        names: carryNames(
          this.k,
          off,
          [
            {
              shape: body.shape,
              names: body.names.map((n) => `${name}/inner:${n.replaceAll('|', '&')}`),
            },
          ],
          () => {},
          `${name}/inner`,
        ),
      };
      const innerFaces = this.k.getSubShapes(inner.shape, 'face');
      temp.push(...innerFaces);
      const tools: Named[] = [];
      for (const face of open) {
        if (this.k.surfaceType(face) !== 'plane') return null;
        const uv = this.k.uvBounds(face);
        const n = this.k.surfaceNormal(face, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2);
        const p = this.k.getSurfaceCenterOfMass(face);
        const dot = (a: OcctVec3, b: OcctVec3) => a.x * b.x + a.y * b.y + a.z * b.z;
        const match = innerFaces.find((g) => {
          if (this.k.surfaceType(g) !== 'plane') return false;
          const guv = this.k.uvBounds(g);
          const gn = this.k.surfaceNormal(g, (guv.uMin + guv.uMax) / 2, (guv.vMin + guv.vMax) / 2);
          const q = this.k.getSurfaceCenterOfMass(g);
          const d = dot({ x: q.x - p.x, y: q.y - p.y, z: q.z - p.z }, n);
          return dot(gn, n) > 1 - 1e-9 && Math.abs(d + thickness) < 1e-4 * Math.max(1, thickness);
        });
        if (!match) return null;
        const reach = thickness * 2;
        const tool = this.k.extrude(match, n.x * reach, n.y * reach, n.z * reach);
        temp.push(tool);
        tools.push({
          shape: tool,
          names: new Array(this.k.subShapeCount(tool, 'face')).fill(`${name}/opening`),
        });
      }
      const out = this.cutAll(body, [inner, ...tools]);
      if (!this.k.isValid(out.shape) || this.k.subShapeCount(out.shape, 'solid') !== 1) {
        this.k.release(out.shape);
        return null;
      }
      return out;
    } catch {
      return null;
    } finally {
      for (const h of temp) this.k.release(h);
    }
  }

  /** Edges held by more than two faces: zero thickness, where material only touches. */
  private thinEdges(s: ShapeHandle): number {
    const { offsets } = this.k.ancestorsIndexed(s, 'edge', 'face');
    let n = 0;
    for (let i = 0; i + 1 < offsets.length; i++) if (offsets[i + 1]! - offsets[i]! > 2) n++;
    return n;
  }

  /**
   * Moves faces along their normals. The kernel keeps every face, in order,
   * so names carry over one for one.
   */
  private offset(req: RequestOf<'offset'>): ShapeId {
    const src = this.get(req.shape);
    const srcNames = this.names(req.shape);
    const { positions, missing } = resolveEdges(srcNames, req.faces);
    if (missing.length) throw new ServiceError('NOT_FOUND', `missing faces: ${missing.join(', ')}`);
    const faces = this.k.getSubShapes(src, 'face');
    try {
      let out: ShapeHandle;
      try {
        out = this.k.offsetFaces(
          src,
          positions.map((i) => faces[i]!),
          req.distance,
          1e-6,
        );
      } catch (e) {
        throw new ServiceError('CONSTRUCTION_FAILED', `offset failed: ${(e as Error).message}`);
      }
      if (this.k.subShapeCount(out, 'face') !== srcNames.length) {
        this.k.release(out);
        throw new ServiceError(
          'CONSTRUCTION_FAILED',
          'offset failed: a face moved past its neighbours',
        );
      }
      return this.keep(out, [...srcNames]);
    } finally {
      for (const f of faces) this.k.release(f);
    }
  }

  /**
   * Takes faces out and closes the gap from the faces around them. The kernel
   * gives no history, so each face that is left is named after the input face
   * of the same kind whose centre lies on it: the faces that grew to close the
   * gap still pass through their old centres.
   */
  private defeature(req: RequestOf<'defeature'>): ShapeId {
    const src = this.get(req.shape);
    const srcNames = this.names(req.shape);
    const { positions, missing } = resolveEdges(srcNames, req.faces);
    if (missing.length) throw new ServiceError('NOT_FOUND', `missing faces: ${missing.join(', ')}`);
    const faces = this.k.getSubShapes(src, 'face');
    const temp: ShapeHandle[] = [...faces];
    try {
      let out: ShapeHandle;
      try {
        out = this.k.defeature(
          src,
          positions.map((i) => faces[i]!),
          1e-6,
        );
      } catch (e) {
        throw new ServiceError('CONSTRUCTION_FAILED', `defeature failed: ${(e as Error).message}`);
      }
      const gone = new Set(positions);
      const kept = faces
        .map((f, i) => ({ i, f }))
        .filter(({ i }) => !gone.has(i))
        .map(({ i, f }) => {
          const c = this.k.getSurfaceCenterOfMass(f);
          const v = this.k.makeVertex(c.x, c.y, c.z);
          temp.push(v);
          return { name: srcNames[i]!, kind: this.k.surfaceType(f), v };
        });
      const result = this.k.getSubShapes(out, 'face');
      temp.push(...result);
      const used = new Set<string>();
      const names = result.map((r) => {
        const kind = this.k.surfaceType(r);
        const hit = kept.find(
          (k) => !used.has(k.name) && k.kind === kind && this.k.distanceBetween(k.v, r) < 1e-6,
        );
        if (!hit) return 'defeature/face';
        used.add(hit.name);
        return hit.name;
      });
      return this.keep(out, dedupe(this.k, out, 'face', names));
    } finally {
      for (const h of temp) this.k.release(h);
    }
  }

  /** Lines a face up with a reference face, plane or axis. Faces keep their names. */
  private align(req: RequestOf<'align'>): ShapeId {
    const src = this.get(req.shape);
    const srcNames = this.names(req.shape);
    const ref = req.reference;
    const wanted = 'face' in ref ? [req.face, ref.face] : [req.face];
    const { positions, missing } = resolveEdges(srcNames, wanted);
    if (missing.length) throw new ServiceError('NOT_FOUND', `missing faces: ${missing.join(', ')}`);
    const faces = this.k.getSubShapes(src, 'face');
    try {
      const face = faces[positions[0]!]!;
      const refFace = positions[1] === undefined ? undefined : faces[positions[1]]!;
      return req.to === 'concentric'
        ? this.alignAxis(req, src, srcNames, faces, positions[0]!, refFace)
        : this.alignPlane(req, src, srcNames, face, refFace);
    } finally {
      for (const f of faces) this.k.release(f);
    }
  }

  /** Turns a flat face about a line through its middle: a draft with the pull picked so the face lands on the target plane. */
  private alignPlane(
    req: RequestOf<'align'>,
    src: ShapeHandle,
    srcNames: string[],
    face: ShapeHandle,
    refFace: ShapeHandle | undefined,
  ): ShapeId {
    const flatNormal = (f: ShapeHandle, name: string): V => {
      if (this.k.surfaceType(f) !== 'plane')
        throw new ServiceError('BAD_REQUEST', `${name} is not flat`);
      const uv = this.k.uvBounds(f);
      return vUnit(this.k.surfaceNormal(f, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2));
    };
    const nF = flatNormal(face, req.face);
    const ref = req.reference;
    const r = refFace
      ? flatNormal(refFace, (ref as { face: string }).face)
      : vUnit(xyz((ref as { normal: Vec3 }).normal));
    let nT: V;
    if (req.to === 'parallel') {
      const d = vDot(nF, r);
      if (Math.abs(d) < 1e-9)
        throw new ServiceError('BAD_REQUEST', `${req.face} is square to the reference`);
      nT = vScale(r, Math.sign(d));
    } else {
      const along = vSub(nF, vScale(r, vDot(nF, r)));
      if (vLen(along) < 1e-9)
        throw new ServiceError('BAD_REQUEST', `${req.face} is parallel to the reference`);
      nT = vUnit(along);
    }
    const turn = Math.acos(Math.min(1, Math.max(-1, vDot(nF, nT))));
    if (turn < 1e-9) return this.keep(this.k.copy(src), [...srcNames]);
    // The face turns about k, a line in its plane through its middle. A draft
    // pivots about where the face crosses its neutral plane and leaves the face
    // at `angle` to the pull, so pick a pull square to k at that angle to nT.
    const k = vUnit(vCross(nF, nT));
    const u = vUnit(vCross(nT, k));
    const c = this.k.getSurfaceCenterOfMass(face);
    const hashes = this.k.subShapeHashes(src, 'face', HASH_BOUND);
    let last = 'the face runs into the part';
    for (const angle of [0.5, -0.5, 0.2, -0.2]) {
      const pull = vAdd(vScale(u, Math.cos(angle)), vScale(nT, Math.sin(angle)));
      let ev: EvolutionData;
      try {
        ev = this.k.draftWithHistory(src, [face], angle, pull, hashes, HASH_BOUND, {
          origin: c,
          normal: pull,
        });
      } catch (e) {
        last = (e as Error).message;
        continue;
      }
      const solids = (x: ShapeHandle) => this.k.subShapeCount(x, 'solid');
      if (!this.k.isValid(ev.result) || solids(ev.result) !== solids(src)) {
        this.k.release(ev.result);
        continue;
      }
      const names = carryNames(
        this.k,
        ev,
        [{ shape: src, names: srcNames }],
        (out) => {
          for (const g of historyGroups(ev.generatedIndexed))
            if (g.input === 0) for (const pos of g.faces) out[pos] ??= srcNames[g.sub];
        },
        'align/face',
      );
      // A turn too far can leave a valid solid with the face somewhere else.
      const after = this.k.getSubShapes(ev.result, 'face');
      const moved = after[names.indexOf(req.face)];
      const landed =
        moved !== undefined &&
        this.k.surfaceType(moved) === 'plane' &&
        vDot(flatNormal(moved, req.face), nT) > 1 - 1e-9;
      for (const f of after) this.k.release(f);
      if (landed) return this.keep(ev.result, names);
      this.k.release(ev.result);
    }
    throw new ServiceError('CONSTRUCTION_FAILED', `align failed: ${last}`);
  }

  /**
   * Slides a round face, with the faces around it on its axis, until its axis
   * lies on the reference axis. The hole or boss is filled in, worked out as
   * the difference, moved, and taken away or added again.
   */
  private alignAxis(
    req: RequestOf<'align'>,
    src: ShapeHandle,
    srcNames: string[],
    faces: ShapeHandle[],
    at: number,
    refFace: ShapeHandle | undefined,
  ): ShapeId {
    const axisOf = (f: ShapeHandle, name: string) => {
      const d = this.k.surfaceData(f);
      if (d.kind !== 'cylinder') throw new ServiceError('BAD_REQUEST', `${name} is not round`);
      return { o: d.location, a: vUnit(d.axis) };
    };
    const own = axisOf(faces[at]!, req.face);
    const ref = req.reference;
    const target = refFace
      ? axisOf(refFace, (ref as { face: string }).face)
      : (() => {
          const a = (ref as { axis: { origin: Vec3; direction: Vec3 } }).axis;
          return { o: xyz(a.origin), a: vUnit(xyz(a.direction)) };
        })();
    if (vLen(vCross(own.a, target.a)) > 1e-6)
      throw new ServiceError('BAD_REQUEST', `${req.face} and the reference point different ways`);
    const gap = vSub(target.o, own.o);
    const shift = vSub(gap, vScale(own.a, vDot(gap, own.a)));
    if (vLen(shift) < 1e-9) return this.keep(this.k.copy(src), [...srcNames]);

    const region = this.coaxial(src, faces, at, own);
    if (region.size === faces.length)
      throw new ServiceError('BAD_REQUEST', `${req.face} is the whole body: move the body instead`);
    const temp: ShapeHandle[] = [];
    try {
      let filled: ShapeHandle;
      try {
        filled = this.k.defeature(
          src,
          [...region].map((i) => faces[i]!),
          1e-6,
        );
      } catch (e) {
        throw new ServiceError('CONSTRUCTION_FAILED', `align failed: ${(e as Error).message}`);
      }
      temp.push(filled);
      const hole = this.k.getVolume(filled) > this.k.getVolume(src);
      let out: ShapeHandle;
      try {
        const lump = hole ? this.k.cut(filled, src) : this.k.cut(src, filled);
        temp.push(lump);
        const moved = this.k.translate(lump, shift.x, shift.y, shift.z);
        temp.push(moved);
        const joined = hole ? this.k.cut(filled, moved) : this.k.fuse(filled, moved);
        temp.push(joined);
        // Filling and cutting leaves seams where the hole was: merge them away.
        out = this.k.unifySameDomain(joined);
      } catch (e) {
        throw new ServiceError('CONSTRUCTION_FAILED', `align failed: ${(e as Error).message}`);
      }
      const solids = (x: ShapeHandle) => this.k.subShapeCount(x, 'solid');
      if (!this.k.isValid(out) || solids(out) !== solids(src)) {
        this.k.release(out);
        throw new ServiceError(
          'CONSTRUCTION_FAILED',
          'align failed: the moved face runs into the part',
        );
      }
      // Name result faces by points sampled inside each source face, moved
      // along with the region.
      const samples = faces.map((f, i) => {
        const by = region.has(i) ? shift : { x: 0, y: 0, z: 0 };
        const pts = this.facePoints(f).map((p) => {
          const v = this.k.makeVertex(p.x + by.x, p.y + by.y, p.z + by.z);
          temp.push(v);
          return v;
        });
        return { name: srcNames[i]!, kind: this.k.surfaceType(f), pts };
      });
      const result = this.k.getSubShapes(out, 'face');
      temp.push(...result);
      const used = new Set<string>();
      const names = result.map((r) => {
        const kind = this.k.surfaceType(r);
        const hit = samples.find(
          (s) =>
            !used.has(s.name) &&
            s.kind === kind &&
            s.pts.some((v) => this.k.distanceBetween(v, r) < 1e-6),
        );
        if (!hit) return 'align/face';
        used.add(hit.name);
        return hit.name;
      });
      return this.keep(out, dedupe(this.k, out, 'face', names));
    } finally {
      for (const h of temp) this.k.release(h);
    }
  }

  /**
   * The faces that make up a hole or boss around face `at`: those joined to it
   * that share its axis (round faces) or close it off square to the axis
   * within its reach (a bottom, a top, a counterbore seat).
   */
  private coaxial(
    src: ShapeHandle,
    faces: ShapeHandle[],
    at: number,
    axis: { o: V; a: V },
  ): Set<number> {
    const { offsets, values } = this.k.ancestorsIndexed(src, 'edge', 'face');
    const near = faces.map(() => new Set<number>());
    for (let e = 0; e + 1 < offsets.length; e++) {
      const held = Array.from(values.subarray(offsets[e]!, offsets[e + 1]!));
      for (const a of held) for (const b of held) if (a !== b) near[a]!.add(b);
    }
    const reach = (i: number) => {
      const vs = this.k.getSubShapes(faces[i]!, 'vertex');
      try {
        return Math.max(
          0,
          ...vs.map((v) => vLen(vCross(vSub(this.k.vertexPosition(v), axis.o), axis.a))),
        );
      } finally {
        for (const v of vs) this.k.release(v);
      }
    };
    const onAxis = (i: number) => {
      const d = this.k.surfaceData(faces[i]!);
      if (d.kind === 'cylinder' || d.kind === 'cone' || d.kind === 'torus')
        return (
          vLen(vCross(vUnit(d.axis), axis.a)) < 1e-6 &&
          vLen(vCross(vSub(d.location, axis.o), axis.a)) < 1e-6
        );
      return false;
    };
    const square = (i: number) => {
      const d = this.k.surfaceData(faces[i]!);
      return d.kind === 'plane' && vLen(vCross(vUnit(d.normal), axis.a)) < 1e-6;
    };
    // A flat face belongs when it stays within the round faces around it.
    const closes = (j: number) =>
      square(j) && reach(j) <= Math.max(0, ...[...near[j]!].filter(onAxis).map(reach)) + 1e-6;
    const region = new Set([at]);
    for (let grew = true; grew;) {
      grew = false;
      for (const i of [...region])
        for (const j of near[i]!)
          if (!region.has(j) && (onAxis(j) || closes(j))) {
            region.add(j);
            grew = true;
          }
    }
    return region;
  }

  /** A few points inside a face: its middle and a grid across its bounds. */
  private facePoints(f: ShapeHandle): OcctVec3[] {
    const uv = this.k.uvBounds(f);
    const out: OcctVec3[] = [this.k.getSurfaceCenterOfMass(f)];
    for (const s of [0.25, 0.5, 0.75])
      for (const t of [0.25, 0.5, 0.75])
        out.push(
          this.k.pointOnSurface(
            f,
            uv.uMin + (uv.uMax - uv.uMin) * s,
            uv.vMin + (uv.vMax - uv.vMin) * t,
          ),
        );
    return out.filter((p) => {
      const v = this.k.makeVertex(p.x, p.y, p.z);
      try {
        return this.k.distanceBetween(v, f) < 1e-7;
      } finally {
        this.k.release(v);
      }
    });
  }

  /** Tilts faces about a neutral plane. Drafted faces keep their names. */
  private draft(req: Extract<GeometryRequest, { op: 'draft' }>): ShapeId {
    const src = this.get(req.shape);
    const srcNames = this.names(req.shape);
    const { positions, missing } = resolveEdges(srcNames, req.faces);
    if (missing.length) throw new ServiceError('NOT_FOUND', `missing faces: ${missing.join(', ')}`);
    const frame = profileFrame({
      kind: 'polygon',
      plane: req.plane,
      offset: req.offset,
      points: [],
    });
    const faces = this.k.getSubShapes(src, 'face');
    try {
      let ev: EvolutionData;
      try {
        ev = this.k.draftWithHistory(
          src,
          positions.map((i) => faces[i]!),
          (req.angle * Math.PI) / 180,
          xyz(frame.normal),
          this.k.subShapeHashes(src, 'face', HASH_BOUND),
          HASH_BOUND,
          { origin: xyz(frame.origin), normal: xyz(frame.normal) },
        );
      } catch (e) {
        throw new ServiceError('CONSTRUCTION_FAILED', `draft failed: ${(e as Error).message}`);
      }
      const names = carryNames(
        this.k,
        ev,
        [{ shape: src, names: srcNames }],
        (out) => {
          // The kernel reports a tilted face as made from the original.
          for (const g of historyGroups(ev.generatedIndexed))
            if (g.input === 0) for (const pos of g.faces) out[pos] ??= srcNames[g.sub];
        },
        `${req.name ?? 'draft'}/face`,
      );
      return this.keep(ev.result, names);
    } finally {
      for (const f of faces) this.k.release(f);
    }
  }

  /**
   * Swaps a flat face for a smooth one through its edges: fills the edges
   * with a surface through a point `height` off the face's middle, closes it
   * with a copy of the face, and adds or takes away that cap.
   */
  private bulge(req: RequestOf<'bulge'>): ShapeId {
    const src = this.get(req.shape);
    const srcNames = this.names(req.shape);
    const name = req.name ?? 'bulge';
    const { positions, missing } = resolveEdges(srcNames, [req.face]);
    if (missing.length) throw new ServiceError('NOT_FOUND', `missing faces: ${missing.join(', ')}`);
    const faces = this.k.getSubShapes(src, 'face');
    const made: ShapeHandle[] = [];
    try {
      const face = faces[positions[0]!]!;
      if (this.k.surfaceType(face) !== 'plane')
        throw new ServiceError('BAD_REQUEST', `${req.face} is not flat`);
      const wires = this.k.getSubShapes(face, 'wire');
      made.push(...wires);
      if (wires.length !== 1) throw new ServiceError('BAD_REQUEST', `${req.face} has holes`);
      const uv = this.k.uvBounds(face);
      const n = this.k.surfaceNormal(face, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2);
      const c = this.k.getSurfaceCenterOfMass(face);
      const h = req.height;
      const flat = this.k.copy(face);
      made.push(flat);
      const edges = this.k.getSubShapes(flat, 'edge');
      made.push(...edges);
      let cap: ShapeHandle;
      try {
        const top = this.k.fillSurface(edges, {
          points: [{ x: c.x + n.x * h, y: c.y + n.y * h, z: c.z + n.z * h }],
        });
        made.push(top);
        cap = this.k.sewAndSolidify([flat, top], 1e-4);
        made.push(cap);
        if (this.k.getVolume(cap) < 0) {
          cap = this.k.reverseShape(cap);
          made.push(cap);
        }
      } catch (e) {
        if (e instanceof ServiceError) throw e;
        throw new ServiceError('CONSTRUCTION_FAILED', `bulge failed: ${(e as Error).message}`);
      }
      // The cap's faces in order: find which one is the copy of the flat face.
      const capFaces = this.k.getSubShapes(cap, 'face');
      made.push(...capFaces);
      const capNames = capFaces.map((f) =>
        this.k.surfaceType(f) === 'plane' ? req.face : `${name}/top`,
      );
      const body = { shape: src, names: srcNames };
      const tool = { shape: cap, names: capNames };
      const hashes = [body, tool].flatMap((x) =>
        this.k.subShapeHashes(x.shape, 'face', HASH_BOUND),
      );
      let ev: EvolutionData;
      try {
        ev = this.k.booleanOp(h > 0 ? BooleanOp.Fuse : BooleanOp.Cut, [src], [cap], {
          fuzzyValue: 1e-4,
          simplifyAngularTolerance: 1e-6,
          inputFaceHashes: hashes,
          hashUpperBound: HASH_BOUND,
        });
      } catch (e) {
        throw new ServiceError('CONSTRUCTION_FAILED', `bulge failed: ${(e as Error).message}`);
      }
      const names = carryNames(this.k, ev, [body, tool], () => {}, `${name}/top`);
      const solids = (x: ShapeHandle) => this.k.subShapeCount(x, 'solid');
      // One more curved face than before: the same feature may have bulged others.
      const tops = (list: string[]) => list.filter((n) => baseName(n) === `${name}/top`).length;
      if (
        tops(names) <= tops(srcNames) ||
        !this.k.isValid(ev.result) ||
        solids(ev.result) !== solids(src)
      ) {
        this.k.release(ev.result);
        throw new ServiceError(
          'CONSTRUCTION_FAILED',
          'bulge failed: the new face runs into the part',
        );
      }
      return this.keep(ev.result, names);
    } finally {
      for (const f of faces) this.k.release(f);
      for (const m of made) this.k.release(m);
    }
  }

  /** Cuts an ISO metric thread into a cylindrical face, along its whole length. */
  private thread(req: Extract<GeometryRequest, { op: 'thread' }>): ShapeId {
    const src = this.get(req.shape);
    const srcNames = this.names(req.shape);
    const name = req.name ?? 'thread';
    const { positions, missing } = resolveEdges(srcNames, [req.face]);
    if (missing.length) throw new ServiceError('NOT_FOUND', `missing faces: ${missing.join(', ')}`);
    const faces = this.k.getSubShapes(src, 'face');
    let groove: ShapeHandle | undefined;
    try {
      const face = faces[positions[0]!]!;
      if (this.k.surfaceType(face) !== 'cylinder')
        throw new ServiceError('BAD_REQUEST', `${req.face} is not round`);
      const cyl = this.k.surfaceData(face) as Extract<SurfaceData, { kind: 'cylinder' }>;
      const uv = this.k.uvBounds(face);
      const [um, vm] = [(uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2];
      const n = this.k.surfaceNormal(face, um, vm);
      const a = cyl.axis;
      const at = (v: number) => ({
        x: cyl.location.x + a.x * v,
        y: cyl.location.y + a.y * v,
        z: cyl.location.z + a.z * v,
      });
      // The normal points out of the material: away from the axis on a shaft.
      const x = cyl.xDirection;
      const y = { x: a.y * x.z - a.z * x.y, y: a.z * x.x - a.x * x.z, z: a.x * x.y - a.y * x.x };
      const radial = {
        x: Math.cos(um) * x.x + Math.sin(um) * y.x,
        y: Math.cos(um) * x.y + Math.sin(um) * y.y,
        z: Math.cos(um) * x.z + Math.sin(um) * y.z,
      };
      const inside = n.x * radial.x + n.y * radial.y + n.z * radial.z < 0;
      const g = threadProfile(cyl.radius, req.pitch, inside);
      if (g.rootRadius <= 0)
        throw new ServiceError('BAD_REQUEST', 'the pitch is too coarse for this face');
      try {
        groove = this.k.threadGroove(at(uv.vMin), a, { ...g, length: uv.vMax - uv.vMin });
      } catch (e) {
        throw new ServiceError('CONSTRUCTION_FAILED', `thread failed: ${(e as Error).message}`);
      }
      // Faces come as cover, lower flank, root, upper flank per patch, then the two ends.
      const count = this.k.subShapeCount(groove, 'face');
      // The crest that is left of the face keeps the face's name.
      const kinds = [null, 'flank:lower', 'root', 'flank:upper'];
      const names = Array.from({ length: count }, (_, i) =>
        i >= count - 2 ? `${name}/end` : kinds[i % 4] ? `${name}/${kinds[i % 4]}` : req.face,
      );
      const tools: Named[] = [{ shape: groove, names }];
      if (req.leadIn) {
        const depth = Math.abs(g.rootRadius - g.coverRadius);
        for (const [v, inward] of [
          [uv.vMin, a],
          [uv.vMax, { x: -a.x, y: -a.y, z: -a.z }],
        ] as const) {
          if (!this.openEnd(src, face, at(v), a, cyl.radius, inside)) continue;
          const o = at(v);
          tools.push(
            this.leadTool(
              [o.x, o.y, o.z],
              [radial.x, radial.y, radial.z],
              [inward.x, inward.y, inward.z],
              cyl.radius,
              depth,
              inside,
              name,
            ),
          );
        }
      }
      try {
        const out = this.cutAll({ shape: src, names: srcNames }, tools);
        return this.keep(out.shape, out.names);
      } finally {
        for (const t of tools.slice(1)) this.k.release(t.shape);
      }
    } finally {
      for (const f of faces) this.k.release(f);
      if (groove !== undefined) this.k.release(groove);
    }
  }

  /**
   * True when the end of a round face at `end` is open: the flat face across
   * it stays inside the shaft's circle, or reaches outside the bore's. A
   * shoulder, a blind hole's floor or a rounded end is not.
   */
  private openEnd(
    src: ShapeHandle,
    face: ShapeHandle,
    end: { x: number; y: number; z: number },
    axis: { x: number; y: number; z: number },
    radius: number,
    inside: boolean,
  ): boolean {
    const tol = 1e-6 * (1 + radius);
    const near = this.k.adjacentFaces(src, face);
    try {
      for (const nb of near) {
        if (this.k.surfaceType(nb) !== 'plane') continue;
        const verts = this.k.getSubShapes(nb, 'vertex');
        try {
          let level = true;
          let far = 0;
          for (const vtx of verts) {
            const p = this.k.vertexPosition(vtx);
            const d = { x: p.x - end.x, y: p.y - end.y, z: p.z - end.z };
            const along = d.x * axis.x + d.y * axis.y + d.z * axis.z;
            if (Math.abs(along) > 1e-6 * (1 + Math.abs(radius))) level = false;
            const r = Math.hypot(d.x - along * axis.x, d.y - along * axis.y, d.z - along * axis.z);
            far = Math.max(far, r);
          }
          if (level && verts.length) return inside ? far > radius + tol : far <= radius + tol;
        } finally {
          for (const vtx of verts) this.k.release(vtx);
        }
      }
      return false;
    } finally {
      for (const nb of near) this.k.release(nb);
    }
  }

  /**
   * A ring that cuts a 45° chamfer `depth` deep into the edge of a round face
   * at `origin`, running `inward` along the axis. On a shaft it takes off the
   * outside corner; in a bore it opens the mouth. The faces it leaves are
   * named `<name>/lead`.
   */
  private leadTool(
    origin: Vec3,
    radial: Vec3,
    inward: Vec3,
    radius: number,
    depth: number,
    inside: boolean,
    name: string,
  ): Named {
    // A little past each end so no tool face lies on the part's faces.
    const e = Math.max(0.01, depth * 0.1);
    const root = inside ? radius + depth : radius - depth;
    // In (radial, inward) coordinates; the long side is the chamfer.
    const pts: Vec2[] = inside
      ? [
          [root + e, -e],
          [radius - e, -e],
          [radius - e, depth + e],
        ]
      : [
          [root - e, -e],
          [radius + e, depth + e],
          [radius + e, -e],
        ];
    const loop: ProfileLoop = {
      kind: 'segments',
      segments: pts.map((p, i) => ({
        kind: 'line',
        from: p,
        to: pts[(i + 1) % 3]!,
        tag: i === (inside ? 2 : 0) ? 'lead' : `s${i}`,
      })),
    };
    const frame = { origin, u: radial, v: inward, normal: cross(radial, inward) };
    const tool = this.sweep([loop], frame, name, (f) => this.turn(f, origin, inward, 360));
    return {
      shape: tool.shape,
      names: tool.names.map((n) => (n.includes(':lead') ? `${name}/lead` : n)),
    };
  }

  private compose(req: RequestOf<'compose'>): ShapeId {
    const moved: ShapeHandle[] = [];
    const names: string[] = [];
    for (const p of req.parts) {
      moved.push(this.k.located(this.get(p.shape), placementMatrix(p.position, p.rotation)));
      for (const n of this.names(p.shape)) names.push((p.prefix ?? '') + n);
    }
    const out = this.k.makeCompound(moved);
    for (const h of moved) this.k.release(h);
    return this.keep(out, dedupe(this.k, out, 'face', names));
  }

  /** A STEP file's solids, turned so the chosen axis points up, faces named in file order. */
  private importStep(req: RequestOf<'import'>): ShapeId {
    let read: ShapeHandle;
    try {
      read = this.k.importStep(req.data);
    } catch (e) {
      throw new ServiceError(
        'BAD_REQUEST',
        `could not read this STEP file: ${(e as Error).message}`,
      );
    }
    const solids = this.k.getSubShapes(read, 'solid');
    if (!solids.length) {
      this.k.release(read);
      throw new ServiceError('BAD_REQUEST', 'no solids in this STEP file');
    }
    let shape = solids.length === 1 ? solids[0]! : this.k.makeCompound(solids);
    for (const h of solids) if (h !== shape) this.k.release(h);
    this.k.release(read);
    const turn = importTurn(req.up ?? 'Z');
    if (turn) {
      const turned = this.k.transform(shape, turn);
      this.k.release(shape);
      shape = turned;
    }
    const name = req.name ?? 'import';
    const count = this.k.subShapeCount(shape, 'face');
    return this.keep(
      shape,
      Array.from({ length: count }, (_, i) => `${name}/face:${i + 1}`),
    );
  }

  /** Hidden-line removal, then each kind of line sampled into flat segments. */
  private project(req: RequestOf<'project'>): ProjectResult {
    const unit = (v: Vec3) => xyz(scale(v, 1 / Math.hypot(...v)));
    const view = this.k.projectEdges(
      this.get(req.shape),
      xyz([0, 0, 0]),
      unit(req.toward),
      unit(req.right),
    );
    const tol = req.tolerance ?? 0.05;
    const segments = (hs: ShapeHandle[]) => {
      const out: number[] = [];
      // An empty kind of line comes back as no shape at all.
      for (const h of hs.filter((h) => h)) {
        const w = this.k.wireframe(h, { deflection: tol });
        const g = w.edgeGroups;
        const p = w.points;
        for (let i = 0; i < g.length; i += 3) {
          const end = g[i]! + g[i + 1]!;
          for (let a = g[i]!; a + 5 < end; a += 3) out.push(p[a]!, p[a + 1]!, p[a + 3]!, p[a + 4]!);
        }
      }
      return new Float32Array(out);
    };
    // Tangent ("smooth") edges are left out, as drawings usually do.
    const result = {
      visible: segments([view.visibleSharp, view.visibleOutline]),
      hidden: segments([view.hiddenSharp, view.hiddenOutline]),
    };
    for (const h of Object.values(view)) if (h) this.k.release(h);
    return result;
  }

  private distance(req: RequestOf<'distance'>): RequestResultMap['distance'] {
    const src = this.get(req.shape);
    const made: ShapeHandle[] = [];
    try {
      const pick = (t: MeasureTarget) => {
        let h: ShapeHandle;
        if ('point' in t) h = this.k.makeVertex(...t.point);
        else if ('face' in t) {
          const faces = this.k.getSubShapes(src, 'face');
          made.push(...faces);
          const { positions, missing } = resolveEdges(this.names(req.shape), [t.face]);
          if (missing.length) throw new ServiceError('NOT_FOUND', `missing faces: ${t.face}`);
          return faces[positions[0]!]!;
        } else {
          const edges = this.k.getSubShapes(src, 'edge');
          made.push(...edges);
          const all = edgeNames(this.k, src, this.names(req.shape));
          const { positions, missing } = resolveEdges(all, [t.edge]);
          if (missing.length) throw new ServiceError('NOT_FOUND', `missing edges: ${t.edge}`);
          return edges[positions[0]!]!;
        }
        made.push(h);
        return h;
      };
      const a = pick(req.a);
      const b = pick(req.b);
      const distance = this.k.distanceBetween(a, b);
      // A plane by its normal, a line by its direction.
      const dir = (t: MeasureTarget, h: ShapeHandle) => {
        if ('face' in t) {
          const d = this.k.surfaceData(h);
          return d.kind === 'plane' ? { plane: true, v: d.normal } : null;
        }
        if ('edge' in t) {
          const d = this.k.curveData(h);
          return d.kind === 'line' ? { plane: false, v: d.direction } : null;
        }
        return null;
      };
      const da = dir(req.a, a);
      const db = dir(req.b, b);
      if (!da || !db) return { distance };
      return { distance, angle: angleBetween(da, db) };
    } finally {
      for (const h of made) this.k.release(h);
    }
  }

  private thickness(req: RequestOf<'thickness'>): RequestResultMap['thickness'] {
    const src = this.get(req.shape);
    const { positions, missing } = resolveEdges(this.names(req.shape), [req.face]);
    if (missing.length) throw new ServiceError('NOT_FOUND', `missing faces: ${req.face}`);
    const faces = this.k.getSubShapes(src, 'face');
    try {
      const face = faces[positions[0]!]!;
      const { u, v } = this.k.uvFromPoint(face, xyz(req.at));
      const n = this.k.surfaceNormal(face, u, v);
      // surfaceNormal takes the face's orientation into account: it points out.
      const len = Math.hypot(n.x, n.y, n.z) || 1;
      const into: Vec3 = [-n.x / len, -n.y / len, -n.z / len];
      const start: Vec3 = [
        req.at[0] + into[0] * THICK_START,
        req.at[1] + into[1] * THICK_START,
        req.at[2] + into[2] * THICK_START,
      ];
      const hit = this.k.castRays(src, [
        {
          origin: xyz(start),
          direction: xyz([into[0] * THICK_REACH, into[1] * THICK_REACH, into[2] * THICK_REACH]),
        },
      ])[0];
      if (!hit) return { thickness: null };
      return {
        thickness: hit.distance + THICK_START,
        exit: [hit.point.x, hit.point.y, hit.point.z],
      };
    } finally {
      for (const f of faces) this.k.release(f);
    }
  }

  private tessellate(id: ShapeId, tolerance: number): MeshData {
    const s = this.get(id);
    const faces = this.names(id);
    const mesh = this.k.meshShape(s, { linearDeflection: tolerance, angularDeflection: 0.3 });
    const wire = this.k.wireframe(s, { deflection: tolerance });
    const edgeNameList = edgeNames(this.k, s, faces);

    const fg = mesh.faceGroups ?? new Int32Array();
    const fi = mesh.faceGroupsIndexed ?? new Int32Array();
    const faceRanges = new Uint32Array((fg.length / 3) * 2);
    const faceNames: string[] = [];
    for (let i = 0; i * 3 < fg.length; i++) {
      faceRanges[i * 2] = fg[i * 3]!;
      faceRanges[i * 2 + 1] = fg[i * 3 + 1]!;
      faceNames.push(faces[fi[i]!] ?? 'face');
    }

    // Wireframe comes back as polylines; turn them into line segment pairs.
    // edgeGroups holds [floatStart, floatCount, hash] per edge.
    const segs: number[] = [];
    const g = wire.edgeGroups;
    const p = wire.points;
    const edgeRanges = new Uint32Array((g.length / 3) * 2);
    const edgeNamesOut: string[] = [];
    for (let i = 0; i < g.length; i += 3) {
      const first = segs.length / 6;
      const start = g[i]!;
      const end = start + g[i + 1]!;
      for (let a = start; a + 5 < end; a += 3) {
        segs.push(p[a]!, p[a + 1]!, p[a + 2]!, p[a + 3]!, p[a + 4]!, p[a + 5]!);
      }
      edgeRanges[(i / 3) * 2] = first;
      edgeRanges[(i / 3) * 2 + 1] = segs.length / 6 - first;
      edgeNamesOut.push(edgeNameList[wire.edgeGroupsIndexed[i / 3]!] ?? 'edge');
    }
    return {
      positions: mesh.positions,
      normals: mesh.normals,
      indices: mesh.indices,
      edges: new Float32Array(segs),
      faceRanges,
      faceNames,
      edgeRanges,
      edgeNames: edgeNamesOut,
    };
  }

  /** Face names of a kept shape. */
  private names(id: ShapeId): string[] {
    this.get(id);
    return this.faceNames.get(id) ?? [];
  }

  private get(id: ShapeId): ShapeHandle {
    const h = this.shapes.get(id);
    if (h === undefined) throw new ServiceError('NOT_FOUND', `no shape ${id}`);
    return h;
  }

  private keep(h: ShapeHandle, names: string[]): ShapeId {
    const id = `s${this.nextShape++}`;
    this.shapes.set(id, h);
    this.faceNames.set(id, names);
    return id;
  }
}

const xyz = (p: Vec3) => ({ x: p[0], y: p[1], z: p[2] });
type V = OcctVec3;
const vDot = (a: V, b: V) => a.x * b.x + a.y * b.y + a.z * b.z;
const vCross = (a: V, b: V): V => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const vAdd = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const vSub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const vScale = (a: V, k: number): V => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const vLen = (a: V) => Math.hypot(a.x, a.y, a.z);
const vUnit = (a: V): V => vScale(a, 1 / vLen(a));

/**
 * The 3x4 row-major turn that brings a file's `up` axis to +Z, or null for Z.
 * Y up: a quarter turn about X (y to z, z to -y). X up: a quarter turn about
 * Y the other way (x to z, z to -x).
 */
function importTurn(up: 'X' | 'Y' | 'Z'): number[] | null {
  if (up === 'Y') return [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0];
  if (up === 'X') return [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0];
  return null;
}

/** A thickness ray starts this far inside the face, so it can't hit the face it leaves. */
const THICK_START = 1e-4;
const THICK_REACH = 1e6;

/**
 * Degrees from 0 to 90 between two planes (by normal) or lines (by
 * direction), or between a plane and a line.
 */
export function angleBetween(
  a: { plane: boolean; v: OcctVec3 },
  b: { plane: boolean; v: OcctVec3 },
): number {
  const la = Math.hypot(a.v.x, a.v.y, a.v.z);
  const lb = Math.hypot(b.v.x, b.v.y, b.v.z);
  const cos = Math.min(1, Math.abs(a.v.x * b.v.x + a.v.y * b.v.y + a.v.z * b.v.z) / (la * lb));
  const deg = (Math.acos(cos) * 180) / Math.PI;
  return a.plane === b.plane ? deg : 90 - deg;
}

/** A 3x4 row-major matrix from a position and a unit quaternion x y z w. */
function placementMatrix(t: Vec3, q: readonly [number, number, number, number]): number[] {
  const [x, y, z, w] = q;
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - z * w),
    2 * (x * z + y * w),
    t[0],
    2 * (x * y + z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z - x * w),
    t[1],
    2 * (x * z - y * w),
    2 * (y * z + x * w),
    1 - 2 * (x * x + y * y),
    t[2],
  ];
}
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** A shape handle with its face names. */
interface Named {
  shape: ShapeHandle;
  names: string[];
}

/** A profile's plane, moved `offset` along its normal. */
/** Maps plane (u, v) coordinates to world points. */
function frameAt(frame: PlaneFrame) {
  const { origin: o, u, v } = frame;
  return (p: Vec2) =>
    xyz([
      o[0] + p[0] * u[0] + p[1] * v[0],
      o[1] + p[0] * u[1] + p[1] * v[1],
      o[2] + p[0] * u[2] + p[1] * v[2],
    ]);
}

function profileFrame(profile: Profile): PlaneFrame {
  const f = PLANE_FRAMES[profile.plane];
  return { ...f, origin: add(f.origin, f.normal, profile.offset ?? 0) };
}

/** A profile's outlines, outer first. A polygon becomes lines tagged e0, e1, ... */
function loopsOf(profile: Profile): ProfileLoop[] {
  if (profile.kind === 'region') return [profile.outer, ...profile.holes];
  const pts = profile.points;
  return [
    {
      kind: 'segments',
      segments: pts.map((p, i) => ({
        kind: 'line',
        from: p,
        to: pts[(i + 1) % pts.length]!,
        tag: `e${i}`,
      })),
    },
  ];
}

function toError(e: unknown): GeometryError {
  if (e instanceof ServiceError) return { code: e.code, message: e.message };
  if (e instanceof OcctError) {
    const failed =
      e.code === OcctErrorCode.ConstructionFailed || e.code === OcctErrorCode.BooleanFailed;
    return { code: failed ? 'CONSTRUCTION_FAILED' : 'INTERNAL', message: e.message };
  }
  return { code: 'INTERNAL', message: e instanceof Error ? e.message : String(e) };
}
