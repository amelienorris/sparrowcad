import {
  GeometryServiceError,
  HOLE_LEAD,
  PLANE_FRAMES,
  countersinkDepth,
  type HoleCenter,
  type HoleSpec,
  type PlaneId,
  type Vec3,
  type Axis2,
  type Profile,
  type Vec2,
  type GeometryClient,
  type MeasureResult,
  type MeshData,
  type ShapeId,
  type EdgeSelector,
  type GeometryRequest,
  type GeometryOp,
} from '@sparrowcad/protocol';
import { sketchPath, sketchRegions } from './sketch/profile.js';
import { pointOnBody } from './points.js';
import { SheetError, sheetProfile } from './sheetmetal.js';
import { ORIGIN, curvePoints, pointOf, type Sketch, type SketchPoint } from './sketch/model.js';
import {
  activeFeatures,
  type ChamferFeature,
  type CutFeature,
  DATUM_DIRECTIONS,
  type DatumAxis,
  type ExtrudeFeature,
  type FilletFeature,
  type ShellFeature,
  type Feature,
  type RevolveAxis,
  type RevolveFeature,
  type SketchFeature,
  type Id,
  type MirrorFeature,
  type PatternFeature,
  type SparrowDocument,
  usesEdges,
  usesFaces,
  usesSketch,
} from './model.js';
import { baseName } from './names.js';

export type FeatureStatus =
  /** `note` says what the feature did differently to build, such as rounds it left out. */
  | { state: 'ok'; note?: string }
  | { state: 'suppressed' }
  | { state: 'rolledBack' }
  | {
      state: 'error';
      message: string;
      hint?: string;
      fix?: FeatureFix;
      /** Edges to blame, by generated name, for the view to mark. */
      edges?: string[];
    }
  | { state: 'skipped'; message: string };

/** A one-click repair the UI can offer next to an error. */
export interface FeatureFix {
  label: string;
  params: Record<string, unknown>;
}

export interface RebuildResult {
  doc: SparrowDocument;
  status: Map<Id, FeatureStatus>;
  /** The last good body, or null when there is none yet. */
  body: { shape: ShapeId; mesh: MeshData; measure: MeasureResult } | null;
  /** The first feature that failed, if any. */
  failed: Id | null;
  /** The body each feature started from, for picking its edges. */
  before: Map<Id, BodyRef>;
  /** Every body of the part, in the order they were started. */
  bodies: BodyInfo[];
  ms: number;
}

export interface BodyRef {
  shape: ShapeId;
  key: string;
  /**
   * The separate bodies, when the part has more than one; `shape` then holds
   * them all side by side. Features that add or remove material work on each
   * body by itself, so bodies that overlap never get mixed up.
   */
  parts?: BodyRef[];
  /** The feature that started this body; it names the body. */
  from?: Id;
}
type Body = BodyRef;

/** One body of the part, for the bodies list. */
export interface BodyInfo {
  /** The feature that started it, then `#2`, `#3` when one feature started several. */
  id: string;
  name: string;
  /** Generated names of its faces, to show or hide it in the full mesh. */
  faces: string[];
  volume: number;
}

/** Each body's id: the feature that started it, then `#2`, `#3` for more from the same one. */
function bodyIds(parts: Body[]): string[] {
  const seen = new Map<string, number>();
  return parts.map((p) => {
    const from = p.from ?? '';
    const n = (seen.get(from) ?? 0) + 1;
    seen.set(from, n);
    return n > 1 ? `${from}#${n}` : from;
  });
}

/** Names every body in `out` that has no name yet: new ones after `fid`, the rest after what they came from. */
function stamp(out: Body | null, prev: Body | null, fid: Id): Body | null {
  if (!out) return out;
  if (out.parts) {
    if (out.parts.every((p) => p.from)) return out;
    return { ...out, parts: out.parts.map((p) => (p.from ? p : { ...p, from: fid })) };
  }
  if (out.from) return out;
  return { ...out, from: prev?.from ?? prev?.parts?.[0]?.from ?? fid };
}

/**
 * Rebuilds a document's geometry through the geometry service.
 *
 * Each feature's output is cached under a key built from its parameters and
 * the key of everything upstream, so undo, redo, suppress and rollback reuse
 * shapes instead of recomputing them. A failed feature stops the chain; the
 * last good body stays visible and later features report what blocked them.
 */
export class Rebuilder {
  private shapeCache = new Map<string, ShapeId>();
  /** Keys the latest rebuild used. They stay cached whatever the cache size. */
  private live = new Set<string>();
  private meshCache = new Map<string, { mesh: MeshData; measure: MeasureResult }>();
  private queue: Promise<unknown> = Promise.resolve();
  /** Trial results behind size explanations, which take several kernel calls each. */
  private probes = new Map<string, unknown>();
  /** Measurements by shape. A kept shape never changes, so each needs only one. */
  private measures = new Map<ShapeId, MeasureResult>();
  /** Notes for the status of features that built in a forgiving way, by feature id. */
  private notes = new Map<Id, string>();
  /** The top-level feature being built: it names any body it starts. */
  private at: Id = '';

  constructor(
    private readonly geometry: GeometryClient,
    private readonly cacheSize = 64,
  ) {}

  /** Rebuilds are serialised so two never interleave on the service. */
  rebuild(doc: SparrowDocument): Promise<RebuildResult> {
    const run = this.queue.then(() => this.run(doc));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Mesh of a body from a rebuild result, cached like the final body's. */
  async mesh(body: BodyRef): Promise<MeshData> {
    let cached = this.meshCache.get(body.key);
    if (!cached) {
      const [mesh, measure] = await Promise.all([
        this.geometry.request({ op: 'tessellate', shape: body.shape }),
        this.measure(body.shape),
      ]);
      cached = { mesh, measure };
      this.meshCache.set(body.key, cached);
    }
    return cached.mesh;
  }

  /** The body shape of the last rebuild, for exports. */
  async export(shape: ShapeId, format: 'step' | 'stl') {
    return this.geometry.request({ op: 'export', shape, format });
  }

  private async run(doc: SparrowDocument): Promise<RebuildResult> {
    const t0 = performance.now();
    this.live.clear();
    const status = new Map<Id, FeatureStatus>();
    const before = new Map<Id, BodyRef>();
    const active = new Set(activeFeatures(doc.part).map((f) => f.id));
    let body: Body | null = null;
    let failed: Feature | null = null;

    for (const f of doc.part.features) {
      if (!active.has(f.id)) {
        status.set(f.id, { state: 'rolledBack' });
        continue;
      }
      if (f.suppressed) {
        status.set(f.id, { state: 'suppressed' });
        continue;
      }
      if (failed) {
        status.set(f.id, { state: 'skipped', message: `Fix ${failed.name} first.` });
        continue;
      }
      if (body) before.set(f.id, body);
      // A face feature with nothing picked yet is waiting, not broken: it
      // leaves the body as it is and the rest of the part still builds.
      const waiting = facesToPick(f);
      if (waiting && body) {
        status.set(f.id, { state: 'skipped', message: waiting });
        continue;
      }
      try {
        this.at = f.id;
        this.notes.delete(f.id);
        const next = await this.feature(doc, f, body, status);
        if ((f.type === 'extrude' || f.type === 'cut') && body && next)
          await this.checkThin(f, body, next);
        if ((f.type === 'pattern' || f.type === 'mirror') && body && next)
          await this.noteThin(f, body, next);
        body = stamp(next, body, f.id);
        const note = this.notes.get(f.id);
        status.set(f.id, note ? { state: 'ok', note } : { state: 'ok' });
      } catch (e) {
        failed = f;
        status.set(f.id, await this.explain(f, e, body));
      }
    }

    let out: RebuildResult['body'] = null;
    if (body) {
      let cached = this.meshCache.get(body.key);
      if (!cached) {
        const [mesh, measure] = await Promise.all([
          this.geometry.request({ op: 'tessellate', shape: body.shape }),
          this.measure(body.shape),
        ]);
        cached = { mesh, measure };
        this.meshCache.set(body.key, cached);
      }
      out = { shape: body.shape, ...cached };
    }
    const bodies = body ? await this.bodyList(doc, body) : [];
    await this.trim();
    return {
      doc,
      status,
      body: out,
      failed: failed?.id ?? null,
      before,
      bodies,
      ms: performance.now() - t0,
    };
  }

  private async feature(
    doc: SparrowDocument,
    f: Feature,
    body: Body | null,
    status: Map<Id, FeatureStatus>,
  ): Promise<Body | null> {
    if (body?.parts && (usesEdges(f) || usesFaces(f))) return this.perPart(doc, f, body, status);
    switch (f.type) {
      case 'sketch':
        return body;
      case 'extrude':
      case 'revolve': {
        let out = body;
        for (const { key, solid } of await this.tools(doc, f, status)) {
          if (!out) {
            out = { shape: solid, key };
            continue;
          }
          out = await this.join(out, { shape: solid, key }, f.merge !== false);
        }
        return out;
      }
      case 'loft': {
        const profiles = f.sketches.map((id) => {
          const sketch = sketchOf(doc, { type: 'loft', sketch: id }, status);
          const { regions } = sketchRegions(sketch.sketch, sketch.plane);
          if (regions.length !== 1 || regions[0]!.holes.length)
            throw new FriendlyError(
              `${sketch.name} needs exactly one outline with nothing inside it.`,
              'Loft through sketches that each hold one closed shape.',
            );
          return sketch.offset ? { ...regions[0]!, offset: sketch.offset } : regions[0]!;
        });
        const key = `loft:${JSON.stringify([f.id, profiles, f.ruled])}`;
        const solid = await this.cached(key, () =>
          this.geometry.request({ op: 'loft', profiles, ruled: f.ruled, name: f.id }),
        );
        return this.join(body, { shape: solid, key }, true);
      }
      case 'sweep': {
        const outline = sketchOf(doc, { type: 'sweep', sketch: f.sketch }, status);
        const { regions } = sketchRegions(outline.sketch, outline.plane);
        if (regions.length !== 1)
          throw new FriendlyError(
            `${outline.name} needs exactly one closed outline.`,
            'Sweep a sketch that holds one closed shape.',
          );
        const profile = outline.offset ? { ...regions[0]!, offset: outline.offset } : regions[0]!;
        const pathSketch = sketchOf(doc, { type: 'sweep', sketch: f.path }, status);
        const segments = sketchPath(pathSketch.sketch);
        if (!segments)
          throw new FriendlyError(
            `${pathSketch.name} needs one path of lines and arcs joined end to end.`,
            'Remove branches and loose pieces from the path.',
          );
        const path = {
          plane: pathSketch.plane,
          ...(pathSketch.offset ? { offset: pathSketch.offset } : {}),
          segments,
        };
        const key = `sweep:${JSON.stringify([f.id, profile, path])}`;
        const solid = await this.cached(key, () =>
          this.geometry.request({ op: 'sweep', profile, path, name: f.id }),
        );
        return this.join(body, { shape: solid, key }, true);
      }
      case 'sheet': {
        const side = sketchOf(doc, { type: 'sheet', sketch: f.sketch }, status);
        const path = sketchPath(side.sketch);
        if (!path)
          throw new FriendlyError(
            `${side.name} needs one line path, joined end to end.`,
            'Draw the side view as connected lines, like an L or a U.',
          );
        let outline;
        try {
          outline = sheetProfile(path, f).outline;
        } catch (e) {
          if (e instanceof SheetError) throw new FriendlyError(e.message, e.hint);
          throw e;
        }
        const profile = {
          kind: 'region' as const,
          plane: side.plane,
          ...(side.offset ? { offset: side.offset } : {}),
          outer: { kind: 'segments' as const, segments: outline },
          holes: [],
        };
        const key = `sheet:${JSON.stringify([f.id, profile, f.width])}`;
        const solid = await this.cached(key, () =>
          this.geometry.request({
            op: 'extrude',
            profile,
            depth: f.width,
            direction: 'symmetric',
            name: f.id,
          }),
        );
        return this.join(body, { shape: solid, key }, true);
      }
      case 'cut': {
        if (!body)
          throw new FriendlyError('There is no solid to cut yet.', 'Add an extrude above it.');
        const tools = await this.tools(doc, f, status);
        if (body.parts)
          return this.removeFromParts(
            body,
            (p) => `cut:${p.key}|${tools.map((t) => t.key).join('|')}`,
            (p) => ({ op: 'cut', shape: p.shape, tools: tools.map((t) => t.solid) }),
            CUT_SAYS,
            !!f.keep,
          );
        const key = `cut:${body.key}|${tools.map((t) => t.key).join('|')}`;
        const shape = await this.cached(key, () =>
          this.cut(
            body.shape,
            tools.map((t) => t.solid),
          ),
        );
        if (!f.keep) return { shape, key, from: body.from };
        // What the cut took off is the body less what is left.
        const pieceKey = `piece:${key}`;
        const piece = await this.cached(pieceKey, () =>
          this.geometry.request({ op: 'cut', shape: body.shape, tools: [shape] }),
        );
        return this.bodies([
          { shape, key, from: body.from },
          { shape: piece, key: pieceKey, from: f.id },
        ]);
      }
      case 'mirrorPart': {
        if (!body)
          throw new FriendlyError('There is no solid to mirror yet.', 'Add an extrude above it.');
        const flip = async (b: Body): Promise<Body> => {
          if (b.parts) return this.bodies(await Promise.all(b.parts.map(flip)));
          const key = `reflect:${b.key}|${f.plane}`;
          const shape = await this.cached(key, () =>
            this.geometry.request({ op: 'reflect', shape: b.shape, plane: f.plane }),
          );
          return { shape, key, from: b.from };
        };
        return flip(body);
      }
      case 'deleteBody': {
        if (!body)
          throw new FriendlyError('There is no body to delete yet.', 'Add an extrude above it.');
        const parts = body.parts ?? [body];
        const i = bodyIds(parts).indexOf(f.body);
        if (i < 0)
          throw new FriendlyError('That body is gone.', `Pick another body, or delete ${f.name}.`);
        if (parts.length === 1)
          throw new FriendlyError('A part needs at least one body.', `Delete ${f.name}.`);
        return this.bodies(parts.filter((_, j) => j !== i));
      }
      case 'fillet': {
        if (!body)
          throw new FriendlyError('There is no solid to round yet.', 'Add an extrude above it.');
        const key = `fillet:${body.key}|${JSON.stringify([f.id, f.radius, f.edges])}`;
        const shape = await this.cached(key, () =>
          this.geometry.request({
            op: 'fillet',
            shape: body.shape,
            radius: f.radius,
            edges: f.edges,
            name: f.id,
          }),
        );
        return { shape, key };
      }
      case 'hole': {
        if (!body)
          throw new FriendlyError('There is no solid to drill yet.', 'Add an extrude above it.');
        let plane: PlaneId;
        let centers: HoleCenter[];
        // Picked points start the holes where they lie, not at the top of the body.
        let from: number | null = null;
        if (f.at) {
          if (!f.at.points.length)
            throw new FriendlyError('Pick the points to drill.', 'Use Pick points.');
          const mesh = await this.mesh(body);
          const pts = f.at.points.map((p) => pointOnBody(mesh, p));
          const gone = pts.filter((p) => !p).length;
          if (gone)
            throw new FriendlyError(
              `${gone} picked point${gone === 1 ? ' is' : 's are'} gone.`,
              'Pick the points again.',
            );
          plane = f.at.plane;
          const fr = PLANE_FRAMES[plane];
          const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
          centers = (pts as Vec3[]).map((p, i) => ({
            at: [dot(p, fr.u), dot(p, fr.v)] as const,
            tag: `p${i}`,
          }));
          const along = (pts as Vec3[]).map((p) => dot(p, fr.normal));
          from = f.flip ? Math.min(...along) : Math.max(...along);
        } else {
          const sketch = sketchOf(doc, { type: 'hole', sketch: f.sketch ?? '' }, status);
          plane = sketch.plane;
          centers = holeCenters(sketch);
          if (!centers.length)
            throw new FriendlyError(
              `${sketch.name} has no points.`,
              'Add a point to the sketch for each hole.',
            );
        }
        const m = await this.measure(body.shape);
        const n = PLANE_FRAMES[plane].normal;
        const along = [0, 1, 2].map((i) => {
          const lo = m.bbox.min[i]! * n[i]!;
          const hi = m.bbox.max[i]! * n[i]!;
          return [Math.min(lo, hi), Math.max(lo, hi)];
        });
        const lo = along.reduce((a, [l]) => a + l!, 0);
        const hi = along.reduce((a, [, h]) => a + h!, 0);
        const depth = f.through ? hi - lo + HOLE_LEAD : f.depth;
        const spec: HoleSpec = { diameter: f.diameter, depth };
        if (f.kind === 'counterbore') spec.counterbore = f.counterbore;
        if (f.kind === 'countersink') spec.countersink = f.countersink;
        const head =
          f.kind === 'counterbore'
            ? f.counterbore.depth
            : f.kind === 'countersink'
              ? countersinkDepth(f.diameter, f.countersink.diameter, f.countersink.angle)
              : 0;
        if (head >= depth)
          throw new FriendlyError(
            `The ${f.kind} goes deeper than the body.`,
            `Make the ${f.kind} smaller.`,
          );
        const req = {
          op: 'hole' as const,
          shape: body.shape,
          plane,
          start: from ?? (f.flip ? lo : hi),
          flip: f.flip,
          centers,
          hole: spec,
          name: f.id,
        };
        const spec2 = JSON.stringify({ ...req, shape: undefined });
        if (body.parts)
          return this.removeFromParts(
            body,
            (p) => `hole:${p.key}|${spec2}`,
            (p) => ({ ...req, shape: p.shape }),
            HOLE_SAYS,
          );
        const key = `hole:${body.key}|${spec2}`;
        const shape = await this.cached(key, () =>
          this.checkRemoval(body.shape, this.geometry.request(req), HOLE_SAYS),
        );
        return { shape, key };
      }
      case 'pattern': {
        if (!body)
          throw new FriendlyError('There is nothing to repeat yet.', 'Add an extrude above it.');
        if (f.kind === 'circular' && f.axis) return this.turnedCopies(doc, f, f.axis, body, status);
        const moves = Array.from({ length: f.count - 1 }, (_, i) => patternMove(f, i + 1));
        return this.copies(doc, f, moves, body, status, (i) => `Copy ${i + 2}: `);
      }
      case 'mirror': {
        if (!body)
          throw new FriendlyError('There is nothing to mirror yet.', 'Add an extrude above it.');
        return this.copies(doc, f, [mirrorMove(f)], body, status, () => 'The mirrored copy: ');
      }
      case 'shell': {
        if (!body)
          throw new FriendlyError('There is no solid to hollow yet.', 'Add an extrude above it.');
        if (!f.faces.length)
          throw new FriendlyError('Pick the faces to leave open.', 'Use Pick faces.');
        const run = (b: Body) => {
          const key = `shell:${b.key}|${JSON.stringify([f.id, f.thickness, f.faces])}`;
          return this.cached(key, () =>
            this.whole(key, {
              op: 'shell',
              shape: b.shape,
              thickness: f.thickness,
              faces: f.faces,
              name: f.id,
            }),
          ).then((shape): Body => ({ shape, key }));
        };
        try {
          return await run(body);
        } catch (e) {
          const plain = await this.withoutSmallRounds(doc, f, body).catch(() => null);
          if (!plain || !(e instanceof GeometryServiceError) || e.code !== 'CONSTRUCTION_FAILED')
            throw e;
          const out = await run(plain.body).catch(() => null);
          if (!out) throw e;
          const n = plain.faces;
          this.notes.set(
            f.id,
            `Left out ${n} round${n === 1 ? '' : 's'} thinner than the wall (${plain.from.join(', ')}).`,
          );
          return out;
        }
      }
      case 'thread': {
        if (!body)
          throw new FriendlyError('There is no solid to thread yet.', 'Add an extrude above it.');
        if (!f.faces.length)
          throw new FriendlyError('Pick the round faces to thread.', 'Use Pick faces.');
        let out: Body = body;
        for (const face of await this.pieces(body, f.faces)) {
          const prev: Body = out;
          const key = `thread:${prev.key}|${JSON.stringify([f.id, f.pitch, face])}${f.leadIn ? '|lead' : ''}`;
          const shape = await this.cached(key, () =>
            this.checkRemoval(
              prev.shape,
              this.whole(key, {
                op: 'thread',
                shape: prev.shape,
                face,
                pitch: f.pitch,
                ...(f.leadIn ? { leadIn: true } : {}),
                name: f.id,
              }),
              THREAD_SAYS,
            ),
          );
          out = { shape, key };
        }
        return out;
      }
      case 'import': {
        const key = `import:${JSON.stringify([f.id, f.up, textKey(f.step)])}`;
        const solid = await this.cached(key, () =>
          this.geometry.request({
            op: 'import',
            format: 'step',
            data: f.step,
            up: f.up,
            name: f.id,
          }),
        );
        return this.join(body, { shape: solid, key }, true);
      }
      case 'offset': {
        if (!body)
          throw new FriendlyError('There is no solid to offset yet.', 'Add an extrude above it.');
        if (!f.faces.length) throw new FriendlyError('Pick the faces to move.', 'Use Pick faces.');
        const key = `offset:${body.key}|${JSON.stringify([f.id, f.distance, f.faces])}`;
        const shape = await this.cached(key, () =>
          this.whole(key, {
            op: 'offset',
            shape: body.shape,
            faces: f.faces,
            distance: f.distance,
          }),
        );
        return { shape, key };
      }
      case 'align': {
        if (!body)
          throw new FriendlyError('There is no solid to line up yet.', 'Add an extrude above it.');
        const want = f.reference === 'face' ? 2 : 1;
        if (f.faces.length < want)
          throw new FriendlyError(
            want === 2
              ? 'Pick the face to move, then the face to line it up with.'
              : 'Pick the face to move.',
            'Use Pick faces.',
          );
        if (f.faces.length > want)
          throw new FriendlyError(
            want === 2
              ? 'Pick just two faces: the one to move, then the reference.'
              : 'Pick just the face to move.',
            'Pick the faces again.',
          );
        const reference =
          f.reference === 'face'
            ? { face: f.faces[1]! }
            : f.reference === 'X' || f.reference === 'Y' || f.reference === 'Z'
              ? { axis: { origin: [0, 0, 0] as Vec3, direction: DATUM_DIRECTIONS[f.reference] } }
              : { normal: PLANE_FRAMES[f.reference].normal };
        const key = `align:${body.key}|${JSON.stringify([f.id, f.to, reference, f.faces[0]])}`;
        const shape = await this.cached(key, () =>
          this.geometry.request({
            op: 'align',
            shape: body.shape,
            face: f.faces[0]!,
            to: f.to,
            reference,
          }),
        );
        return { shape, key };
      }
      case 'bulge': {
        if (!body)
          throw new FriendlyError('There is no solid to bulge yet.', 'Add an extrude above it.');
        if (!f.faces.length)
          throw new FriendlyError('Pick the flat faces to bulge.', 'Use Pick faces.');
        let out: Body = body;
        for (const face of await this.pieces(body, f.faces)) {
          const prev: Body = out;
          const key = `bulge:${prev.key}|${JSON.stringify([f.id, f.height, face])}`;
          const shape = await this.cached(key, () =>
            this.geometry.request({
              op: 'bulge',
              shape: prev.shape,
              face,
              height: f.height,
              name: f.id,
            }),
          );
          out = { shape, key };
        }
        return out;
      }
      case 'draft': {
        if (!body)
          throw new FriendlyError('There is no solid to draft yet.', 'Add an extrude above it.');
        if (!f.faces.length) throw new FriendlyError('Pick the faces to tilt.', 'Use Pick faces.');
        const key = `draft:${body.key}|${JSON.stringify([f.id, f.angle, f.plane, f.offset, f.faces])}`;
        const shape = await this.cached(key, () =>
          this.whole(key, {
            op: 'draft',
            shape: body.shape,
            faces: f.faces,
            angle: f.angle,
            plane: f.plane,
            ...(f.offset ? { offset: f.offset } : {}),
            name: f.id,
          }),
        );
        return { shape, key };
      }
      case 'chamfer': {
        if (!body)
          throw new FriendlyError('There is no solid to bevel yet.', 'Add an extrude above it.');
        const key = `chamfer:${body.key}|${JSON.stringify([f.id, f.distance, f.edges])}`;
        const shape = await this.cached(key, () =>
          this.geometry.request({
            op: 'chamfer',
            shape: body.shape,
            distance: f.distance,
            edges: f.edges,
            name: f.id,
          }),
        );
        return { shape, key };
      }
    }
  }

  /**
   * Builds the features a pattern or mirror lists again, once per move: each
   * copy is the seed on a moved copy of its sketch, under a name of its own.
   */
  private async copies(
    doc: SparrowDocument,
    f: PatternFeature | MirrorFeature,
    moves: Move[],
    body: Body,
    status: Map<Id, FeatureStatus>,
    label: (i: number) => string,
  ): Promise<Body | null> {
    let out: Body | null = body;
    for (const [i, move] of moves.entries()) {
      for (const id of f.features) {
        const seed = this.seed(doc, id, status);
        const sketch = doc.part.features.find((x) => x.id === seed.sketch);
        if (sketch?.type !== 'sketch')
          throw new FriendlyError('Its sketch is missing.', `Fix ${seed.name}.`);
        const n = i + 1;
        const moved: SketchFeature = {
          ...sketch,
          id: `${sketch.id}.${f.id}.${n}`,
          sketch: moveSketch(sketch.sketch, move),
        };
        const view = { ...doc, part: { ...doc.part, features: [...doc.part.features, moved] } };
        const copy = { ...seed, id: `${seed.id}.${f.id}.${n}`, sketch: moved.id } as Feature;
        status.set(moved.id, { state: 'ok' });
        try {
          out = await this.feature(view, copy, out, status);
        } catch (e) {
          if (e instanceof FriendlyError) throw new FriendlyError(label(i) + e.message, e.hint);
          throw e;
        } finally {
          status.delete(moved.id);
        }
      }
    }
    return out;
  }

  /**
   * A circular pattern round one of the part's axes. Each copy turns the
   * body back by its angle, adds the seed features as drawn, and turns the
   * result forward again, so holes and cuts work the same as anywhere else.
   */
  private async turnedCopies(
    doc: SparrowDocument,
    f: PatternFeature,
    axis: DatumAxis,
    body: Body,
    status: Map<Id, FeatureStatus>,
  ): Promise<Body | null> {
    const step = f.angle >= 360 ? 360 / f.count : f.angle / (f.count - 1);
    let out: Body = body;
    for (let n = 1; n < f.count; n++) {
      const turn = async (from: Body, deg: number): Promise<Body> => {
        if (from.parts) return this.bodies(await Promise.all(from.parts.map((p) => turn(p, deg))));
        const key = `move:${from.key}|${axis}|${deg}`;
        const t = (deg * Math.PI) / 180 / 2;
        const [x, y, z] = DATUM_DIRECTIONS[axis];
        const shape = await this.cached(key, () =>
          this.geometry.request({
            op: 'move',
            shape: from.shape,
            position: [0, 0, 0],
            rotation: [x * Math.sin(t), y * Math.sin(t), z * Math.sin(t), Math.cos(t)],
          }),
        );
        return { shape, key, from: from.from };
      };
      let turned: Body | null = await turn(out, -step * n);
      for (const id of f.features) {
        const seed = this.seed(doc, id, status);
        const copy = { ...seed, id: `${seed.id}.${f.id}.${n}` } as Feature;
        try {
          turned = await this.feature(doc, copy, turned, status);
        } catch (e) {
          if (e instanceof FriendlyError)
            throw new FriendlyError(`Copy ${n + 1}: ` + e.message, e.hint);
          throw e;
        }
      }
      out = await turn(turned!, step * n);
    }
    return out;
  }

  /** A feature a pattern or mirror repeats, checked to be built. */
  private seed(doc: SparrowDocument, id: Id, status: Map<Id, FeatureStatus>) {
    const seed = doc.part.features.find((x) => x.id === id);
    if (!seed || !usesSketch(seed) || seed.type === 'revolve')
      throw new FriendlyError('A repeated feature is gone.', 'Pick the features again.');
    const st = status.get(seed.id);
    if (st?.state !== 'ok')
      throw new FriendlyError(
        `${seed.name} is ${st?.state === 'suppressed' ? 'suppressed' : 'not built'}.`,
        `Fix or unsuppress ${seed.name}.`,
      );
    return seed;
  }

  /** Extrudes each closed region of a feature's sketch, named after the feature. */
  private async tools(
    doc: SparrowDocument,
    f: ExtrudeFeature | RevolveFeature | CutFeature,
    status: Map<Id, FeatureStatus>,
  ): Promise<{ key: string; solid: ShapeId }[]> {
    const sketch = sketchOf(doc, f, status);
    const { regions: flat } = sketchRegions(sketch.sketch, sketch.plane);
    const regions = sketch.offset ? flat.map((r) => ({ ...r, offset: sketch.offset })) : flat;
    if (!regions.length)
      throw new FriendlyError(
        `${sketch.name} has no closed outline.`,
        'Join the ends so the outline closes.',
      );
    const axis = f.type === 'revolve' ? revolveAxis(sketch, f.axis) : null;
    if (axis) {
      for (const profile of regions)
        if (crossesAxis(profile, axis))
          throw new FriendlyError(
            'The outline crosses the axis.',
            'Keep the outline on one side of the axis.',
          );
    }
    const out: { key: string; solid: ShapeId }[] = [];
    for (const profile of regions) {
      if (f.type === 'revolve') {
        const key = `revolve:${JSON.stringify([f.id, profile, axis, f.angle])}`;
        const solid = await this.cached(key, () =>
          this.geometry.request({
            op: 'revolve',
            profile,
            axis: axis!,
            angle: f.angle,
            name: f.id,
          }),
        );
        out.push({ key, solid });
        continue;
      }
      const key = `extrude:${JSON.stringify([f.id, profile, f.depth, f.direction])}`;
      const solid = await this.cached(key, () =>
        this.geometry.request({
          op: 'extrude',
          profile,
          depth: f.depth,
          direction: f.direction,
          name: f.id,
        }),
      );
      if (!f.gap) {
        out.push({ key, solid });
        continue;
      }
      // A gap shrinks an extrude and grows a cut, all round.
      const faces = (await this.mesh({ shape: solid, key })).faceNames;
      const gapKey = `${key}|gap:${f.gap}`;
      const moved = await this.cached(gapKey, () =>
        this.geometry.request({
          op: 'offset',
          shape: solid,
          faces,
          distance: f.type === 'cut' ? f.gap! : -f.gap!,
        }),
      );
      out.push({ key: gapKey, solid: moved });
    }
    return out;
  }

  /**
   * Cuts the tools out of a body. A cut that removes nothing or everything
   * fails, so the person hears about it instead of seeing no change.
   */
  /** The part's bodies, named after the features that started them. */
  private async bodyList(doc: SparrowDocument, body: Body): Promise<BodyInfo[]> {
    const names = new Map(doc.part.features.map((f) => [f.id, f.name]));
    const parts = body.parts ?? [body];
    const ids = bodyIds(parts);
    const faces = await this.partNames(body, 'faceNames');
    const out: BodyInfo[] = [];
    for (const [i, p] of parts.entries()) {
      const measure = await this.measureOf(p);
      const [from, n] = ids[i]!.split('#') as [string, string | undefined];
      const name = names.get(from) ?? 'Body';
      out.push({
        id: ids[i]!,
        name: n ? `${name} (${n})` : name,
        faces: faces[i]!.map((n) => n.shown),
        volume: measure.volume,
      });
    }
    return out;
  }

  /**
   * The body without the rounds a shell can't follow: those from fillets
   * above `f` whose radius is under its wall thickness. Null when it has none.
   */
  private async withoutSmallRounds(
    doc: SparrowDocument,
    f: ShellFeature,
    body: Body,
  ): Promise<{ body: Body; faces: number; from: string[] } | null> {
    const at = doc.part.features.findIndex((x) => x.id === f.id);
    const small = doc.part.features
      .slice(0, at)
      .filter(
        (x): x is FilletFeature => x.type === 'fillet' && !x.suppressed && x.radius < f.thickness,
      );
    if (!small.length) return null;
    const open = new Set(f.faces);
    const names = (await this.mesh(body)).faceNames.filter(
      (n) => !open.has(n) && small.some((x) => n.startsWith(`${x.id}/`)),
    );
    if (!names.length) return null;
    const from = small
      .filter((x) => names.some((n) => n.startsWith(`${x.id}/`)))
      .map((x) => x.name);
    const key = `defeature:${body.key}|${JSON.stringify(names)}`;
    const shape = await this.cached(key, () =>
      this.geometry.request({ op: 'defeature', shape: body.shape, faces: names }),
    );
    return { body: { shape, key }, faces: names.length, from };
  }

  /**
   * Fails an extrude or cut that leaves material touching only along an
   * edge: zero thickness there breaks later features and prints. The fix
   * leaves a tiny gap instead.
   */
  private async checkThin(f: ExtrudeFeature | CutFeature, before: Body, after: Body) {
    const [a, b] = await Promise.all([this.measureOf(before), this.measureOf(after)]);
    if ((b.thinEdges ?? 0) <= (a.thinEdges ?? 0)) return;
    throw new FriendlyError(
      f.type === 'cut'
        ? 'This cut leaves walls with no thickness along an edge.'
        : 'This touches the part only along an edge, so it has no thickness there.',
      f.gap
        ? 'Move it into the part, or further away.'
        : 'Leave a tiny gap, or move it into the part.',
      f.gap ? undefined : { label: 'Leave a 0.01 mm gap', params: { gap: 0.01 } },
    );
  }

  /** Notes copies that only touch along an edge. They still build, as they always have. */
  private async noteThin(f: PatternFeature | MirrorFeature, before: Body, after: Body) {
    const [a, b] = await Promise.all([this.measureOf(before), this.measureOf(after)]);
    if ((b.thinEdges ?? 0) > (a.thinEdges ?? 0))
      this.notes.set(f.id, 'Leaves edges with no thickness. Move the copies a little.');
  }

  private measureOf(b: Body): Promise<MeasureResult> {
    return this.measure(b.shape);
  }

  /** Measures a shape once; the same one is asked about again and again while building. */
  private async measure(shape: ShapeId): Promise<MeasureResult> {
    const hit = this.measures.get(shape);
    if (hit) return hit;
    const m = await this.geometry.request({ op: 'measure', shape });
    if (this.measures.size >= 1024) this.measures.delete(this.measures.keys().next().value!);
    this.measures.set(shape, m);
    return m;
  }

  private async release(shapes: ShapeId[]): Promise<void> {
    for (const s of shapes) this.measures.delete(s);
    await this.geometry.request({ op: 'release', shapes });
  }

  /** Bodies side by side in one part, each kept whole: nothing is fused. */
  private async bodies(list: Body[]): Promise<Body> {
    const flat = list.flatMap((b) => b.parts ?? [b]);
    if (flat.length === 1) return flat[0]!;
    const key = `bodies:${flat.map((b) => b.key).join('|')}`;
    const at = { position: [0, 0, 0] as const, rotation: [0, 0, 0, 1] as const };
    const shape = await this.cached(key, () =>
      this.geometry.request({ op: 'compose', parts: flat.map((b) => ({ shape: b.shape, ...at })) }),
    );
    return { shape, key, parts: flat };
  }

  /**
   * Adds new material to the part. Merged, it fuses into every body it
   * touches, and those become one; otherwise it is a body of its own.
   */
  private async join(body: Body | null, add: Body, merge: boolean): Promise<Body> {
    if (!body) return add;
    if (!merge) return this.bodies([body, add]);
    const fuse = async (a: Body, b: Body): Promise<Body> => {
      const key = `fuse:${a.key}|${b.key}`;
      const shape = await this.cached(key, () =>
        this.geometry.request({ op: 'fuse', shapes: [a.shape, b.shape] }),
      );
      // Merged, the body keeps the name of the one it joined.
      return { shape, key, from: a.from ?? b.from };
    };
    if (!body.parts) return fuse(body, add);
    const solids = async (b: Body) => (await this.measureOf(b)).solids ?? 1;
    let acc = add;
    const apart: Body[] = [];
    for (const p of body.parts) {
      const both = await fuse(p, acc);
      // Fewer solids than the two had: they touched and are one body now.
      if ((await solids(both)) < (await solids(p)) + (await solids(acc)))
        acc = { ...both, from: acc === add ? p.from : acc.from };
      else apart.push(p);
    }
    return this.bodies([...apart, acc]);
  }

  /**
   * Takes material away from each body by itself: a cut or holes. A body the
   * tool misses stays as it is; one it removes whole is gone. With `keep`,
   * what came off each body becomes a body of its own.
   */
  private async removeFromParts(
    body: Body,
    keyOf: (p: Body) => string,
    run: (p: Body) => GeometryRequest,
    say: Says,
    keep = false,
  ): Promise<Body> {
    const out: Body[] = [];
    let changed = false;
    for (const p of body.parts!) {
      const key = keyOf(p);
      const shape = await this.cached(
        key,
        () => this.geometry.request(run(p)) as Promise<{ shape: ShapeId }>,
      );
      const before = (await this.measureOf(p)).volume;
      const after = await this.measureOf({ shape, key }).catch(() => null);
      if (!after || after.volume < 1e-9) {
        changed = true;
        if (keep) out.push(p);
        continue;
      }
      if (Math.abs(before - after.volume) <= 1e-9 * Math.max(1, before)) {
        out.push(p);
        continue;
      }
      changed = true;
      out.push({ shape, key, from: p.from });
      if (keep) {
        const pieceKey = `piece:${key}`;
        const piece = await this.cached(pieceKey, () =>
          this.geometry.request({ op: 'cut', shape: p.shape, tools: [shape] }),
        );
        out.push({ shape: piece, key: pieceKey, from: this.at });
      }
    }
    if (!changed) throw new FriendlyError(...say.none);
    if (!out.length) throw new FriendlyError(...say.all);
    return this.bodies(out);
  }

  /**
   * An edge or face feature on a part with several bodies: each body gets
   * the picks that are on it. Picks on no body are reported as missing.
   */
  private async perPart(
    doc: SparrowDocument,
    f: Feature,
    body: Body,
    status: Map<Id, FeatureStatus>,
  ): Promise<Body> {
    const edges = usesEdges(f);
    const picked = usesEdges(f)
      ? f.edges.kind === 'names'
        ? f.edges.names
        : null
      : usesFaces(f)
        ? f.faces
        : [];
    const names = picked && (await this.partNames(body, edges ? 'edgeNames' : 'faceNames'));
    const { mine, missing } = names ? sortPicks(names, picked) : { mine: null, missing: [] };
    if (missing.length)
      throw new GeometryServiceError(
        'NOT_FOUND',
        `missing ${edges ? 'edges' : 'faces'}: ${missing.join(', ')}`,
        f.type as GeometryOp,
      );
    if (f.type === 'align' && f.reference === 'face' && mine!.filter((m) => m.length).length > 1)
      throw new FriendlyError(
        'These faces are on different bodies.',
        'Pick two faces of one body, or line it up with a plane or axis.',
      );
    const out: Body[] = [];
    for (const [i, p] of body.parts!.entries()) {
      const on = mine?.[i];
      if (on && !on.length) {
        out.push(p);
        continue;
      }
      const own = !on
        ? f
        : usesEdges(f)
          ? { ...f, edges: { kind: 'names' as const, names: on } }
          : ({ ...f, faces: on } as Feature);
      out.push({ ...(await this.feature(doc, own, p, status))!, from: p.from });
    }
    return this.bodies(out);
  }

  /**
   * Each body's face or edge names, as the whole part shows them and as the
   * body itself has them. They differ where two bodies share a name, such as
   * a box and the lid cut from it: the part then numbers them apart.
   */
  private async partNames(body: Body, of: 'faceNames' | 'edgeNames'): Promise<PartName[][]> {
    const shown = (await this.mesh(body))[of];
    const out: PartName[][] = [];
    let at = 0;
    for (const p of body.parts ?? [body]) {
      const own = (await this.mesh(p))[of];
      // The part lists its bodies' names one body after the other.
      out.push(own.map((n, i) => ({ own: n, shown: shown[at + i] ?? n })));
      at += own.length;
    }
    return out;
  }

  private cut(shape: ShapeId, tools: ShapeId[]): Promise<{ shape: ShapeId }> {
    return this.checkRemoval(shape, this.geometry.request({ op: 'cut', shape, tools }), CUT_SAYS);
  }

  /** The faces picked, each split one as the pieces it has on this body. */
  private async pieces(body: Body, faces: readonly string[]): Promise<string[]> {
    const names = (await this.mesh(body)).faceNames;
    return faces.flatMap((name) => {
      if (names.includes(name)) return [name];
      const base = baseName(name);
      const found = names.filter((n) => baseName(n) === base);
      return found.length ? found : [name];
    });
  }

  /**
   * Runs an operation that moves faces, and fails when they ran through other
   * faces. The kernel can call such a shape fine, but its faces no longer
   * close round its volume, so it draws with holes and prints wrong.
   */
  private async whole(key: string, req: GeometryRequest): Promise<{ shape: ShapeId }> {
    const result = (await this.geometry.request(req)) as { shape: ShapeId };
    const [mesh, measure] = await Promise.all([
      this.geometry.request({ op: 'tessellate', shape: result.shape }),
      this.measure(result.shape),
    ]);
    if (!closesRound(mesh, measure.volume)) {
      await this.release([result.shape]);
      throw new GeometryServiceError(
        'CONSTRUCTION_FAILED',
        `${req.op} failed: faces run through each other`,
        req.op,
      );
    }
    this.meshCache.set(key, { mesh, measure });
    return result;
  }

  /** Fails when an operation that removes material removed none, or all of it. */
  private async checkRemoval(
    shape: ShapeId,
    run: Promise<{ shape: ShapeId }>,
    say: { all: [string, string]; none: [string, string] },
  ): Promise<{ shape: ShapeId }> {
    const result = await run;
    const [before, after] = await Promise.all([
      this.measure(shape),
      // Nothing left has no bounding box, so measuring it fails.
      this.measure(result.shape).catch(() => null),
    ]);
    let problem: FriendlyError | null = null;
    if (!after || after.volume < 1e-9) problem = new FriendlyError(...say.all);
    else if (Math.abs(before.volume - after.volume) <= 1e-9 * Math.max(1, before.volume))
      problem = new FriendlyError(...say.none);
    if (problem) {
      await this.release([result.shape]);
      throw problem;
    }
    return result;
  }

  private async cached(key: string, make: () => Promise<{ shape: ShapeId }>): Promise<ShapeId> {
    const hit = this.shapeCache.get(key);
    if (hit) {
      this.live.add(key);
      // Refresh recency.
      this.shapeCache.delete(key);
      this.shapeCache.set(key, hit);
      return hit;
    }
    const { shape } = await make();
    this.shapeCache.set(key, shape);
    this.live.add(key);
    return shape;
  }

  /**
   * Releases the least recently used shapes beyond the cache size. Shapes the
   * latest rebuild used are kept on top of it: a long part would otherwise
   * push its own early features out and rebuild them every time.
   */
  private async trim() {
    const extra = this.shapeCache.size - this.live.size - this.cacheSize;
    if (extra <= 0) return;
    const drop: ShapeId[] = [];
    for (const [key, shape] of this.shapeCache) {
      if (drop.length >= extra) break;
      if (this.live.has(key)) continue;
      drop.push(shape);
      this.shapeCache.delete(key);
      this.meshCache.delete(key);
    }
    await this.release(drop);
  }

  /** True when the request builds. The trial shape is released straight away. */
  private async builds(req: GeometryRequest): Promise<boolean> {
    try {
      const r = (await this.geometry.request(req)) as { shape: ShapeId };
      const ok =
        req.op !== 'shell' ||
        closesRound(
          await this.geometry.request({ op: 'tessellate', shape: r.shape }),
          (await this.measure(r.shape)).volume,
        );
      await this.release([r.shape]);
      return ok;
    } catch {
      return false;
    }
  }

  private async probe<T>(key: string, run: () => Promise<T>): Promise<T> {
    if (this.probes.has(key)) return this.probes.get(key) as T;
    const v = await run();
    if (this.probes.size >= 256) this.probes.delete(this.probes.keys().next().value!);
    this.probes.set(key, v);
    return v;
  }

  /**
   * The largest size under `size` that builds, rounded down to a value
   * people would type, or undefined when even a tiny one fails. Found by
   * halving the range, then checked once more at the rounded value.
   */
  private async largestThatBuilds(
    key: string,
    size: number,
    req: (v: number) => GeometryRequest,
  ): Promise<number | undefined> {
    // The answer holds for any size above it, so a slider dragged further
    // out reuses it.
    const known = this.probes.get(`max:${key}`) as { max?: number; from: number } | undefined;
    if (known && (known.from === size || (known.max !== undefined && known.max < size)))
      return known.max;
    return this.probe(`max:${key}|${size}`, async () => {
      let lo = 0;
      let hi = size;
      for (let i = 0; i < 8; i++) {
        const mid = (lo + hi) / 2;
        if (await this.builds(req(mid))) lo = mid;
        else hi = mid;
      }
      let max: number | undefined;
      for (let v = floorTidy(lo); v >= 0.01; v = floorTidy(v * 0.9))
        if (await this.builds(req(v))) {
          max = v;
          break;
        }
      this.probes.set(`max:${key}`, { max, from: size });
      return max;
    });
  }

  /**
   * Edges to leave out so the rest builds at the feature's size, by
   * generated name. Edges are added one at a time and any that makes the
   * set fail is blamed, so the edges left always build together. Empty when
   * that would blame most of them: then the size is simply too big.
   */
  private culpritEdges(
    f: FilletFeature | ChamferFeature,
    body: Body,
    req: (edges: EdgeSelector) => GeometryRequest,
  ): Promise<string[]> {
    const size = f.type === 'fillet' ? f.radius : f.distance;
    return this.probe(
      `edges:${body.key}|${f.type}|${size}|${JSON.stringify(f.edges)}`,
      async () => {
        const names = [
          ...new Set(f.edges.kind === 'names' ? f.edges.names : (await this.mesh(body)).edgeNames),
        ];
        // Past this many, one trial per edge costs more than it tells.
        if (names.length < 2 || names.length > MAX_EDGE_TRIALS) return [];
        const kept: string[] = [];
        const bad: string[] = [];
        for (const n of names) {
          if (bad.length * 2 > names.length) return [];
          if (await this.builds(req({ kind: 'names', names: [...kept, n] }))) kept.push(n);
          else bad.push(n);
        }
        return bad.length * 2 > names.length || !kept.length ? [] : bad;
      },
    );
  }

  /**
   * A fillet, chamfer or shell that failed: which edges are to blame, and
   * the largest size that does build, offered as the fix.
   */
  private async explainSize(
    f: FilletFeature | ChamferFeature | ShellFeature,
    body: Body,
  ): Promise<FeatureStatus> {
    if (f.type === 'shell') {
      const { solids = 1 } = await this.measure(body.shape);
      if (solids > 1)
        return {
          state: 'error',
          message: `This body is in ${solids} separate pieces.`,
          hint: `Put ${f.name} before the feature that splits it.`,
        };
      const safe = await this.largestThatBuilds(
        `shell:${body.key}|${JSON.stringify(f.faces)}`,
        f.thickness,
        (thickness) => ({ op: 'shell', shape: body.shape, thickness, faces: f.faces, name: f.id }),
      );
      if (safe === undefined)
        return {
          state: 'error',
          message: 'This body could not be hollowed.',
          hint: 'Open different faces.',
        };
      return {
        state: 'error',
        message: `The walls are too thick for this body.`,
        hint: `The thickest that builds is ${safe} mm.`,
        fix: { label: `Use ${safe} mm`, params: { thickness: safe } },
      };
    }
    const fillet = f.type === 'fillet';
    const size = fillet ? f.radius : f.distance;
    const make = (v: number, edges: EdgeSelector): GeometryRequest =>
      fillet
        ? { op: 'fillet', shape: body.shape, radius: v, edges, name: f.id }
        : { op: 'chamfer', shape: body.shape, distance: v, edges, name: f.id };
    const culprits = await this.culpritEdges(f, body, (edges) => make(size, edges));
    const safe = await this.largestThatBuilds(
      `${f.type}:${body.key}|${JSON.stringify(f.edges)}`,
      size,
      (v) => make(v, f.edges),
    );
    const what = fillet ? 'round' : 'bevel';
    const fix =
      safe === undefined
        ? undefined
        : { label: `Use ${safe} mm`, params: fillet ? { radius: safe } : { distance: safe } };
    if (culprits.length)
      return {
        state: 'error',
        message: `${culprits.length === 1 ? '1 edge' : `${culprits.length} edges`} can\u2019t take a ${size} mm ${what}.`,
        hint:
          safe === undefined
            ? `Leave ${culprits.length === 1 ? 'it' : 'them'} out. Marked in red.`
            : `Use ${safe} mm or less, or leave ${culprits.length === 1 ? 'it' : 'them'} out. Marked in red.`,
        fix,
        edges: culprits,
      };
    if (safe === undefined)
      return {
        state: 'error',
        message: `These edges could not be ${fillet ? 'rounded' : 'beveled'}.`,
        hint: 'Pick fewer edges.',
      };
    return {
      state: 'error',
      message: `The ${fillet ? 'radius' : 'distance'} is too large for these edges.`,
      hint: `The largest that builds is ${safe} mm.`,
      fix,
    };
  }

  /** Turns kernel failures into messages a beginner can act on. */
  private async explain(f: Feature, e: unknown, body: Body | null): Promise<FeatureStatus> {
    if (e instanceof FriendlyError)
      return {
        state: 'error',
        message: e.message,
        hint: e.hint,
        ...(e.fix ? { fix: e.fix } : {}),
      };
    if (
      e instanceof GeometryServiceError &&
      e.code === 'NOT_FOUND' &&
      usesEdges(f) &&
      f.edges.kind === 'names' &&
      e.message.startsWith('missing edges: ')
    ) {
      const missing = new Set(e.message.slice('missing edges: '.length).split(', '));
      const kept = f.edges.names.filter((n) => !missing.has(n));
      const count = f.edges.names.length - kept.length;
      return {
        state: 'error',
        message: `${count === 1 ? '1 picked edge is' : `${count} picked edges are`} gone.`,
        hint: kept.length ? 'Skip them, or pick the edges again.' : 'Pick the edges again.',
        fix: kept.length
          ? { label: 'Skip missing', params: { edges: { kind: 'names', names: kept } } }
          : undefined,
      };
    }
    if (
      e instanceof GeometryServiceError &&
      e.code === 'NOT_FOUND' &&
      usesFaces(f) &&
      e.message.startsWith('missing faces: ')
    ) {
      const missing = new Set(e.message.slice('missing faces: '.length).split(', '));
      const kept = f.faces.filter((n) => !missing.has(n));
      const count = f.faces.length - kept.length;
      return {
        state: 'error',
        message: `${count === 1 ? '1 picked face is' : `${count} picked faces are`} gone.`,
        hint: 'Skip them, or pick the faces again.',
        fix: { label: 'Skip missing', params: { faces: kept } },
      };
    }
    if (e instanceof GeometryServiceError && e.code === 'BAD_REQUEST' && f.type === 'thread')
      return {
        state: 'error',
        message: e.message.endsWith('is not round')
          ? 'Only round faces can be threaded.'
          : 'The pitch is too coarse for this face.',
        hint: e.message.endsWith('is not round') ? 'Pick the faces again.' : 'Try a finer pitch.',
      };
    if (e instanceof GeometryServiceError && f.type === 'import')
      return {
        state: 'error',
        message: e.message.includes('no solids')
          ? `${f.file} has surfaces but no solids.`
          : `${f.file} could not be read.`,
        hint: e.message.includes('no solids')
          ? 'Export it as a solid from where it was made, then import it again.'
          : 'Save it again as STEP (AP203 or AP214) and import that.',
      };
    if (e instanceof GeometryServiceError && e.code === 'BAD_REQUEST' && f.type === 'align') {
      const m = e.message;
      const round = f.to === 'concentric';
      return {
        state: 'error',
        message: m.endsWith('is not flat')
          ? 'Only flat faces line up parallel or perpendicular.'
          : m.endsWith('is not round')
            ? 'Only round faces line up concentric.'
            : m.endsWith('point different ways')
              ? 'These axes point different ways.'
              : m.endsWith('move the body instead')
                ? 'This face is the whole body.'
                : m.endsWith('is square to the reference')
                  ? 'This face is square to the reference, so it can\u2019t turn parallel.'
                  : m.endsWith('is parallel to the reference')
                    ? 'This face is parallel to the reference, so it can\u2019t turn square.'
                    : 'This face can\u2019t line up with that.',
        hint: m.endsWith('point different ways')
          ? 'Pick a reference that runs the same way.'
          : m.endsWith('move the body instead')
            ? 'Use Move body instead.'
            : m.endsWith('to the reference')
              ? `Try ${f.to === 'parallel' ? 'Perpendicular' : 'Parallel'}, or another reference.`
              : round
                ? 'Pick round faces: a hole or a boss.'
                : 'Pick flat faces.',
      };
    }
    if (e instanceof GeometryServiceError && e.code === 'BAD_REQUEST' && f.type === 'bulge')
      return {
        state: 'error',
        message: e.message.endsWith('has holes')
          ? 'Faces with holes can\u2019t bulge yet.'
          : 'Only flat faces can bulge.',
        hint: e.message.endsWith('has holes')
          ? 'Bulge first, then add the holes.'
          : 'Pick the faces again.',
      };
    if (e instanceof GeometryServiceError && e.code === 'CONSTRUCTION_FAILED') {
      if (f.type === 'offset')
        return {
          state: 'error',
          message: `${f.faces.length === 1 ? 'This face' : 'These faces'} can\u2019t move ${Math.abs(f.distance)} mm.`,
          hint:
            f.distance < 0
              ? 'Try a smaller distance: it runs past the faces around it.'
              : 'Try a smaller distance, or pick fewer faces.',
        };
      if (f.type === 'align')
        return {
          state: 'error',
          message:
            f.to === 'concentric'
              ? 'This hole or boss can\u2019t move onto that axis.'
              : 'This face can\u2019t turn that far.',
          hint:
            f.to === 'concentric'
              ? 'It runs into other features there. Pick another reference.'
              : 'It runs past the faces around it. Pick a reference closer to its angle.',
        };
      if (f.type === 'bulge')
        return {
          state: 'error',
          message: 'This bulge runs into the rest of the part.',
          hint: 'Try a smaller height.',
        };
      if (f.type === 'thread')
        return {
          state: 'error',
          message: 'This face could not be threaded.',
          hint: 'Try a finer pitch, or a longer face.',
        };
      if (f.type === 'draft')
        return {
          state: 'error',
          message: 'These faces could not be tilted.',
          hint: 'Pick flat or round side faces, or try a smaller angle.',
        };
      if ((f.type === 'shell' || f.type === 'fillet' || f.type === 'chamfer') && body)
        return this.explainSize(f, body);
      if (f.type === 'extrude')
        return {
          state: 'error',
          message: 'This shape could not be extruded.',
          hint: 'Check that the sketch is a closed outline.',
        };
      if (f.type === 'revolve')
        return {
          state: 'error',
          message: 'This shape could not be revolved.',
          hint: 'Keep the outline off the axis, or try a smaller angle.',
        };
      if (f.type === 'loft')
        return {
          state: 'error',
          message: 'These outlines could not be lofted.',
          hint: 'Put the sketches on parallel planes at different heights, or try Ruled.',
        };
      if (f.type === 'sweep')
        return {
          state: 'error',
          message: 'This outline could not be swept along the path.',
          hint: 'Make the outline smaller than the tightest bend in the path.',
        };
      if (f.type === 'sheet')
        return {
          state: 'error',
          message: 'This sheet could not be built.',
          hint: 'Check that the flanges are longer than the bends need.',
        };
      if (f.type === 'mirror')
        return {
          state: 'error',
          message: 'The mirrored copy could not be built.',
          hint: 'Check that the copy does not just touch the original.',
        };
      if (f.type === 'pattern')
        return {
          state: 'error',
          message: 'These copies could not be built.',
          hint: 'Try fewer copies, or space them so they do not just touch.',
        };
      if (f.type === 'hole')
        return {
          state: 'error',
          message: 'These holes could not be drilled.',
          hint: 'Try a smaller size, or move the points off the edges.',
        };
      if (f.type === 'cut')
        return {
          state: 'error',
          message: 'This shape could not be cut.',
          hint: 'Try a different depth, or move the sketch so it does not just touch an edge.',
        };
    }
    return {
      state: 'error',
      message: 'This feature could not be built.',
      hint: e instanceof Error ? e.message : String(e),
    };
  }
}

interface PartName {
  own: string;
  shown: string;
}

/**
 * Which body each picked name is on, as that body names it. A name the part
 * shows is on one body. Any other matches every body that has it, or pieces
 * of it: a pick from before a second body took the same name.
 */
function sortPicks(bodies: PartName[][], picked: readonly string[]) {
  const mine = bodies.map(() => new Set<string>());
  const missing: string[] = [];
  for (const name of picked) {
    const base = baseName(name);
    const tests: ((n: PartName) => boolean)[] = [
      (n) => n.shown === name,
      (n) => n.own === name,
      (n) => baseName(n.own) === base,
    ];
    const test = tests.find((t) => bodies.some((b) => b.some(t)));
    if (!test) missing.push(name);
    else bodies.forEach((b, i) => b.filter(test).forEach((n) => mine[i]!.add(n.own)));
  }
  return { mine: mine.map((m) => [...m]), missing };
}

/** What a face-picking feature still needs, or null when it has its faces. */
function facesToPick(f: Feature): string | null {
  if (f.type === 'hole' && f.at && !f.at.points.length) return 'Pick the points to drill.';
  if (f.type === 'align' && f.reference === 'face' && f.faces.length === 1)
    return 'Pick the face to line it up with.';
  if (!usesFaces(f) || f.faces.length) return null;
  return f.type === 'shell'
    ? 'Pick the faces to leave open.'
    : f.type === 'thread'
      ? 'Pick the round faces to thread.'
      : f.type === 'bulge'
        ? 'Pick the flat faces to bulge.'
        : f.type === 'offset'
          ? 'Pick the faces to move.'
          : f.type === 'align'
            ? f.reference === 'face'
              ? 'Pick the face to move, then the one to line it up with.'
              : 'Pick the face to move.'
            : 'Pick the faces to tilt.';
}

class FriendlyError extends Error {
  constructor(
    message: string,
    readonly hint?: string,
    readonly fix?: FeatureFix,
  ) {
    super(message);
  }
}

/** A rigid move in a sketch: p -> m p + shift, with m a 2 x 2 matrix [a, b, c, d] by rows. */
export interface Move {
  m: [number, number, number, number];
  shift: [number, number];
}

/** Where copy i of a pattern goes: a turn round the sketch origin, or a shift. */
export function patternMove(f: PatternFeature, i: number): Move {
  if (f.kind === 'circular') {
    const step = f.angle >= 360 ? 360 / f.count : f.angle / (f.count - 1);
    const t = (step * i * Math.PI) / 180;
    return { m: [Math.cos(t), -Math.sin(t), Math.sin(t), Math.cos(t)], shift: [0, 0] };
  }
  const d = (f.direction * Math.PI) / 180;
  return { m: [1, 0, 0, 1], shift: [Math.cos(d) * f.spacing * i, Math.sin(d) * f.spacing * i] };
}

/** A reflection across the sketch's vertical axis (x -> -x) or horizontal axis (y -> -y). */
export function mirrorMove(f: MirrorFeature): Move {
  return { m: f.across === 'vertical' ? [-1, 0, 0, 1] : [1, 0, 0, -1], shift: [0, 0] };
}

/**
 * A sketch with every point moved. Ids stay, so curve tags and generated names
 * line up. The fixed origin cannot move, so curves on it get a moved copy. A
 * reflection turns arcs the other way round, so their ends swap.
 */
function moveSketch(s: Sketch, { m: [a, b, c, d], shift }: Move): Sketch {
  const flip = a * d - b * c < 0;
  const moved = `${ORIGIN}+`;
  let used = false;
  const swap = (id: string) => (id === ORIGIN ? ((used = true), moved) : id);
  const geometry: Sketch['geometry'] = s.geometry.map((g) => {
    switch (g.kind) {
      case 'point':
        return { ...g, x: a * g.x + b * g.y + shift[0], y: c * g.x + d * g.y + shift[1] };
      case 'line':
        return { ...g, a: swap(g.a), b: swap(g.b) };
      case 'circle':
        return { ...g, center: swap(g.center) };
      case 'arc': {
        const [start, end] = flip ? [g.end, g.start] : [g.start, g.end];
        return { ...g, center: swap(g.center), start: swap(start), end: swap(end) };
      }
    }
  });
  if (used) geometry.push({ id: moved, kind: 'point', x: shift[0], y: shift[1] });
  return { ...s, geometry };
}

/** The sketch a feature builds from, once it has built. */
function sketchOf(
  doc: SparrowDocument,
  f: { type: string; sketch: Id },
  status: Map<Id, FeatureStatus>,
): SketchFeature {
  const sketch = doc.part.features.find((s) => s.id === f.sketch);
  const st = sketch && status.get(sketch.id);
  if (!sketch || sketch.type !== 'sketch')
    throw new FriendlyError('Its sketch is missing.', `Pick a sketch to ${f.type}.`);
  if (!st || st.state !== 'ok')
    throw new FriendlyError(
      `${sketch.name} is ${st?.state === 'suppressed' ? 'suppressed' : 'after this feature'}.`,
      st?.state === 'suppressed' ? `Unsuppress ${sketch.name}.` : undefined,
    );
  return sketch;
}

/** Points in a sketch that no curve uses: where holes go. */
export function holeCenters(sketch: SketchFeature): HoleCenter[] {
  const used = new Set<string>();
  for (const g of sketch.sketch.geometry)
    if (g.kind !== 'point') curvePoints(g).forEach((p) => used.add(p));
  return sketch.sketch.geometry
    .filter((g): g is SketchPoint => g.kind === 'point' && !used.has(g.id))
    .map((p) => ({ at: [p.x, p.y], tag: p.id }));
}

/**
 * True when a mesh holds the volume it should. Flat facets on round faces miss
 * a little of it: at most the mesh tolerance over the whole surface.
 */
export function closesRound(mesh: MeshData, volume: number): boolean {
  const { positions: p, indices } = mesh;
  let held = 0;
  let area = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i]! * 3, indices[i + 1]! * 3, indices[i + 2]! * 3];
    const [ax, ay, az] = [p[a]!, p[a + 1]!, p[a + 2]!];
    const [ux, uy, uz] = [p[b]! - ax, p[b + 1]! - ay, p[b + 2]! - az];
    const [vx, vy, vz] = [p[c]! - ax, p[c + 1]! - ay, p[c + 2]! - az];
    const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    held += (ax * nx + ay * ny + az * nz) / 6;
    area += Math.hypot(nx, ny, nz) / 2;
  }
  return Math.abs(held - volume) <= MESH_TOLERANCE * area;
}

/** mm the services keep a mesh within by default. */
const MESH_TOLERANCE = 0.05;

type Says = { all: [string, string]; none: [string, string] };
const CUT_SAYS: Says = {
  all: ['The cut removes the whole body.', 'Make the sketch smaller.'],
  none: ['The cut misses the body.', 'Flip the direction or move the sketch over the body.'],
};
const HOLE_SAYS: Says = {
  all: ['The holes remove the whole body.', 'Make them smaller.'],
  none: ['The hole misses the body.', 'Move the points over the body, or flip it.'],
};

const THREAD_SAYS: Says = {
  all: ['The thread removes the whole body.', 'Try a finer pitch.'],
  none: ['The thread cuts nothing here.', 'Pick a round face that goes all the way round.'],
};

/** Trials of one edge at a time stop past this many edges. */
const MAX_EDGE_TRIALS = 40;

/** Rounds down to 2 significant figures, so a size that built still builds. */
export function floorTidy(v: number): number {
  if (!(v > 0)) return 0;
  const p = 10 ** (Math.floor(Math.log10(v)) - 1);
  return Number((Math.floor(v / p + 1e-9) * p).toPrecision(2));
}

/** A safe wall thickness: a fifth of the thinnest dimension of the body. */
export function suggestShell(m: MeasureResult): number {
  const dims = [0, 1, 2].map((i) => m.bbox.max[i]! - m.bbox.min[i]!);
  return Math.max(0.1, Math.floor(Math.min(...dims) * 0.2 * 10) / 10);
}

/** A safe fillet size: a bit under half the thinnest dimension of the body. */
export function suggestFillet(m: MeasureResult): number {
  const dims = [0, 1, 2].map((i) => m.bbox.max[i]! - m.bbox.min[i]!);
  const thinnest = Math.min(...dims);
  return Math.max(0.1, Math.floor(thinnest * 0.45 * 10) / 10);
}

/** The axis a revolve turns round, in sketch coordinates. */
function revolveAxis(sketch: SketchFeature, axis: RevolveAxis): Axis2 {
  if (axis.kind === 'datum') {
    const d = DATUM_DIRECTIONS[axis.axis];
    const { u, v, normal } = PLANE_FRAMES[sketch.plane];
    const dot = (a: readonly number[]) => a[0]! * d[0] + a[1]! * d[1] + a[2]! * d[2];
    if (Math.abs(dot(normal)) > 1e-9 || Math.abs(sketch.offset ?? 0) > 1e-9)
      throw new FriendlyError(
        `The ${axis.axis} axis is not in ${sketch.name}'s plane.`,
        'Pick an axis that lies in the sketch plane.',
      );
    return { origin: [0, 0], direction: [dot(u), dot(v)] };
  }
  if (axis.kind === 'horizontal') return { origin: [0, 0], direction: [1, 0] };
  if (axis.kind === 'vertical') return { origin: [0, 0], direction: [0, 1] };
  const line = sketch.sketch.geometry.find((g) => g.id === axis.line);
  const a = line?.kind === 'line' ? pointOf(sketch.sketch, line.a) : undefined;
  const b = line?.kind === 'line' ? pointOf(sketch.sketch, line.b) : undefined;
  if (!a || !b) throw new FriendlyError('The axis line is gone.', 'Pick another axis.');
  if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-9)
    throw new FriendlyError('The axis line has no length.', 'Pick another axis.');
  return { origin: [a.x, a.y], direction: [b.x - a.x, b.y - a.y] };
}

/** True when a profile has points on both sides of the axis. */
function crossesAxis(profile: Profile, axis: Axis2): boolean {
  const [ox, oy] = axis.origin;
  const len = Math.hypot(axis.direction[0], axis.direction[1]);
  const [dx, dy] = [axis.direction[0] / len, axis.direction[1] / len];
  const side = (p: Vec2) => dx * (p[1] - oy) - dy * (p[0] - ox);
  const pts: number[] = [];
  const loops = profile.kind === 'polygon' ? [] : [profile.outer, ...profile.holes];
  if (profile.kind === 'polygon') pts.push(...profile.points.map(side));
  for (const loop of loops) {
    if (loop.kind === 'circle') {
      const d = side(loop.center);
      pts.push(d - loop.radius, d + loop.radius);
    } else
      for (const s of loop.segments) {
        pts.push(side(s.from), side(s.to));
        if (s.kind === 'arc') pts.push(side(s.mid));
      }
  }
  const tol = 1e-6;
  return pts.some((d) => d > tol) && pts.some((d) => d < -tol);
}

/** A short stand-in for a long text in cache keys: its length and two FNV-1a hashes. */
function textKey(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x811c9dc5) >>> 0;
  }
  return `${text.length}:${a.toString(36)}:${b.toString(36)}`;
}
