import {
  addArc,
  addCircle,
  addConstraint,
  addLine,
  addPoint,
  addRectangle,
  addSlot,
  applyCommand,
  chamfer,
  cut,
  extrude,
  fillet,
  hole,
  rectangleSketch,
  revolve,
  sketch,
  type Command,
  type Feature,
  type SketchFeature,
  type SparrowDocument,
} from '@sparrowcad/core';
import type { PlaneId } from '@sparrowcad/protocol';

/**
 * Plugins: small scripts that add actions to the palette. A plugin calls
 * register() with its name and actions; an action's run() builds features
 * with the helpers here. It never touches the document: it returns commands,
 * which the app runs through the command bus like any edit, as one undo step.
 * In the app this runs in a locked-down worker (see plugin.worker.ts).
 */
export interface PluginInput {
  key: string;
  label: string;
  type: 'number' | 'text' | 'choice';
  default: number | string;
  min?: number;
  max?: number;
  /** For type choice. */
  options?: string[];
}

export interface PluginAction {
  id: string;
  title: string;
  inputs: PluginInput[];
}

export interface PluginInfo {
  name: string;
  version: string;
  description: string;
  actions: PluginAction[];
}

export class PluginError extends Error {}

/** Globals the worker removes before plugin code runs. */
export const BLOCKED = [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'WebTransport',
  'EventSource',
  'importScripts',
  'indexedDB',
  'caches',
  'BroadcastChannel',
  'Worker',
  'SharedWorker',
  'navigator',
  'postMessage',
  'close',
];

/**
 * Names hidden from plugin code as parameters. Strict mode forbids `eval`
 * as a name; with `Function` and the globals hidden it has no reach anyway.
 */
export const SHADOWED = [...BLOCKED, 'self', 'globalThis', 'Function'];

type RunFn = (b: Builder, input: Record<string, number | string>) => void;

/** What an action's run() gets: helpers that build on a working copy of the document. */
export class Builder {
  readonly commands: Command[] = [];
  constructor(public doc: SparrowDocument) {}
  /** Adds a feature, checked as the app would. */
  add<F extends Feature>(feature: F): F {
    return (this.run({ type: 'feature.add', feature }), feature);
  }
  update(id: string, params: Record<string, unknown>) {
    this.run({ type: 'feature.update', id, params });
  }
  setVariable(name: string, expr: string) {
    this.run({ type: 'variable.set', name, expr });
  }
  sketch = (plane: PlaneId = 'XY') => sketch(this.doc, plane);
  rectangleSketch = (plane: PlaneId, w: number, h: number) =>
    rectangleSketch(this.doc, plane, w, h);
  extrude = (s: SketchFeature, depth?: number) => extrude(this.doc, s, depth);
  cut = (s: SketchFeature, depth?: number) => cut(this.doc, s, depth);
  revolve = (s: SketchFeature, angle?: number) => revolve(this.doc, s, angle);
  fillet = (radius?: number) => fillet(this.doc, radius);
  chamfer = (distance?: number) => chamfer(this.doc, distance);
  hole = (s: SketchFeature) => hole(this.doc, s);
  /** Pure sketch helpers: each returns { sketch, ids }. */
  readonly draw = { addPoint, addLine, addCircle, addArc, addRectangle, addSlot, addConstraint };
  private run(cmd: Command) {
    try {
      this.doc = applyCommand(this.doc, cmd).doc;
    } catch (e) {
      throw new PluginError(e instanceof Error ? e.message : String(e));
    }
    this.commands.push(cmd);
  }
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function checkInfo(raw: unknown): { info: PluginInfo; runs: Map<string, RunFn> } {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') throw new PluginError('The plugin did not register itself.');
  const name = str(r.name, 60);
  if (!name) throw new PluginError('The plugin needs a name.');
  const runs = new Map<string, RunFn>();
  const actions: PluginAction[] = [];
  for (const a of Array.isArray(r.actions) ? (r.actions as Record<string, unknown>[]) : []) {
    const id = str(a?.id, 40);
    const title = str(a?.title, 60);
    if (!id || !title || typeof a.run !== 'function' || runs.has(id))
      throw new PluginError('Each action needs an id, a title and a run function.');
    const inputs: PluginInput[] = (Array.isArray(a.inputs) ? a.inputs : []).map(
      (i: Record<string, unknown>) => {
        const type = i.type === 'text' || i.type === 'choice' ? i.type : 'number';
        const key = str(i.key, 40);
        if (!key) throw new PluginError(`An input of ${title} has no key.`);
        const options =
          type === 'choice' && Array.isArray(i.options) ? i.options.map(String) : undefined;
        const fallback = type === 'number' ? 0 : (options?.[0] ?? '');
        return {
          key,
          label: str(i.label, 40) || key,
          type,
          default:
            type === 'number'
              ? Number.isFinite(i.default)
                ? (i.default as number)
                : fallback
              : typeof i.default === 'string'
                ? i.default
                : fallback,
          ...(typeof i.min === 'number' ? { min: i.min } : {}),
          ...(typeof i.max === 'number' ? { max: i.max } : {}),
          ...(options ? { options } : {}),
        };
      },
    );
    runs.set(id, a.run as RunFn);
    actions.push({ id, title, inputs });
  }
  if (!actions.length) throw new PluginError('The plugin has no actions.');
  return {
    info: {
      name,
      version: str(r.version, 20) || '1',
      description: str(r.description, 200),
      actions,
    },
    runs,
  };
}

/** Evaluates a plugin's source. Pass `shadow` to hide globals from it by name. */
export function evaluatePlugin(source: string, shadow: string[] = []) {
  let registered: unknown;
  const register = (p: unknown) => {
    if (registered !== undefined) throw new PluginError('A plugin registers once.');
    registered = p;
  };
  try {
    new Function('register', ...shadow, `'use strict';\n${source}`)(register);
  } catch (e) {
    if (e instanceof PluginError) throw e;
    throw new PluginError(
      `The plugin failed to load: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  return checkInfo(registered);
}

/** Runs one action against a document and returns its commands. */
export function runAction(
  runs: Map<string, RunFn>,
  info: PluginInfo,
  action: string,
  input: Record<string, number | string>,
  doc: SparrowDocument,
): Command[] {
  const run = runs.get(action);
  const a = info.actions.find((x) => x.id === action);
  if (!run || !a) throw new PluginError(`The plugin has no action ${action}.`);
  // Only declared inputs, with numbers kept in range.
  const clean: Record<string, number | string> = {};
  for (const i of a.inputs) {
    let v = input[i.key] ?? i.default;
    if (i.type === 'number') {
      v = Number(v);
      if (!Number.isFinite(v)) throw new PluginError(`${i.label} must be a number.`);
      if (i.min !== undefined && v < i.min)
        throw new PluginError(`${i.label} must be at least ${i.min}.`);
      if (i.max !== undefined && v > i.max)
        throw new PluginError(`${i.label} must be at most ${i.max}.`);
    } else v = String(v);
    clean[i.key] = v;
  }
  const b = new Builder(structuredClone(doc));
  try {
    run(b, clean);
  } catch (e) {
    if (e instanceof PluginError) throw e;
    throw new PluginError(`${info.name} failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!b.commands.length) throw new PluginError(`${a.title} made no changes.`);
  return b.commands;
}
