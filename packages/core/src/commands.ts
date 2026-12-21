import { countersinkDepth } from '@sparrowcad/protocol';
import type { Sketch } from './sketch/model.js';
import { checkSketch } from './sketch/check.js';
import {
  ExpressionError,
  checkVariableName,
  evaluateExpression,
  evaluateVariables,
  expressionNames,
  withVariant,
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
  type DrawingSettings,
  type FeatureComment,
  type Id,
  type Part,
  type SparrowDocument,
} from './model.js';
import type { Component, Instance, Mate, Placement } from './assembly.js';
import { cleanProperties, type PartProperties } from './properties.js';
import type { Branches } from './branches.js';
import { findSize } from './sizes.js';
import { SHEETS } from './drawing.js';

/**
 * Every change to a document is a Command: a plain, serialisable object.
 * The UI, scripts, plugins and agents (through MCP) all go through the same
 * commands, and every command can produce its own inverse, which powers undo.
 */
export type Command =
  | {
      type: 'feature.add';
      feature: Feature;
      index?: number;
      /** Its comments, with their places in the list: undoing a delete brings them back. */
      comments?: { comment: FeatureComment; index: number }[];
      /**
       * Where the rollback bar goes afterwards. Undoing a delete passes the
       * bar's old place, since a feature right at the bar fits either side.
       */
      rollback?: number | null;
    }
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
   * Adds, renames or (name null) removes a tree folder. With `features`, they
   * become exactly its members. Removing a folder keeps its features.
   */
  | {
      type: 'folder.set';
      id: Id;
      name: string | null;
      features?: Id[];
      index?: number;
      /** Features to put back in the folders they came from, by id. Undo passes this. */
      restore?: Record<Id, Id>;
    }
  /** Adds or replaces a comment by id; null deletes it. */
  | { type: 'comment.set'; id: Id; comment: FeatureComment | null; index?: number }
  /** Puts a feature in a folder, or with null takes it out. */
  | { type: 'feature.folder'; id: Id; folder: Id | null }
  /**
   * Adds or changes a variable; expr null removes it. Run settle() on the
   * result and execute its commands in the same step.
   */
  | { type: 'variable.set'; name: string; expr: string | null; index?: number }
  /**
   * Adds or replaces a variant; values null removes it. Pass `active` to
   * mark it as the one in use.
   */
  | {
      type: 'variant.set';
      name: string;
      values: Record<string, string> | null;
      index?: number;
      active?: boolean;
      /**
       * The variant in use afterwards, whatever `active` says. Undo passes the
       * one that was in use before, which may be another variant or none.
       */
      inUse?: string | null;
    }
  /**
   * Marks the variant in use. Only the mark: use switchVariant() to set the
   * variables too, then settle().
   */
  | { type: 'variant.use'; name: string | null }
  /** Binds a feature setting or sketch dimension to an expression; null unbinds. */
  | { type: 'feature.bind'; id: Id; key: string; expr: string | null }
  | { type: 'document.rename'; name: string }
  /** Saves how the drawing is set up; null forgets it. */
  | { type: 'drawing.set'; drawing: DrawingSettings | null }
  /**
   * Sets a part's number, description and material: the document's own part,
   * or an assembly component's copy. Null clears them.
   */
  | { type: 'properties.set'; component?: Id; properties: PartProperties | null }
  /**
   * Places a part in an assembly. Pass `component` to bring in a new part;
   * leave it out to place another copy of one already there.
   */
  | { type: 'assembly.insert'; instance: Instance; component?: Component; index?: number }
  /** Takes a part out; its component goes too once nothing else uses it. */
  | { type: 'instance.remove'; id: Id }
  | {
      type: 'instance.update';
      id: Id;
      params: Partial<Pick<Instance, 'name' | 'placement' | 'fixed'>>;
    }
  /** Replaces a component's copy of its part, for example after the part file changed. */
  | { type: 'component.update'; id: Id; part: Component['part'] }
  | { type: 'mate.add'; mate: Mate; index?: number }
  | { type: 'mate.remove'; id: Id }
  | {
      type: 'mate.update';
      id: Id;
      params: Partial<Pick<Mate, 'name' | 'type' | 'a' | 'b' | 'offset' | 'flip' | 'angle'>>;
    }
  | { type: 'assembly.explode'; amount: number }
  /**
   * Sets the part and the branch list together: switching, making, merging
   * and deleting branches. Build it with createBranch, switchBranch,
   * mergeBranch or deleteBranch. null branches ends branching.
   */
  | { type: 'branches.set'; part: Part; branches: Branches | null };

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
      // Above the bar can still be above its own sketch, when that is rolled back.
      checkOrder(next);
      if (cmd.rollback !== undefined) {
        const r = cmd.rollback;
        if (r !== null && (!Number.isInteger(r) || r < 0 || r > part.features.length))
          throw new CommandError('The rollback bar must sit between features.');
        part.rollback = r === part.features.length ? null : r;
      }
      // Adding in front of the rollback bar moves the bar down by one.
      else if (part.rollback !== null && index <= part.rollback) part.rollback++;
      if (cmd.comments?.length) {
        const list = (part.comments ??= []);
        for (const { comment, index: at } of [...cmd.comments].sort((a, b) => a.index - b.index)) {
          if (comment.feature !== cmd.feature.id)
            throw new CommandError('Those comments belong to another feature.');
          if (list.some((c) => c.id === comment.id))
            throw new CommandError(`A comment with id ${comment.id} already exists.`);
          list.splice(Math.min(Math.max(at, 0), list.length), 0, structuredClone(comment));
        }
      }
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
      const bar = part.rollback;
      if (part.rollback !== null && index < part.rollback) part.rollback--;
      // A bar left after the last feature is no bar.
      if (part.rollback === part.features.length) part.rollback = null;
      // Its comments go with it, so none point at a feature that is gone.
      const comments = (part.comments ?? [])
        .map((comment, at) => ({ comment, index: at }))
        .filter((c) => c.comment.feature === cmd.id);
      if (comments.length) {
        part.comments = part.comments!.filter((c) => c.feature !== cmd.id);
        if (!part.comments.length) delete part.comments;
      }
      return {
        doc: next,
        inverse: {
          type: 'feature.add',
          feature: removed!,
          index,
          ...(comments.length ? { comments } : {}),
          ...(bar !== null ? { rollback: bar } : {}),
        },
      };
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
    case 'folder.set': {
      const folders = (part.folders ??= []);
      const at = folders.findIndex((f) => f.id === cmd.id);
      const members = part.features.filter((f) => f.folder === cmd.id).map((f) => f.id);
      // Features taken from another folder, so undo can put them back.
      const taken: Record<Id, Id> = {};
      const setMembers = (ids: Id[]) => {
        for (const f of part.features) {
          if (ids.includes(f.id)) {
            if (f.folder && f.folder !== cmd.id) taken[f.id] = f.folder;
            f.folder = cmd.id;
          } else if (f.folder === cmd.id) delete f.folder;
        }
      };
      const putBack = () => {
        for (const [id, folder] of Object.entries(cmd.restore ?? {})) {
          const f = findFeature(next, id);
          if (!f) throw new CommandError('That feature no longer exists.');
          if (!folders.some((x) => x.id === folder))
            throw new CommandError('That folder no longer exists.');
          f.folder = folder;
        }
      };
      const withTaken = () => (Object.keys(taken).length ? { restore: taken } : {});
      if (cmd.name === null) {
        if (at < 0) throw new CommandError('That folder no longer exists.');
        const old = folders[at]!;
        folders.splice(at, 1);
        setMembers([]);
        putBack();
        if (!folders.length) delete part.folders;
        return {
          doc: next,
          inverse: { type: 'folder.set', id: cmd.id, name: old.name, features: members, index: at },
        };
      }
      const name = cmd.name.trim();
      if (!name) throw new CommandError('Names cannot be empty.');
      for (const id of cmd.features ?? [])
        if (!findFeature(next, id)) throw new CommandError('That feature no longer exists.');
      if (at < 0) {
        folders.splice(Math.min(cmd.index ?? folders.length, folders.length), 0, {
          id: cmd.id,
          name,
        });
        setMembers(cmd.features ?? []);
        putBack();
        return {
          doc: next,
          inverse: { type: 'folder.set', id: cmd.id, name: null, ...withTaken() },
        };
      }
      const old = folders[at]!.name;
      folders[at]!.name = name;
      if (cmd.features) setMembers(cmd.features);
      putBack();
      return {
        doc: next,
        inverse: { type: 'folder.set', id: cmd.id, name: old, features: members, ...withTaken() },
      };
    }
    case 'comment.set': {
      const list = (part.comments ??= []);
      const at = list.findIndex((c) => c.id === cmd.id);
      const old = at >= 0 ? list[at]! : null;
      if (cmd.comment) {
        if (cmd.comment.id !== cmd.id) throw new CommandError('Comment ids must match.');
        if (!cmd.comment.text.trim()) throw new CommandError('Write something first.');
        if (!findFeature(next, cmd.comment.feature))
          throw new CommandError('That feature no longer exists.');
        const c = structuredClone(cmd.comment);
        if (at >= 0) list[at] = c;
        else list.splice(Math.min(cmd.index ?? list.length, list.length), 0, c);
      } else if (at >= 0) list.splice(at, 1);
      if (!list.length) delete part.comments;
      return {
        doc: next,
        inverse: { type: 'comment.set', id: cmd.id, comment: old, ...(old ? { index: at } : {}) },
      };
    }
    case 'feature.folder': {
      const f = findFeature(next, cmd.id);
      if (!f) throw new CommandError('That feature no longer exists.');
      if (cmd.folder !== null && !part.folders?.some((x) => x.id === cmd.folder))
        throw new CommandError('That folder no longer exists.');
      const old = f.folder ?? null;
      if (cmd.folder === null) delete f.folder;
      else f.folder = cmd.folder;
      return { doc: next, inverse: { type: 'feature.folder', id: cmd.id, folder: old } };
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
        const variants = (part.variants ?? []).filter((v) => cmd.name in v.values);
        if (variants.length)
          throw new CommandError(
            `Variant ${variants.map((v) => v.name).join(', ')} sets ${cmd.name}. Remove it from ${variants.length > 1 ? 'those' : 'that variant'} first.`,
          );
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
    case 'variant.set': {
      const list = (part.variants ??= []);
      const at = list.findIndex((v) => v.name === cmd.name);
      const old = at >= 0 ? list[at]! : null;
      const wasActive = part.variant === cmd.name;
      const before = part.variant ?? null;
      const inverse: Command = old
        ? { type: 'variant.set', name: cmd.name, values: old.values, index: at, inUse: before }
        : { type: 'variant.set', name: cmd.name, values: null, inUse: before };
      if (cmd.values === null) {
        if (!old) throw new CommandError(`There is no variant called ${cmd.name}.`);
        list.splice(at, 1);
        if (wasActive) delete part.variant;
      } else {
        const name = cmd.name.trim();
        if (!name || name !== cmd.name || name.length > 40)
          throw new CommandError('Give the variant a name of up to 40 characters.');
        checkVariant(part, cmd.values);
        const v = { name, values: { ...cmd.values } };
        if (old) list[at] = v;
        else list.splice(Math.min(cmd.index ?? list.length, list.length), 0, v);
        if (cmd.active) part.variant = name;
      }
      if (cmd.inUse !== undefined) {
        if (cmd.inUse !== null && !list.some((v) => v.name === cmd.inUse))
          throw new CommandError(`There is no variant called ${cmd.inUse}.`);
        if (cmd.inUse === null) delete part.variant;
        else part.variant = cmd.inUse;
      }
      if (!list.length) delete part.variants;
      return { doc: next, inverse };
    }
    case 'variant.use': {
      if (cmd.name !== null && !part.variants?.some((v) => v.name === cmd.name))
        throw new CommandError(`There is no variant called ${cmd.name}.`);
      const old = part.variant ?? null;
      if (cmd.name === null) delete part.variant;
      else part.variant = cmd.name;
      return { doc: next, inverse: { type: 'variant.use', name: old } };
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
    case 'properties.set': {
      let props: PartProperties | null;
      try {
        props = cleanProperties(cmd.properties);
      } catch (e) {
        throw new CommandError((e as Error).message);
      }
      let part = next.part;
      if (cmd.component) {
        const comp = assemblyOf(next).components.find((c) => c.id === cmd.component);
        if (!comp) throw new CommandError('That part is not in this assembly.');
        part = comp.part;
      }
      const old = part.properties ?? null;
      if (props) part.properties = props;
      else delete part.properties;
      return {
        doc: next,
        inverse: {
          type: 'properties.set',
          ...(cmd.component ? { component: cmd.component } : {}),
          properties: old,
        },
      };
    }
    case 'drawing.set': {
      const old = next.drawing ?? null;
      if (cmd.drawing) {
        if (!(cmd.drawing.size in SHEETS)) throw new CommandError('Pick a sheet size.');
        const sec = cmd.drawing.section;
        if (sec && sec.view !== 'front' && sec.view !== 'right')
          throw new CommandError('Sections go through the front or right view.');
        next.drawing = structuredClone(cmd.drawing);
      } else delete next.drawing;
      return { doc: next, inverse: { type: 'drawing.set', drawing: old } };
    }
    case 'assembly.insert': {
      const asm = assemblyOf(next);
      if (asm.instances.some((i) => i.id === cmd.instance.id))
        throw new CommandError(`A part with id ${cmd.instance.id} is already placed.`);
      if (cmd.component) {
        if (asm.components.some((c) => c.id === cmd.component!.id))
          throw new CommandError('That part is already in this assembly.');
        if (cmd.component.id !== cmd.instance.component)
          throw new CommandError('The placed part must use the part brought in with it.');
        asm.components.push(structuredClone(cmd.component));
      } else if (!asm.components.some((c) => c.id === cmd.instance.component)) {
        throw new CommandError('That part is not in this assembly.');
      }
      checkPlacement(cmd.instance.placement);
      if (!cmd.instance.name.trim()) throw new CommandError('Names cannot be empty.');
      const index = cmd.index ?? asm.instances.length;
      if (index < 0 || index > asm.instances.length)
        throw new CommandError('That position is outside the assembly.');
      asm.instances.splice(index, 0, structuredClone(cmd.instance));
      return { doc: next, inverse: { type: 'instance.remove', id: cmd.instance.id } };
    }
    case 'instance.remove': {
      const asm = assemblyOf(next);
      const index = asm.instances.findIndex((i) => i.id === cmd.id);
      if (index < 0) throw new CommandError('That part is no longer in the assembly.');
      const users = asm.mates.filter((m) => m.a.instance === cmd.id || m.b.instance === cmd.id);
      if (users.length)
        throw new CommandError(
          `${users.map((m) => m.name).join(', ')} holds this part. Delete ${users.length > 1 ? 'those' : 'it'} first.`,
        );
      const [removed] = asm.instances.splice(index, 1);
      let component: Component | undefined;
      if (!asm.instances.some((i) => i.component === removed!.component)) {
        const at = asm.components.findIndex((c) => c.id === removed!.component);
        if (at >= 0) [component] = asm.components.splice(at, 1);
      }
      return {
        doc: next,
        inverse: {
          type: 'assembly.insert',
          instance: removed!,
          index,
          ...(component ? { component } : {}),
        },
      };
    }
    case 'instance.update': {
      const inst = assemblyOf(next).instances.find((i) => i.id === cmd.id);
      if (!inst) throw new CommandError('That part is no longer in the assembly.');
      const old: typeof cmd.params = {};
      if (cmd.params.name !== undefined) {
        const name = cmd.params.name.trim();
        if (!name) throw new CommandError('Names cannot be empty.');
        old.name = inst.name;
        inst.name = name;
      }
      if (cmd.params.placement !== undefined) {
        checkPlacement(cmd.params.placement);
        old.placement = inst.placement;
        inst.placement = structuredClone(cmd.params.placement);
      }
      if (cmd.params.fixed !== undefined) {
        old.fixed = !!inst.fixed;
        if (cmd.params.fixed) inst.fixed = true;
        else delete inst.fixed;
      }
      return { doc: next, inverse: { type: 'instance.update', id: cmd.id, params: old } };
    }
    case 'component.update': {
      const comp = assemblyOf(next).components.find((c) => c.id === cmd.id);
      if (!comp) throw new CommandError('That part is not in this assembly.');
      const old = comp.part;
      comp.part = structuredClone(cmd.part);
      return { doc: next, inverse: { type: 'component.update', id: cmd.id, part: old } };
    }
    case 'mate.add': {
      const asm = assemblyOf(next);
      if (asm.mates.some((m) => m.id === cmd.mate.id))
        throw new CommandError(`A mate with id ${cmd.mate.id} already exists.`);
      checkMate(asm.instances, cmd.mate);
      const index = cmd.index ?? asm.mates.length;
      if (index < 0 || index > asm.mates.length)
        throw new CommandError('That position is outside the mate list.');
      asm.mates.splice(index, 0, structuredClone(cmd.mate));
      return { doc: next, inverse: { type: 'mate.remove', id: cmd.mate.id } };
    }
    case 'mate.remove': {
      const asm = assemblyOf(next);
      const index = asm.mates.findIndex((m) => m.id === cmd.id);
      if (index < 0) throw new CommandError('That mate no longer exists.');
      const [removed] = asm.mates.splice(index, 1);
      return { doc: next, inverse: { type: 'mate.add', mate: removed!, index } };
    }
    case 'mate.update': {
      const asm = assemblyOf(next);
      const mate = asm.mates.find((m) => m.id === cmd.id);
      if (!mate) throw new CommandError('That mate no longer exists.');
      const old: Record<string, unknown> = {};
      const target = mate as unknown as Record<string, unknown>;
      for (const [k, v] of Object.entries(cmd.params)) {
        old[k] = target[k];
        if (v === undefined) delete target[k];
        else target[k] = structuredClone(v);
      }
      checkMate(asm.instances, mate);
      return {
        doc: next,
        inverse: { type: 'mate.update', id: cmd.id, params: old as typeof cmd.params },
      };
    }
    case 'branches.set': {
      if (cmd.branches) checkBranches(next, cmd.branches);
      for (const f of cmd.part.features) checkFeature({ ...next, part: cmd.part }, f);
      const old: Command = {
        type: 'branches.set',
        part: doc.part,
        branches: doc.branches ?? null,
      };
      next.part = structuredClone(cmd.part);
      if (cmd.branches) next.branches = structuredClone(cmd.branches);
      else delete next.branches;
      return { doc: next, inverse: old };
    }
    case 'assembly.explode': {
      const asm = assemblyOf(next);
      if (!Number.isFinite(cmd.amount) || cmd.amount < 0 || cmd.amount > 1)
        throw new CommandError('Explode runs from 0 to 1.');
      const old = asm.explode ?? 0;
      if (cmd.amount) asm.explode = cmd.amount;
      else delete asm.explode;
      return { doc: next, inverse: { type: 'assembly.explode', amount: old } };
    }
  }
}

function checkVariant(part: Part, values: Record<string, string>) {
  const vars = part.variables ?? [];
  const names = Object.keys(values);
  if (!names.length) throw new CommandError('A variant needs at least one variable.');
  for (const n of names)
    if (!vars.some((v) => v.name === n))
      throw new CommandError(`There is no variable called ${n}.`);
  const r = evaluateVariables(withVariant(vars, values));
  if (r.error !== null) throw new CommandError(r.error);
}

function checkBranches(doc: SparrowDocument, b: Branches) {
  const ids = new Set(b.list.map((x) => x.id));
  if (ids.size !== b.list.length) throw new CommandError('Two branches share an id.');
  if (!ids.has(b.active)) throw new CommandError('The active branch is missing.');
  const names = new Set(b.list.map((x) => x.name.trim().toLowerCase()));
  if (names.size !== b.list.length) throw new CommandError('Two branches share a name.');
  for (const x of b.list) {
    if (!x.name.trim()) throw new CommandError('A branch needs a name.');
    if (x.id === b.active ? x.part : !x.part)
      throw new CommandError(`Branch ${x.name} is missing its history.`);
  }
  if (doc.assembly) throw new CommandError('Branches are for parts, not assemblies.');
}

function assemblyOf(doc: SparrowDocument) {
  if (!doc.assembly) throw new CommandError('This document is a part, not an assembly.');
  return doc.assembly;
}

function checkPlacement(p: Placement) {
  if (
    p.position.length !== 3 ||
    p.rotation.length !== 4 ||
    ![...p.position, ...p.rotation].every(Number.isFinite) ||
    Math.abs(Math.hypot(...p.rotation) - 1) > 1e-6
  )
    throw new CommandError('That placement is not a position and a rotation.');
}

const MATE_TYPES = ['fasten', 'planar', 'concentric', 'parallel', 'perpendicular', 'angle'];

function checkMate(instances: Instance[], m: Mate) {
  if (!MATE_TYPES.includes(m.type)) throw new CommandError(`There is no ${m.type} mate.`);
  if (!m.name.trim()) throw new CommandError('Names cannot be empty.');
  for (const r of [m.a, m.b]) {
    if (!instances.some((i) => i.id === r.instance))
      throw new CommandError('That part is no longer in the assembly.');
    if (!r.face) throw new CommandError('Pick a face on each part.');
  }
  if (m.a.instance === m.b.instance)
    throw new CommandError('A mate joins two different parts. Pick a face on another part.');
  if (m.offset !== undefined && !Number.isFinite(m.offset))
    throw new CommandError('The offset must be a number.');
  if (m.angle !== undefined && !(Number.isFinite(m.angle) && m.angle >= 0 && m.angle <= 180))
    throw new CommandError('The angle runs from 0 to 180 degrees.');
}

const EDITABLE: Record<Feature['type'], string[]> = {
  sketch: ['plane', 'offset'],
  extrude: ['depth', 'direction', 'merge', 'gap'],
  cut: ['depth', 'direction', 'keep', 'gap'],
  revolve: ['axis', 'angle', 'merge'],
  loft: ['sketches', 'ruled'],
  sweep: ['sketch', 'path'],
  sheet: ['sketch', 'thickness', 'radius', 'width', 'kFactor', 'flip'],
  fillet: ['radius', 'edges'],
  chamfer: ['distance', 'edges'],
  shell: ['thickness', 'faces'],
  draft: ['angle', 'plane', 'offset', 'faces'],
  thread: ['pitch', 'faces', 'leadIn', 'size'],
  bulge: ['height', 'faces'],
  import: ['up'],
  mirror: ['features', 'across'],
  pattern: ['features', 'kind', 'count', 'spacing', 'direction', 'angle', 'axis'],
  deleteBody: ['body'],
  mirrorPart: ['plane'],
  offset: ['distance', 'faces'],
  align: ['to', 'reference', 'faces'],
  hole: [
    'at',
    'kind',
    'diameter',
    'depth',
    'through',
    'flip',
    'counterbore',
    'countersink',
    'size',
    'fit',
  ],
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
    if (seed.type === 'hole' && !seed.sketch)
      throw new CommandError(`${seed.name} is on picked points: patterns copy sketched holes.`);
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
      if (f.type === 'extrude' && f.merge !== undefined && typeof f.merge !== 'boolean')
        throw new CommandError('Merge is on or off.');
      if (f.type === 'cut' && f.keep !== undefined && typeof f.keep !== 'boolean')
        throw new CommandError('Keep is on or off.');
      if (f.gap !== undefined && !(positive(f.gap) && f.gap <= 1))
        throw new CommandError('Gap must be more than 0 mm and at most 1 mm.');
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
      if (f.merge !== undefined && typeof f.merge !== 'boolean')
        throw new CommandError('Merge is on or off.');
      const sketch = findFeature(doc, f.sketch);
      if (!sketch || sketch.type !== 'sketch')
        throw new CommandError('Revolve needs a sketch to work from.');
      const axis = f.axis as { kind?: unknown; line?: unknown } | undefined;
      if (axis?.kind === 'line') {
        const line = sketch.sketch.geometry.find((g) => g.id === axis.line);
        if (!line || line.kind !== 'line')
          throw new CommandError(`Pick a line in ${sketch.name} as the axis.`);
      } else if (axis?.kind === 'datum') {
        const a = (axis as { axis?: unknown }).axis;
        if (a !== 'X' && a !== 'Y' && a !== 'Z') throw new CommandError('Pick the X, Y or Z axis.');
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
    case 'sheet': {
      const side = findFeature(doc, f.sketch);
      if (!side || side.type !== 'sketch') throw new CommandError('Pick the side-view sketch.');
      if (!positive(f.thickness)) throw new CommandError('Thickness must be more than 0 mm.');
      if (!positive(f.width)) throw new CommandError('Width must be more than 0 mm.');
      if (!(Number.isFinite(f.radius) && f.radius >= 0))
        throw new CommandError("Bend radius can't be negative.");
      if (!(Number.isFinite(f.kFactor) && f.kFactor >= 0 && f.kFactor <= 1))
        throw new CommandError('K-factor runs from 0 to 1.');
      if (typeof f.flip !== 'boolean') throw new CommandError('Flip is on or off.');
      return;
    }
    case 'hole': {
      if (!['simple', 'counterbore', 'countersink'].includes(f.kind))
        throw new CommandError('Pick a simple, counterbored or countersunk hole.');
      if (!positive(f.diameter)) throw new CommandError('Diameter must be more than 0 mm.');
      if (!f.through && !positive(f.depth)) throw new CommandError('Depth must be more than 0 mm.');
      if (typeof f.through !== 'boolean' || typeof f.flip !== 'boolean')
        throw new CommandError('Through and flip are on or off.');
      if (f.size !== undefined && !findSize(f.size))
        throw new CommandError(`${f.size} is not a size SparrowCAD knows.`);
      if (f.fit !== undefined && f.fit !== 'clearance' && f.fit !== 'tap')
        throw new CommandError('Fit is clearance or tap.');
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
      if (f.at) {
        if (f.sketch) throw new CommandError('A hole works from a sketch or from picked points.');
        if (!['XY', 'XZ', 'YZ'].includes(f.at.plane))
          throw new CommandError('Pick the top, front or right plane.');
        const okAt = (a: unknown) => a === 'start' || a === 'mid' || a === 'end';
        if (
          !Array.isArray(f.at.points) ||
          !f.at.points.every((p) => p && typeof p.edge === 'string' && p.edge && okAt(p.at))
        )
          throw new CommandError('Points are picked on edges by name.');
        return;
      }
      const sketch = f.sketch ? findFeature(doc, f.sketch) : undefined;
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
      if (f.axis !== undefined && f.axis !== 'X' && f.axis !== 'Y' && f.axis !== 'Z')
        throw new CommandError('Pick the X, Y or Z axis.');
      return checkSeeds(doc, f);
    }
    case 'offset':
      if (!(typeof f.distance === 'number' && Number.isFinite(f.distance) && f.distance !== 0))
        throw new CommandError('Distance must be a number other than 0 mm.');
      if (!Array.isArray(f.faces) || !f.faces.every((n) => typeof n === 'string' && n))
        throw new CommandError('Faces are picked by name.');
      return;
    case 'align': {
      if (!['parallel', 'perpendicular', 'concentric'].includes(f.to))
        throw new CommandError('Line up parallel, perpendicular or concentric.');
      const round = f.to === 'concentric';
      if (
        f.reference !== 'face' &&
        !(round ? ['X', 'Y', 'Z'] : ['XY', 'XZ', 'YZ']).includes(f.reference)
      )
        throw new CommandError(
          round
            ? 'Line a round face up with a face or the X, Y or Z axis.'
            : 'Line a flat face up with a face or a plane.',
        );
      if (!Array.isArray(f.faces) || !f.faces.every((n) => typeof n === 'string' && n))
        throw new CommandError('Faces are picked by name.');
      return;
    }
    case 'mirrorPart':
      if (!['XY', 'XZ', 'YZ'].includes(f.plane))
        throw new CommandError('Pick the top, front or right plane.');
      return;
    case 'deleteBody':
      if (typeof f.body !== 'string' || !f.body) throw new CommandError('Pick a body to delete.');
      return;
    case 'shell':
      if (!positive(f.thickness)) throw new CommandError('Thickness must be more than 0 mm.');
      if (!Array.isArray(f.faces) || !f.faces.every((n) => typeof n === 'string' && n))
        throw new CommandError('Faces are picked by name.');
      return;
    case 'thread':
      if (!positive(f.pitch)) throw new CommandError('Pitch must be more than 0 mm.');
      if (f.leadIn !== undefined && typeof f.leadIn !== 'boolean')
        throw new CommandError('Lead-in is on or off.');
      if (f.size !== undefined && !findSize(f.size))
        throw new CommandError(`${f.size} is not a size SparrowCAD knows.`);
      if (!Array.isArray(f.faces) || !f.faces.every((n) => typeof n === 'string' && n))
        throw new CommandError('Faces are picked by name.');
      return;
    case 'import':
      if (typeof f.file !== 'string' || !f.file) throw new CommandError('Name the file.');
      if (typeof f.step !== 'string' || !/^\s*ISO-10303-21/.test(f.step))
        throw new CommandError('This is not a STEP file. Pick a .step or .stp file.');
      if (!['X', 'Y', 'Z'].includes(f.up)) throw new CommandError('Up is X, Y or Z.');
      return;
    case 'bulge':
      if (!(typeof f.height === 'number' && Number.isFinite(f.height) && f.height !== 0))
        throw new CommandError('Height must be a number other than 0 mm.');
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
