import { countersinkDepth } from '@sparrowcad/protocol';
import type { Sketch } from './sketch/model.js';
import { checkSketch } from './sketch/check.js';
import {
  ExpressionError,
  checkVariableName,
  evaluateExpression,
  evaluateVariables,
  expressionNames,
  isBindable,
  variableUsers,
} from './variables.js';
import {
  activeFeatures,
  findFeature,
  PATTERNABLE,
  sketchesOf,
  usesFaces,
  type Feature,
  type Id,
  type SparrowDocument,
} from './model.js';

/**
 * Every change to a document is a Command: a plain, serialisable object.
 * The UI, scripts, plugins and agents (through MCP) all go through the same
 * commands, and every command can produce its own inverse, which powers undo.
 */
export type Command =
  | { type: 'feature.add'; feature: Feature; index?: number }
  | { type: 'feature.remove'; id: Id }
  | { type: 'feature.update'; id: Id; params: Record<string, unknown> }
  /** Replaces a sketch's geometry and constraints (already solved). */
  | { type: 'sketch.set'; id: Id; sketch: Sketch }
  | { type: 'feature.rename'; id: Id; name: string }
  | { type: 'feature.suppress'; id: Id; suppressed: boolean }
  /**
   * Moves a feature to a gap in the tree: 0 is above the first feature and
   * features.length is below the last, counted before the move.
   */
  | { type: 'feature.move'; id: Id; to: number; rollback?: number | null }
  | { type: 'part.rollback'; position: number | null }
  /**
   * Adds or changes a variable; expr null removes it. Run settle() on the
   * result and execute its commands in the same step.
   */
  | { type: 'variable.set'; name: string; expr: string | null; index?: number }
  /** Binds a feature setting or sketch dimension to an expression; null unbinds. */
  | { type: 'feature.bind'; id: Id; key: string; expr: string | null }
  | { type: 'document.rename'; name: string };

export type CommandType = Command['type'];

/** A command that cannot run, with a message fit to show a person. */
export class CommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommandError';
  }
}

export interface Applied {
  doc: SparrowDocument;
  inverse: Command;
}

/** Applies one command to a copy of the document and returns the copy plus the inverse. */
export function applyCommand(doc: SparrowDocument, cmd: Command): Applied {
  const next = structuredClone(doc);
  const part = next.part;
  switch (cmd.type) {
    case 'feature.add': {
      if (part.features.some((f) => f.id === cmd.feature.id))
        throw new CommandError(`A feature with id ${cmd.feature.id} already exists.`);
      checkFeature(next, cmd.feature);
      const end = activeFeatures(part).length;
      const index = cmd.index ?? end;
      if (index < 0 || index > part.features.length)
        throw new CommandError('That position is outside the feature tree.');
      part.features.splice(index, 0, structuredClone(cmd.feature));
      // Adding in front of the rollback bar moves the bar down by one.
      if (part.rollback !== null && index <= part.rollback) part.rollback++;
      return { doc: next, inverse: { type: 'feature.remove', id: cmd.feature.id } };
    }
    case 'feature.remove': {
      const index = part.features.findIndex((f) => f.id === cmd.id);
      if (index < 0) throw new CommandError('That feature no longer exists.');
      const dependents = part.features.filter((f) => sketchesOf(f).includes(cmd.id));
      if (dependents.length)
        throw new CommandError(
          `${dependents.map((d) => d.name).join(', ')} uses this sketch. Delete ${dependents.length > 1 ? 'those' : 'it'} first.`,
        );
      const patterns = part.features.filter(
        (f) => (f.type === 'pattern' || f.type === 'mirror') && f.features.includes(cmd.id),
      );
      if (patterns.length)
        throw new CommandError(
          `${patterns.map((d) => d.name).join(', ')} repeats this feature. Delete ${patterns.length > 1 ? 'those' : 'it'} first.`,
        );
      const [removed] = part.features.splice(index, 1);
      if (part.rollback !== null && index < part.rollback) part.rollback--;
      return { doc: next, inverse: { type: 'feature.add', feature: removed!, index } };
    }
    case 'feature.update': {
      const f = findFeature(next, cmd.id);
      if (!f) throw new CommandError('That feature no longer exists.');
      const old = updateParams(f, cmd.params);
      checkFeature(next, f);
      return { doc: next, inverse: { type: 'feature.update', id: cmd.id, params: old } };
    }
    case 'sketch.set': {
      const f = findFeature(next, cmd.id);
      if (!f || f.type !== 'sketch') throw new CommandError('That sketch no longer exists.');
      const problem = checkSketch(cmd.sketch);
      if (problem) throw new CommandError(problem);
      const old = f.sketch;
      f.sketch = structuredClone(cmd.sketch);
      return { doc: next, inverse: { type: 'sketch.set', id: cmd.id, sketch: old } };
    }
    case 'feature.rename': {
      const f = findFeature(next, cmd.id);
      if (!f) throw new CommandError('That feature no longer exists.');
      const name = cmd.name.trim();
      if (!name) throw new CommandError('Names cannot be empty.');
      const old = f.name;
      f.name = name;
      return { doc: next, inverse: { type: 'feature.rename', id: cmd.id, name: old } };
    }
    case 'feature.suppress': {
      const f = findFeature(next, cmd.id);
      if (!f) throw new CommandError('That feature no longer exists.');
      const old = !!f.suppressed;
      if (cmd.suppressed) f.suppressed = true;
      else delete f.suppressed;
      return { doc: next, inverse: { type: 'feature.suppress', id: cmd.id, suppressed: old } };
    }
    case 'feature.move': {
      const from = part.features.findIndex((f) => f.id === cmd.id);
      if (from < 0) throw new CommandError('That feature no longer exists.');
      const n = part.features.length;
      if (!Number.isInteger(cmd.to) || cmd.to < 0 || cmd.to > n)
        throw new CommandError('That position is outside the feature tree.');
      const [moved] = part.features.splice(from, 1);
      const at = cmd.to > from ? cmd.to - 1 : cmd.to;
      part.features.splice(at, 0, moved!);
      // The rollback bar is a gap too: the feature lands on whichever side it was dropped.
      // Undo passes the bar's old place, since a gap at the bar fits either side.
      const bar = part.rollback;
      if (cmd.rollback !== undefined) {
        const r = cmd.rollback;
        if (r !== null && (!Number.isInteger(r) || r < 0 || r > n))
          throw new CommandError('The rollback bar must sit between features.');
        part.rollback = r === n ? null : r;
      } else if (bar !== null) {
        if (from < bar && cmd.to > bar) part.rollback = bar - 1;
        else if (from >= bar && cmd.to <= bar) part.rollback = bar + 1;
        if (part.rollback === n) part.rollback = null;
      }
      checkOrder(next);
      const back = from > at ? from + 1 : from;
      return {
        doc: next,
        inverse: { type: 'feature.move', id: cmd.id, to: back, rollback: bar },
      };
    }
    case 'part.rollback': {
      const p = cmd.position;
      if (p !== null && (!Number.isInteger(p) || p < 0 || p > part.features.length))
        throw new CommandError('The rollback bar must sit between features.');
      const old = part.rollback;
      part.rollback = p === part.features.length ? null : p;
      return { doc: next, inverse: { type: 'part.rollback', position: old } };
    }
    case 'variable.set': {
      const vars = (part.variables ??= []);
      const at = vars.findIndex((v) => v.name === cmd.name);
      const old = at >= 0 ? vars[at]! : null;
      const inverse: Command = {
        type: 'variable.set',
        name: cmd.name,
        expr: old?.expr ?? null,
        ...(old ? { index: at } : {}),
      };
      if (cmd.expr === null) {
        if (!old) throw new CommandError(`There is no variable called ${cmd.name}.`);
        const users = variableUsers(part, cmd.name);
        const others = vars.filter((v) => v.name !== cmd.name && safeUses(v.expr, cmd.name));
        if (users.length || others.length)
          throw new CommandError(
            `${[...new Set([...users.map((u) => u.feature.name), ...others.map((v) => v.name)])].join(', ')} uses ${cmd.name}. Change ${users.length + others.length > 1 ? 'those' : 'it'} first.`,
          );
        vars.splice(at, 1);
      } else {
        const bad = checkVariableName(cmd.name);
        if (bad) throw new CommandError(bad);
        const expr = cmd.expr.trim();
        if (old) vars[at] = { name: cmd.name, expr };
        else vars.splice(cmd.index ?? vars.length, 0, { name: cmd.name, expr });
        const r = evaluateVariables(vars);
        if (r.error !== null) throw new CommandError(r.error);
      }
      if (!vars.length) delete part.variables;
      return { doc: next, inverse };
    }
    case 'feature.bind': {
      const f = findFeature(next, cmd.id);
      if (!f) throw new CommandError('That feature no longer exists.');
      if (!isBindable(f, cmd.key))
        throw new CommandError(`${f.name} can't take an expression there.`);
      const old = f.bindings?.[cmd.key] ?? null;
      if (cmd.expr === null) {
        if (f.bindings) delete f.bindings[cmd.key];
      } else {
        try {
          evaluateExpression(part, cmd.expr);
        } catch (e) {
          if (e instanceof ExpressionError) throw new CommandError(e.message);
          throw e;
        }
        (f.bindings ??= {})[cmd.key] = cmd.expr.trim();
      }
      if (f.bindings && !Object.keys(f.bindings).length) delete f.bindings;
      return { doc: next, inverse: { type: 'feature.bind', id: cmd.id, key: cmd.key, expr: old } };
    }
    case 'document.rename': {
      const name = cmd.name.trim();
      if (!name) throw new CommandError('Names cannot be empty.');
      const old = next.name;
      next.name = name;
      return { doc: next, inverse: { type: 'document.rename', name: old } };
    }
  }
}

const EDITABLE: Record<Feature['type'], string[]> = {
  sketch: ['plane', 'offset'],
  extrude: ['depth', 'direction'],
  cut: ['depth', 'direction'],
  revolve: ['axis', 'angle'],
  loft: ['sketches', 'ruled'],
  sweep: ['sketch', 'path'],
  fillet: ['radius', 'edges'],
  chamfer: ['distance', 'edges'],
  shell: ['thickness', 'faces'],
  draft: ['angle', 'plane', 'offset', 'faces'],
  thread: ['pitch', 'faces'],
  mirror: ['features', 'across'],
  pattern: ['features', 'kind', 'count', 'spacing', 'direction', 'angle'],
  hole: ['kind', 'diameter', 'depth', 'through', 'flip', 'counterbore', 'countersink'],
};

function safeUses(expr: string, name: string): boolean {
  try {
    return expressionNames(expr).includes(name);
  } catch {
    return false;
  }
}

/** Writes params into a feature; returns the previous values for the inverse. */
function updateParams(f: Feature, params: Record<string, unknown>): Record<string, unknown> {
  const allowed = EDITABLE[f.type];
  const old: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    if (!allowed.includes(key)) throw new CommandError(`${f.name} has no setting called ${key}.`);
    old[key] = (f as unknown as Record<string, unknown>)[key];
    (f as unknown as Record<string, unknown>)[key] = structuredClone(value);
  }
  return old;
}

/** The features f builds on: its sketch, what it repeats, and the features its picked edges or faces came from. */
export function featureInputs(doc: SparrowDocument, f: Feature): Id[] {
  const ids = new Set(doc.part.features.map((x) => x.id));
  const out = new Set<Id>();
  sketchesOf(f).forEach((id) => out.add(id));
  if (f.type === 'pattern' || f.type === 'mirror') f.features.forEach((id) => out.add(id));
  const names =
    f.type === 'fillet' || f.type === 'chamfer'
      ? f.edges.kind === 'names'
        ? f.edges.names
        : []
      : usesFaces(f)
        ? f.faces
        : [];
  // Generated names start with the ids that made them, such as "seed.copy.2/side:3";
  // an edge joins two face names with "|".
  for (const name of names)
    for (const face of name.split('|'))
      for (const token of face.split('/')[0]!.split('.')) if (ids.has(token)) out.add(token);
  out.delete(f.id);
  return [...out];
}

/** Every feature must come after the features it builds on. */
function checkOrder(doc: SparrowDocument) {
  const at = new Map(doc.part.features.map((f, i) => [f.id, i]));
  for (const [i, f] of doc.part.features.entries())
    for (const id of featureInputs(doc, f)) {
      const j = at.get(id);
      if (j !== undefined && j > i)
        throw new CommandError(
          `${f.name} builds on ${doc.part.features[j]!.name}, so it has to stay below it.`,
        );
    }
}

/** The features a pattern or mirror copies: there, before it, and of a kind it can copy. */
function checkSeeds(doc: SparrowDocument, f: { id: Id; features: Id[] }) {
  if (!Array.isArray(f.features) || !f.features.length)
    throw new CommandError('Pick at least one feature to repeat.');
  const at = doc.part.features.findIndex((x) => x.id === f.id);
  for (const id of f.features) {
    const i = doc.part.features.findIndex((x) => x.id === id);
    const seed = doc.part.features[i];
    if (!seed) throw new CommandError('A feature to repeat is missing.');
    if (!PATTERNABLE.includes(seed.type))
      throw new CommandError('Patterns and mirrors copy extrudes, cuts and holes.');
    if (at >= 0 && i > at) throw new CommandError(`${seed.name} comes after this feature.`);
  }
}

const positive = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0;

/** Rejects values no rebuild could use, with a message a beginner can act on. */
function checkFeature(doc: SparrowDocument, f: Feature): void {
  switch (f.type) {
    case 'sketch':
      if (!['XY', 'XZ', 'YZ'].includes(f.plane))
        throw new CommandError('Pick Top, Front or Right.');
      if (f.offset !== undefined && !(typeof f.offset === 'number' && Number.isFinite(f.offset)))
        throw new CommandError('Offset is a distance in mm.');
      {
        const problem = checkSketch(f.sketch);
        if (problem) throw new CommandError(problem);
      }
      return;
    case 'extrude':
    case 'cut': {
      if (!positive(f.depth)) throw new CommandError('Depth must be more than 0 mm.');
      if (!['one', 'symmetric', 'reverse'].includes(f.direction))
        throw new CommandError('Direction must be one way, both ways, or reversed.');
      const sketch = findFeature(doc, f.sketch);
      if (!sketch || sketch.type !== 'sketch')
        throw new CommandError(
          `${f.type === 'cut' ? 'Cut' : 'Extrude'} needs a sketch to work from.`,
        );
      return;
    }
    case 'revolve': {
      if (!(typeof f.angle === 'number' && f.angle > 0 && f.angle <= 360))
        throw new CommandError('Angle must be more than 0° and at most 360°.');
      const sketch = findFeature(doc, f.sketch);
      if (!sketch || sketch.type !== 'sketch')
        throw new CommandError('Revolve needs a sketch to work from.');
      const axis = f.axis as { kind?: unknown; line?: unknown } | undefined;
      if (axis?.kind === 'line') {
        const line = sketch.sketch.geometry.find((g) => g.id === axis.line);
        if (!line || line.kind !== 'line')
          throw new CommandError(`Pick a line in ${sketch.name} as the axis.`);
      } else if (axis?.kind !== 'horizontal' && axis?.kind !== 'vertical')
        throw new CommandError('Pick the horizontal axis, the vertical axis or a line.');
      return;
    }
    case 'loft': {
      if (typeof f.ruled !== 'boolean') throw new CommandError('Ruled is on or off.');
      if (!Array.isArray(f.sketches) || f.sketches.length < 2)
        throw new CommandError('Pick at least two sketches to loft through.');
      if (new Set(f.sketches).size !== f.sketches.length)
        throw new CommandError('Each sketch can be used once.');
      for (const id of f.sketches) {
        const s = findFeature(doc, id);
        if (!s || s.type !== 'sketch')
          throw new CommandError('A sketch to loft through is missing.');
      }
      return;
    }
    case 'sweep': {
      const outline = findFeature(doc, f.sketch);
      const path = findFeature(doc, f.path);
      if (!outline || outline.type !== 'sketch')
        throw new CommandError('Pick a sketch with the outline to sweep.');
      if (!path || path.type !== 'sketch') throw new CommandError('Pick a sketch with the path.');
      if (f.sketch === f.path)
        throw new CommandError('The outline and path need their own sketches.');
      return;
    }
    case 'hole': {
      if (!['simple', 'counterbore', 'countersink'].includes(f.kind))
        throw new CommandError('Pick a simple, counterbored or countersunk hole.');
      if (!positive(f.diameter)) throw new CommandError('Diameter must be more than 0 mm.');
      if (!f.through && !positive(f.depth)) throw new CommandError('Depth must be more than 0 mm.');
      if (typeof f.through !== 'boolean' || typeof f.flip !== 'boolean')
        throw new CommandError('Through and flip are on or off.');
      const deep = (d: number) => !f.through && d >= f.depth;
      if (f.kind === 'counterbore') {
        const cb = f.counterbore;
        if (!cb || !positive(cb.diameter) || !positive(cb.depth))
          throw new CommandError('Counterbore size must be more than 0 mm.');
        if (cb.diameter <= f.diameter)
          throw new CommandError('The counterbore must be wider than the hole.');
        if (deep(cb.depth))
          throw new CommandError('The counterbore must be shallower than the hole.');
      }
      if (f.kind === 'countersink') {
        const cs = f.countersink;
        if (!cs || !positive(cs.diameter) || !positive(cs.angle) || cs.angle >= 180)
          throw new CommandError('Countersink angle must be between 0° and 180°.');
        if (cs.diameter <= f.diameter)
          throw new CommandError('The countersink must be wider than the hole.');
        if (deep(countersinkDepth(f.diameter, cs.diameter, cs.angle)))
          throw new CommandError('The countersink must be shallower than the hole.');
      }
      const sketch = findFeature(doc, f.sketch);
      if (!sketch || sketch.type !== 'sketch')
        throw new CommandError('Hole needs a sketch with points to work from.');
      return;
    }
    case 'mirror':
      if (f.across !== 'vertical' && f.across !== 'horizontal')
        throw new CommandError('Mirror across the vertical or horizontal axis.');
      return checkSeeds(doc, f);
    case 'pattern': {
      if (f.kind !== 'linear' && f.kind !== 'circular')
        throw new CommandError('Pick a linear or circular pattern.');
      if (!(Number.isInteger(f.count) && f.count >= 2 && f.count <= 100))
        throw new CommandError('Count must be a whole number from 2 to 100.');
      if (!positive(f.spacing)) throw new CommandError('Spacing must be more than 0 mm.');
      if (!(typeof f.direction === 'number' && Number.isFinite(f.direction)))
        throw new CommandError('Direction is an angle in degrees.');
      if (!(typeof f.angle === 'number' && f.angle > 0 && f.angle <= 360))
        throw new CommandError('Angle must be more than 0° and at most 360°.');
      return checkSeeds(doc, f);
    }
    case 'shell':
      if (!positive(f.thickness)) throw new CommandError('Thickness must be more than 0 mm.');
      if (!Array.isArray(f.faces) || !f.faces.every((n) => typeof n === 'string' && n))
        throw new CommandError('Faces are picked by name.');
      return;
    case 'thread':
      if (!positive(f.pitch)) throw new CommandError('Pitch must be more than 0 mm.');
      if (!Array.isArray(f.faces) || !f.faces.every((n) => typeof n === 'string' && n))
        throw new CommandError('Faces are picked by name.');
      return;
    case 'draft':
      if (!(typeof f.angle === 'number' && f.angle !== 0 && Math.abs(f.angle) < 90))
        throw new CommandError('Angle must be between -90° and 90°, and not 0°.');
      if (!['XY', 'XZ', 'YZ'].includes(f.plane))
        throw new CommandError('Pick the top, front or right plane.');
      if (!(typeof f.offset === 'number' && Number.isFinite(f.offset)))
        throw new CommandError('Offset must be a number.');
      if (!Array.isArray(f.faces) || !f.faces.every((n) => typeof n === 'string' && n))
        throw new CommandError('Faces are picked by name.');
      return;
    case 'fillet':
    case 'chamfer':
      if (f.type === 'fillet' && !positive(f.radius))
        throw new CommandError('Radius must be more than 0 mm.');
      if (f.type === 'chamfer' && !positive(f.distance))
        throw new CommandError('Distance must be more than 0 mm.');
      if (f.edges.kind === 'names' && !f.edges.names.length)
        throw new CommandError('Pick at least one edge.');
      if (f.edges.kind !== 'all' && f.edges.kind !== 'names')
        throw new CommandError('Pick edges or use all edges.');
      return;
  }
}
