import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import {
  CommandBus,
  CommandError,
  ExpressionError,
  Rebuilder,
  SketchSolver,
  addCircle,
  addConstraint,
  addLine,
  addPoint,
  addRectangle,
  addSlot,
  createDocument,
  emptySketch,
  evaluateVariables,
  isBindable,
  settle,
  findFeature,
  hole,
  holeCenters,
  loft,
  sweep,
  sheet,
  draft,
  thread,
  bulge,
  pattern,
  mirror,
  newId,
  nextName,
  readSpcad,
  writeSpcad,
  stlTo3mf,
  type Command,
  type Feature,
  type FeatureStatus,
  type HistoryEntry,
  type RebuildResult,
  type Sketch,
  type SketchFeature,
  type SparrowDocument,
} from '@sparrowcad/core';
import type {
  EdgeSelector,
  ExportFormat,
  ExtrudeDirection,
  GeometryClient,
  PlaneId,
} from '@sparrowcad/protocol';

/**
 * One AI assistant working on one .spcad file.
 *
 * Edits are staged, never written straight away: add_feature and
 * set_parameter check each change against the document and queue it,
 * preview_changes rebuilds the result without touching the file, and
 * apply_changes runs the whole queue through the command bus as one undo
 * step tagged `agent`, then saves. Nothing leaves this machine.
 */

export type PlaneName = 'top' | 'front' | 'right';

export type SketchShape =
  | { kind: 'rectangle'; width: number; height: number; center?: [number, number] }
  | { kind: 'circle'; radius: number; center?: [number, number] }
  /** A lone point: where a hole goes. */
  | { kind: 'point'; center: [number, number] }
  /** Straight sides with round ends; length is between the end centres. */
  | { kind: 'slot'; length: number; width: number; center?: [number, number]; angle?: number }
  /** Lines through the points in turn: a path to sweep along. Closed joins the last to the first. */
  | { kind: 'path'; points: [number, number][]; closed?: boolean };

export type FeatureSpec =
  | {
      type: 'sketch';
      name?: string;
      plane?: PlaneName;
      /** mm along the plane normal: 10 puts a top sketch on a 10 mm tall part. */
      offset?: number;
      shapes: SketchShape[];
    }
  | {
      type: 'extrude' | 'cut';
      name?: string;
      sketch: string;
      depth: number;
      direction?: ExtrudeDirection;
    }
  | {
      type: 'revolve';
      name?: string;
      sketch: string;
      angle?: number;
      axis?: 'horizontal' | 'vertical';
    }
  | { type: 'fillet'; name?: string; radius: number; edges?: 'all' | string[] }
  | { type: 'chamfer'; name?: string; distance: number; edges?: 'all' | string[] }
  | { type: 'shell'; name?: string; thickness: number; faces: string[] }
  | {
      type: 'bulge';
      name?: string;
      /** mm out at the middle of each face; negative dips in. */
      height: number;
      /** Flat faces to bulge, by names from get_tree. */
      faces: string[];
    }
  | {
      type: 'thread';
      name?: string;
      /** mm per turn; default 1.25. */
      pitch?: number;
      /** Round faces to thread, by names from get_tree. */
      faces: string[];
      /** Chamfer each open end so the thread starts easily. */
      leadIn?: boolean;
    }
  | {
      type: 'draft';
      name?: string;
      /** Degrees: positive narrows the part along the pull, negative widens it. */
      angle: number;
      faces: string[];
      /** The neutral plane, default top; the pull goes along its normal. */
      plane?: PlaneName;
      offset?: number;
    }
  | {
      type: 'loft';
      name?: string;
      /** Sketches to pass through, first to last, by name or id. */
      sketches: string[];
      ruled?: boolean;
    }
  | {
      type: 'sweep';
      name?: string;
      /** The sketch with the outline to move, by name or id. */
      sketch: string;
      /** The sketch with the path, by name or id. */
      path: string;
    }
  | {
      type: 'sheet';
      name?: string;
      /** The open line path of the side view, by name or id. */
      sketch: string;
      thickness?: number;
      radius?: number;
      width?: number;
      flip?: boolean;
    }
  | {
      type: 'mirror';
      name?: string;
      /** Extrudes, cuts or holes to mirror, by name or id. */
      features: string[];
      across?: 'vertical' | 'horizontal';
    }
  | {
      type: 'pattern';
      name?: string;
      /** Extrudes, cuts or holes to repeat, by name or id. */
      features: string[];
      kind?: 'linear' | 'circular';
      count: number;
      spacing?: number;
      direction?: number;
      angle?: number;
    }
  | {
      type: 'hole';
      name?: string;
      sketch: string;
      diameter: number;
      /** Omit to go all the way through. */
      depth?: number;
      flip?: boolean;
      counterbore?: { diameter: number; depth: number };
      countersink?: { diameter: number; angle: number };
    };

/** A change waiting for apply_changes. */
export interface PendingChange {
  summary: string;
  commands: Command[];
}

export interface FeatureView {
  id: string;
  name: string;
  type: Feature['type'];
  params: Record<string, unknown>;
  status: FeatureStatus;
}

export interface BodyView {
  volume: number;
  bbox: { min: readonly number[]; max: readonly number[] };
  /** Generated face names, for shells. */
  faces: string[];
  edges: string[];
}

export interface TreeView {
  file: string;
  name: string;
  units: 'mm';
  rollback: number | null;
  /** Named values settings can use, with what each works out to. */
  variables: { name: string; expr: string; value: number | null }[];
  features: FeatureView[];
  body: BodyView | null;
  pending: string[];
}

const PLANES: Record<PlaneName, PlaneId> = { top: 'XY', front: 'XZ', right: 'YZ' };
const PLANE_NAMES: Record<PlaneId, PlaneName> = { XY: 'top', XZ: 'front', YZ: 'right' };

export class AgentSession {
  private bus: CommandBus;
  private rebuilder: Rebuilder;
  private fileHistory: HistoryEntry[] = [];
  private mtime = 0;
  private queue: PendingChange[] = [];
  private solver: SketchSolver | undefined;

  private constructor(
    readonly path: string,
    geometry: GeometryClient,
    doc: SparrowDocument,
  ) {
    this.bus = new CommandBus(doc);
    this.rebuilder = new Rebuilder(geometry);
  }

  /** Opens a .spcad file, or starts a new document that is saved there on the first apply. */
  static async open(path: string, geometry: GeometryClient): Promise<AgentSession> {
    if (extname(path).toLowerCase() !== '.spcad')
      throw new Error('Point the server at a .spcad file.');
    const name = basename(path, extname(path));
    const session = new AgentSession(path, geometry, createDocument(name));
    session.solver = await SketchSolver.create();
    await session.reloadIfChanged();
    return session;
  }

  get doc(): SparrowDocument {
    return this.bus.doc;
  }

  get pending(): readonly PendingChange[] {
    return this.queue;
  }

  /**
   * Every pending command, plus the updates that keep numbers tied to
   * variables in line with them.
   */
  private commands(extra: Command[] = []): Command[] {
    const list = [...this.queue.flatMap((c) => c.commands), ...extra];
    try {
      return [...list, ...settle(this.bus.preview(list), this.solver)];
    } catch (e) {
      if (e instanceof ExpressionError) throw new CommandError(e.message);
      throw e;
    }
  }

  /** The document with every pending change applied. */
  private staged(extra: Command[] = []): SparrowDocument {
    return this.bus.preview(this.commands(extra));
  }

  /** Checks commands against the staged document, then queues them. */
  private stage(summary: string, commands: Command[]): PendingChange {
    this.staged(commands); // throws CommandError, and nothing is queued
    const change = { summary, commands };
    this.queue.push(change);
    return change;
  }

  async getTree(): Promise<TreeView> {
    await this.reloadIfChanged();
    return this.view(this.doc, await this.rebuilder.rebuild(this.doc));
  }

  async addFeature(spec: FeatureSpec): Promise<{ id: string; name: string; pending: string[] }> {
    await this.reloadIfChanged();
    const doc = this.staged();
    const feature = buildFeature(doc, spec);
    this.stage(`Add ${feature.name}`, [{ type: 'feature.add', feature }]);
    return { id: feature.id, name: feature.name, pending: this.summaries() };
  }

  async setParameter(
    ref: string,
    parameter: string,
    value: unknown,
  ): Promise<{ feature: string; pending: string[] }> {
    await this.reloadIfChanged();
    const doc = this.staged();
    const f = resolveFeature(doc, ref);
    const cmd = parameterCommand(doc, f, parameter, value);
    this.stage(
      `Set ${f.name} ${parameter} to ${JSON.stringify(value)}`,
      Array.isArray(cmd) ? cmd : [cmd],
    );
    return { feature: f.name, pending: this.summaries() };
  }

  /** Adds or changes a named value; null deletes it. */
  async setVariable(
    name: string,
    value: string | number | null,
  ): Promise<{ variables: TreeView['variables']; pending: string[] }> {
    await this.reloadIfChanged();
    const expr = value === null ? null : String(value);
    this.stage(value === null ? `Delete variable ${name}` : `Set variable ${name} = ${expr}`, [
      { type: 'variable.set', name: name.trim(), expr },
    ]);
    return { variables: variablesView(this.staged()), pending: this.summaries() };
  }

  /** Moves a feature directly above or below another one, or to the top or bottom of the tree. */
  async moveFeature(
    ref: string,
    where: { above?: string; below?: string; to?: 'top' | 'bottom' },
  ): Promise<{ feature: string; order: string[]; pending: string[] }> {
    await this.reloadIfChanged();
    const doc = this.staged();
    const f = resolveFeature(doc, ref);
    const given = [where.above, where.below, where.to].filter((x) => x !== undefined);
    if (given.length !== 1) throw new CommandError('Give one of above, below or to.');
    const list = doc.part.features;
    let to: number;
    let place: string;
    if (where.to) {
      to = where.to === 'top' ? 0 : list.length;
      place = `to the ${where.to}`;
    } else {
      const other = resolveFeature(doc, (where.above ?? where.below)!);
      if (other.id === f.id) throw new CommandError('Pick a different feature to move next to.');
      const at = list.findIndex((x) => x.id === other.id);
      to = where.above !== undefined ? at : at + 1;
      place = `${where.above !== undefined ? 'above' : 'below'} ${other.name}`;
    }
    const cmd: Command = { type: 'feature.move', id: f.id, to };
    this.stage(`Move ${f.name} ${place}`, [cmd]);
    return {
      feature: f.name,
      order: this.staged().part.features.map((x) => x.name),
      pending: this.summaries(),
    };
  }

  /** Rebuilds the staged document. The file and the undo history do not change. */
  async previewChanges(): Promise<{
    pending: string[];
    before: BodyView | null;
    after: TreeView;
  }> {
    await this.reloadIfChanged();
    const current = await this.rebuilder.rebuild(this.doc);
    const staged = this.staged();
    const after = this.view(staged, await this.rebuilder.rebuild(staged));
    return { pending: this.summaries(), before: bodyView(current), after };
  }

  /** Runs every pending change as one undo step and saves the file. */
  async applyChanges(
    label?: string,
  ): Promise<{ applied: string[]; saved: string; tree: TreeView }> {
    await this.reloadIfChanged();
    if (!this.queue.length)
      throw new CommandError('Nothing to apply. Add or change a feature first.');
    const applied = this.summaries();
    this.bus.execute(this.commands(), {
      source: 'agent',
      label: label?.trim() || applied.join('; '),
    });
    this.queue = [];
    await this.save();
    return { applied, saved: this.path, tree: await this.getTree() };
  }

  discardChanges(): { discarded: string[] } {
    const discarded = this.summaries();
    this.queue = [];
    return { discarded };
  }

  /** Undoes the last applied step and saves. Only undoes this server's own steps. */
  async undo(): Promise<{ undone: string; tree: TreeView }> {
    const label = this.bus.undoLabel;
    if (!label || !this.bus.undo())
      throw new CommandError('Nothing to undo since the file was opened or changed in the app.');
    await this.save();
    return { undone: label, tree: await this.getTree() };
  }

  /**
   * Exports the applied document (not pending changes) next to the .spcad file.
   * Only a file name is taken, so exports cannot land anywhere else.
   */
  async export(
    format: ExportFormat | '3mf',
    fileName?: string,
  ): Promise<{ file: string; bytes: number }> {
    await this.reloadIfChanged();
    const result = await this.rebuilder.rebuild(this.doc);
    if (!result.body)
      throw new CommandError('There is no solid to export yet. Add an extrude first.');
    if (result.failed) {
      const f = findFeature(this.doc, result.failed);
      throw new CommandError(`${f?.name ?? 'A feature'} fails to build. Fix it before exporting.`);
    }
    const ext = `.${format}`;
    let name = basename(fileName?.trim() || basename(this.path, extname(this.path)));
    if (extname(name).toLowerCase() !== ext) name += ext;
    const file = join(dirname(this.path), name);
    const out = await this.rebuilder.export(result.body.shape, format === '3mf' ? 'stl' : format);
    const data = format === '3mf' ? stlTo3mf(out.data, this.doc.name) : out.data;
    await writeFile(file, data);
    return { file, bytes: data.byteLength };
  }

  private summaries() {
    return this.queue.map((c) => c.summary);
  }

  private view(doc: SparrowDocument, r: RebuildResult): TreeView {
    return {
      file: this.path,
      name: doc.name,
      units: doc.units,
      rollback: doc.part.rollback,
      variables: variablesView(doc),
      features: doc.part.features.map((f) => ({
        id: f.id,
        name: f.name,
        type: f.type,
        params: {
          ...describeParams(doc, f),
          ...(f.bindings ? { linked: bindingsView(f) } : {}),
        },
        status: r.status.get(f.id) ?? { state: 'ok' },
      })),
      body: bodyView(r),
      pending: this.summaries(),
    };
  }

  /** Picks up edits made in the app since the last read, so the two never overwrite each other. */
  private async reloadIfChanged() {
    let info;
    try {
      info = await stat(this.path);
    } catch {
      return; // not saved yet
    }
    if (info.mtimeMs === this.mtime) return;
    const { doc, history } = readSpcad(new Uint8Array(await readFile(this.path)));
    this.fileHistory = history;
    this.bus.reset(doc);
    this.mtime = info.mtimeMs;
  }

  /** Writes to a temporary file first so a crash never leaves a half-written document. */
  private async save() {
    const bytes = writeSpcad(
      this.doc,
      [...this.fileHistory, ...this.bus.history],
      'sparrowcad-mcp',
    );
    const tmp = `${this.path}.${process.pid}.tmp`;
    await writeFile(tmp, bytes);
    await rename(tmp, this.path);
    this.mtime = (await stat(this.path)).mtimeMs;
  }
}

function variablesView(doc: SparrowDocument): TreeView['variables'] {
  const vars = doc.part.variables ?? [];
  const values = evaluateVariables(vars).values;
  return vars.map((v) => ({ ...v, value: values?.get(v.name) ?? null }));
}

/** Bound settings by the names set_parameter uses. */
function bindingsView(f: Feature): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, expr] of Object.entries(f.bindings ?? {})) {
    const [a, b] = key.split('.');
    out[b ? a + b[0]!.toUpperCase() + b.slice(1) : key] = expr;
  }
  return out;
}

/** The binding key behind a set_parameter name: counterboreDepth is counterbore.depth. */
function bindKey(parameter: string): string {
  const m = /^(counterbore|countersink)([A-Z]\w*)$/.exec(parameter);
  return m ? `${m[1]}.${m[2]!.toLowerCase()}` : parameter;
}

function bodyView(r: RebuildResult): BodyView | null {
  if (!r.body) return null;
  const { volume, bbox } = r.body.measure;
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return {
    volume: round(volume),
    bbox: { min: bbox.min.map(round), max: bbox.max.map(round) },
    faces: [...new Set(r.body.mesh.faceNames)],
    edges: r.body.mesh.edgeNames,
  };
}

/** Finds a feature by id or by name (case does not matter). */
export function resolveFeature(doc: SparrowDocument, ref: string): Feature {
  const byId = findFeature(doc, ref);
  if (byId) return byId;
  const key = ref.trim().toLowerCase();
  const byName = doc.part.features.find((f) => f.name.toLowerCase() === key);
  if (byName) return byName;
  const names = doc.part.features.map((f) => f.name);
  throw new CommandError(
    names.length
      ? `No feature called ${ref}. Features: ${names.join(', ')}.`
      : `No feature called ${ref}. The document is empty.`,
  );
}

function buildFeature(doc: SparrowDocument, spec: FeatureSpec): Feature {
  const name = spec.name?.trim() || nextName(doc, spec.type);
  if (doc.part.features.some((f) => f.name.toLowerCase() === name.toLowerCase()))
    throw new CommandError(`${name} already exists. Pick another name.`);
  switch (spec.type) {
    case 'sketch': {
      if (!spec.shapes.length) throw new CommandError('A sketch needs at least one shape.');
      return {
        id: newId(),
        type: 'sketch',
        name,
        plane: PLANES[spec.plane ?? 'top'],
        ...(spec.offset ? { offset: spec.offset } : {}),
        sketch: buildSketch(spec.shapes),
      };
    }
    case 'extrude':
    case 'cut': {
      const sketch = resolveFeature(doc, spec.sketch);
      if (sketch.type !== 'sketch') throw new CommandError(`${sketch.name} is not a sketch.`);
      return {
        id: newId(),
        type: spec.type,
        name,
        sketch: sketch.id,
        depth: spec.depth,
        direction: spec.direction ?? 'one',
      };
    }
    case 'revolve': {
      const sketch = resolveFeature(doc, spec.sketch);
      if (sketch.type !== 'sketch') throw new CommandError(`${sketch.name} is not a sketch.`);
      return {
        id: newId(),
        type: 'revolve',
        name,
        sketch: sketch.id,
        axis: { kind: spec.axis ?? 'vertical' },
        angle: spec.angle ?? 360,
      };
    }
    case 'fillet':
      return {
        id: newId(),
        type: 'fillet',
        name,
        radius: spec.radius,
        edges: edgeSelector(spec.edges ?? 'all'),
      };
    case 'loft': {
      const sketches = spec.sketches.map((r) => resolveFeature(doc, r));
      for (const s of sketches)
        if (s.type !== 'sketch') throw new CommandError(`${s.name} is not a sketch.`);
      const base = loft(doc, sketches as SketchFeature[]);
      return { ...base, name, ruled: spec.ruled ?? false };
    }
    case 'sweep': {
      const [outline, path] = [spec.sketch, spec.path].map((r) => resolveFeature(doc, r));
      for (const s of [outline!, path!])
        if (s.type !== 'sketch') throw new CommandError(`${s.name} is not a sketch.`);
      const base = sweep(doc, outline as SketchFeature, path as SketchFeature);
      return { ...base, name };
    }
    case 'sheet': {
      const side = resolveFeature(doc, spec.sketch);
      if (side.type !== 'sketch') throw new CommandError(`${side.name} is not a sketch.`);
      const base = sheet(doc, side);
      return {
        ...base,
        name,
        thickness: spec.thickness ?? base.thickness,
        radius: spec.radius ?? base.radius,
        width: spec.width ?? base.width,
        flip: spec.flip ?? base.flip,
      };
    }
    case 'mirror': {
      const base = mirror(
        doc,
        spec.features.map((r) => resolveFeature(doc, r)),
      );
      return { ...base, name, across: spec.across ?? base.across };
    }
    case 'pattern': {
      const base = pattern(
        doc,
        spec.features.map((r) => resolveFeature(doc, r)),
      );
      return {
        ...base,
        name,
        kind: spec.kind ?? 'linear',
        count: spec.count,
        spacing: spec.spacing ?? base.spacing,
        direction: spec.direction ?? base.direction,
        angle: spec.angle ?? base.angle,
      };
    }
    case 'hole': {
      const sketch = resolveFeature(doc, spec.sketch);
      if (sketch.type !== 'sketch') throw new CommandError(`${sketch.name} is not a sketch.`);
      if (spec.counterbore && spec.countersink)
        throw new CommandError('A hole takes a counterbore or a countersink, not both.');
      const base = hole(doc, sketch);
      return {
        ...base,
        name,
        diameter: spec.diameter,
        depth: spec.depth ?? base.depth,
        through: spec.depth === undefined,
        flip: spec.flip ?? false,
        kind: spec.counterbore ? 'counterbore' : spec.countersink ? 'countersink' : 'simple',
        counterbore: spec.counterbore ?? base.counterbore,
        countersink: spec.countersink ?? base.countersink,
      };
    }
    case 'bulge':
      if (!spec.faces.length)
        throw new CommandError('Pick at least one flat face to bulge, by a name from get_tree.');
      return { ...bulge(doc, spec.height), name, faces: spec.faces };
    case 'thread':
      if (!spec.faces.length)
        throw new CommandError('Pick at least one round face to thread, by a name from get_tree.');
      return {
        ...thread(doc, spec.pitch),
        name,
        faces: spec.faces,
        ...(spec.leadIn ? { leadIn: true } : {}),
      };
    case 'draft':
      if (!spec.faces.length)
        throw new CommandError('Pick at least one face to tilt, by a name from get_tree.');
      return {
        ...draft(doc, spec.angle),
        name,
        faces: spec.faces,
        plane: PLANES[spec.plane ?? 'top'],
        offset: spec.offset ?? 0,
      };
    case 'shell':
      if (!spec.faces.length)
        throw new CommandError('Pick at least one face to leave open, by a name from get_tree.');
      return { id: newId(), type: 'shell', name, thickness: spec.thickness, faces: spec.faces };
    case 'chamfer':
      return {
        id: newId(),
        type: 'chamfer',
        name,
        distance: spec.distance,
        edges: edgeSelector(spec.edges ?? 'all'),
      };
  }
}

/** Dimensioned shapes, so they stay editable in the sketcher. */
function buildSketch(shapes: SketchShape[]): Sketch {
  let s = emptySketch();
  for (const shape of shapes) {
    if (shape.kind === 'path') {
      const pts = shape.points;
      if (pts.length < 2) throw new CommandError('Paths need at least two points.');
      const ids: string[] = [];
      for (const [x, y] of pts) {
        const p = addPoint(s, x, y);
        s = p.sketch;
        ids.push(p.ids[0]!);
      }
      const n = shape.closed ? ids.length : ids.length - 1;
      for (let i = 0; i < n; i++) s = addLine(s, ids[i]!, ids[(i + 1) % ids.length]!).sketch;
      continue;
    }
    const [cx, cy] = shape.center ?? [0, 0];
    if (shape.kind === 'point') {
      s = addPoint(s, cx, cy).sketch;
    } else if (shape.kind === 'rectangle') {
      if (!(shape.width > 0 && shape.height > 0))
        throw new CommandError('Rectangles need a width and height above 0 mm.');
      const { width: w, height: h } = shape;
      const r = addRectangle(s, cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2);
      s = addConstraint(r.sketch, { kind: 'length', line: r.ids[4]!, value: w }).sketch;
      s = addConstraint(s, { kind: 'length', line: r.ids[5]!, value: h }).sketch;
    } else if (shape.kind === 'slot') {
      if (!(shape.length > 0 && shape.width > 0))
        throw new CommandError('Slots need a length and width above 0 mm.');
      const t = ((shape.angle ?? 0) * Math.PI) / 180;
      const dx = (Math.cos(t) * shape.length) / 2;
      const dy = (Math.sin(t) * shape.length) / 2;
      const r = addSlot(s, cx - dx, cy - dy, cx + dx, cy + dy, shape.width / 2);
      const [c0, c1, , , , , , , e0] = r.ids as [string, string, ...string[]];
      s = addConstraint(r.sketch, { kind: 'distance', a: c0, b: c1, value: shape.length }).sketch;
      s = addConstraint(s, { kind: 'radius', curve: e0!, value: shape.width / 2 }).sketch;
    } else {
      if (!(shape.radius > 0)) throw new CommandError('Circles need a radius above 0 mm.');
      const p = addPoint(s, cx, cy);
      const c = addCircle(p.sketch, p.ids[0]!, shape.radius);
      s = addConstraint(c.sketch, { kind: 'radius', curve: c.ids[0]!, value: shape.radius }).sketch;
    }
  }
  return s;
}

function edgeSelector(edges: 'all' | string[]): EdgeSelector {
  if (edges === 'all') return { kind: 'all' };
  if (!edges.length) throw new CommandError('Pick at least one edge, or use "all".');
  return { kind: 'names', names: edges };
}

/** Parameters an assistant can set, per feature type. */
export const PARAMETERS: Record<Feature['type'], string[]> = {
  sketch: ['name', 'suppressed', 'plane', 'offset'],
  extrude: ['name', 'suppressed', 'depth', 'direction'],
  cut: ['name', 'suppressed', 'depth', 'direction'],
  revolve: ['name', 'suppressed', 'angle', 'axis'],
  loft: ['name', 'suppressed', 'sketches', 'ruled'],
  deleteBody: ['name', 'suppressed', 'body'],
  mirrorPart: ['name', 'suppressed', 'plane'],
  offset: ['name', 'suppressed', 'distance', 'faces'],
  align: ['name', 'suppressed', 'to', 'reference', 'faces'],
  sweep: ['name', 'suppressed', 'sketch', 'path'],
  sheet: ['name', 'suppressed', 'sketch', 'thickness', 'radius', 'width', 'kFactor', 'flip'],
  fillet: ['name', 'suppressed', 'radius', 'edges'],
  chamfer: ['name', 'suppressed', 'distance', 'edges'],
  shell: ['name', 'suppressed', 'thickness', 'faces'],
  draft: ['name', 'suppressed', 'angle', 'plane', 'offset', 'faces'],
  thread: ['name', 'suppressed', 'pitch', 'faces'],
  bulge: ['name', 'suppressed', 'height', 'faces'],
  import: ['name', 'suppressed', 'up'],
  mirror: ['name', 'suppressed', 'features', 'across'],
  pattern: ['name', 'suppressed', 'features', 'kind', 'count', 'spacing', 'direction', 'angle'],
  hole: [
    'name',
    'suppressed',
    'kind',
    'diameter',
    'depth',
    'through',
    'flip',
    'counterboreDiameter',
    'counterboreDepth',
    'countersinkDiameter',
    'countersinkAngle',
  ],
};

function parameterCommand(
  doc: SparrowDocument,
  f: Feature,
  parameter: string,
  value: unknown,
): Command | Command[] {
  if (!PARAMETERS[f.type].includes(parameter))
    throw new CommandError(
      `${f.name} has no setting called ${parameter}. Try ${PARAMETERS[f.type].join(', ')}.`,
    );
  // A number setting given text follows that expression; a plain number unlinks it.
  const key = bindKey(parameter);
  if (isBindable(f, key)) {
    if (typeof value === 'string' && !Number.isFinite(Number(value)))
      return { type: 'feature.bind', id: f.id, key, expr: value };
    if (typeof value === 'string') value = Number(value);
    if (f.bindings?.[key] !== undefined)
      return [
        { type: 'feature.bind', id: f.id, key, expr: null },
        parameterCommand(doc, { ...f, bindings: {} } as Feature, parameter, value) as Command,
      ];
  }
  switch (parameter) {
    case 'name':
      if (typeof value !== 'string') throw new CommandError('Names are text.');
      if (
        doc.part.features.some(
          (o) => o.id !== f.id && o.name.toLowerCase() === value.trim().toLowerCase(),
        )
      )
        throw new CommandError(`${value} already exists. Pick another name.`);
      return { type: 'feature.rename', id: f.id, name: value };
    case 'suppressed':
      if (typeof value !== 'boolean') throw new CommandError('suppressed is true or false.');
      return { type: 'feature.suppress', id: f.id, suppressed: value };
    case 'plane': {
      const plane = PLANES[value as PlaneName];
      if (!plane) throw new CommandError('Plane is top, front or right.');
      return { type: 'feature.update', id: f.id, params: { plane } };
    }
    case 'axis':
      if (value !== 'horizontal' && value !== 'vertical')
        throw new CommandError('axis is "horizontal" or "vertical" (the sketch\'s own axes).');
      return { type: 'feature.update', id: f.id, params: { axis: { kind: value } } };
    case 'counterboreDiameter':
    case 'counterboreDepth':
    case 'countersinkDiameter':
    case 'countersinkAngle': {
      if (f.type !== 'hole' || typeof value !== 'number')
        throw new CommandError(`${parameter} is a number.`);
      const [group, key] = parameter.startsWith('counterbore')
        ? (['counterbore', parameter.slice(11).toLowerCase()] as const)
        : (['countersink', parameter.slice(11).toLowerCase()] as const);
      return {
        type: 'feature.update',
        id: f.id,
        params: { [group]: { ...f[group], [key]: value } },
      };
    }
    case 'features':
      if (!(Array.isArray(value) && value.every((v) => typeof v === 'string')))
        throw new CommandError('features is a list of feature names.');
      return {
        type: 'feature.update',
        id: f.id,
        params: { features: value.map((r) => resolveFeature(doc, r).id) },
      };
    case 'sketch':
    case 'path': {
      if (typeof value !== 'string') throw new CommandError(`${parameter} is a sketch name.`);
      const s = resolveFeature(doc, value);
      if (s.type !== 'sketch') throw new CommandError(`${s.name} is not a sketch.`);
      return { type: 'feature.update', id: f.id, params: { [parameter]: s.id } };
    }
    case 'sketches':
      if (!(Array.isArray(value) && value.every((v) => typeof v === 'string')))
        throw new CommandError('sketches is a list of sketch names.');
      return {
        type: 'feature.update',
        id: f.id,
        params: { sketches: value.map((r) => resolveFeature(doc, r).id) },
      };
    case 'faces':
      if (!(Array.isArray(value) && value.length && value.every((v) => typeof v === 'string')))
        throw new CommandError('faces is a list of face names from get_tree.');
      return { type: 'feature.update', id: f.id, params: { faces: value } };
    case 'edges':
      if (value !== 'all' && !(Array.isArray(value) && value.every((v) => typeof v === 'string')))
        throw new CommandError('edges is "all" or a list of edge names from get_tree.');
      return {
        type: 'feature.update',
        id: f.id,
        params: { edges: edgeSelector(value as 'all' | string[]) },
      };
    default:
      return { type: 'feature.update', id: f.id, params: { [parameter]: value } };
  }
}

function describeParams(doc: SparrowDocument, f: Feature): Record<string, unknown> {
  const common = f.suppressed ? { suppressed: true } : {};
  switch (f.type) {
    case 'sketch': {
      const curves = f.sketch.geometry.filter((g) => g.kind !== 'point' && !g.construction);
      const count = (kind: string) => curves.filter((g) => g.kind === kind).length;
      return {
        ...common,
        plane: PLANE_NAMES[f.plane],
        offset: f.offset ?? 0,
        lines: count('line'),
        circles: count('circle'),
        points: holeCenters(f).length,
        arcs: count('arc'),
      };
    }
    case 'extrude':
    case 'cut':
      return {
        ...common,
        sketch: findFeature(doc, f.sketch)?.name ?? f.sketch,
        depth: f.depth,
        direction: f.direction,
      };
    case 'revolve':
      return {
        ...common,
        sketch: findFeature(doc, f.sketch)?.name ?? f.sketch,
        angle: f.angle,
        axis: f.axis.kind === 'line' ? 'sketch line' : f.axis.kind,
      };
    case 'fillet':
      return {
        ...common,
        radius: f.radius,
        edges: f.edges.kind === 'all' ? 'all' : f.edges.names,
      };
    case 'shell':
      return { ...common, thickness: f.thickness, faces: f.faces };
    case 'offset':
      return { ...common, distance: f.distance, faces: f.faces };
    case 'align':
      return { ...common, to: f.to, reference: f.reference, faces: f.faces };
    case 'mirrorPart':
      return { ...common, plane: PLANE_NAMES[f.plane] };
    case 'deleteBody':
      return { ...common, body: findFeature(doc, f.body.split('#')[0]!)?.name ?? f.body };
    case 'thread':
      return { ...common, pitch: f.pitch, faces: f.faces };
    case 'bulge':
      return { ...common, height: f.height, faces: f.faces };
    case 'import':
      // The file's own text stays out: it can be large, and it is not needed to edit the part.
      return { ...common, file: f.file, up: f.up };
    case 'draft':
      return {
        ...common,
        angle: f.angle,
        plane: PLANE_NAMES[f.plane],
        offset: f.offset,
        faces: f.faces,
      };
    case 'loft':
      return {
        ...common,
        sketches: f.sketches.map((id) => findFeature(doc, id)?.name ?? id),
        ruled: f.ruled,
      };
    case 'sweep':
      return {
        ...common,
        sketch: findFeature(doc, f.sketch)?.name ?? f.sketch,
        path: findFeature(doc, f.path)?.name ?? f.path,
      };
    case 'sheet':
      return {
        ...common,
        sketch: findFeature(doc, f.sketch)?.name ?? f.sketch,
        thickness: f.thickness,
        radius: f.radius,
        width: f.width,
        kFactor: f.kFactor,
        flip: f.flip,
      };
    case 'mirror':
      return {
        ...common,
        features: f.features.map((id) => findFeature(doc, id)?.name ?? id),
        across: f.across,
      };
    case 'pattern':
      return {
        ...common,
        features: f.features.map((id) => findFeature(doc, id)?.name ?? id),
        kind: f.kind,
        count: f.count,
        ...(f.kind === 'linear'
          ? { spacing: f.spacing, direction: f.direction }
          : { angle: f.angle }),
      };
    case 'hole':
      return {
        ...common,
        ...(f.sketch
          ? { sketch: findFeature(doc, f.sketch)?.name ?? f.sketch }
          : { points: f.at?.points.length ?? 0 }),
        kind: f.kind,
        diameter: f.diameter,
        depth: f.through ? 'through' : f.depth,
        flip: f.flip,
        ...(f.kind === 'counterbore' ? { counterbore: f.counterbore } : {}),
        ...(f.kind === 'countersink' ? { countersink: f.countersink } : {}),
      };
    case 'chamfer':
      return {
        ...common,
        distance: f.distance,
        edges: f.edges.kind === 'all' ? 'all' : f.edges.names,
      };
  }
}
