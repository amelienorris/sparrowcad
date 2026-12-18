import { applyCommand, type Command } from './commands.js';
import type { SparrowDocument } from './model.js';

/** Who issued a change. Agent edits are tagged so people can review them. */
export type Source = 'user' | 'agent' | 'script';

/** One undoable step: one or more commands applied together. */
export interface Transaction {
  label: string;
  source: Source;
  at: string;
  commands: Command[];
  inverse: Command[];
}

/** A line of the command log (history.jsonl in a .spcad file). */
export interface HistoryEntry {
  kind: 'do' | 'undo' | 'redo';
  label: string;
  source: Source;
  at: string;
  commands: Command[];
}

export interface ExecuteOptions {
  label?: string;
  source?: Source;
}

type Listener = (doc: SparrowDocument) => void;
/** Told the commands each local step applied: an edit, or an undo's or redo's commands. */
type CommandListener = (commands: Command[], label: string) => void;

/** A whole bus state, to step into something else and come back. */
export interface BusSnapshot {
  readonly doc: SparrowDocument;
  readonly undo: readonly Transaction[];
  readonly redo: readonly Transaction[];
  readonly history: readonly HistoryEntry[];
}

/**
 * The command bus. All edits go through execute(), so undo, redo, the
 * command log and change notifications work the same for people and agents.
 * A batch of commands is all-or-nothing: if any command fails, nothing changes.
 */
export class CommandBus {
  private undoStack: Transaction[] = [];
  private redoStack: Transaction[] = [];
  private listeners = new Set<Listener>();
  private commandListeners = new Set<CommandListener>();
  readonly history: HistoryEntry[] = [];

  constructor(private current: SparrowDocument) {}

  get doc(): SparrowDocument {
    return this.current;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoLabel(): string | undefined {
    return this.undoStack.at(-1)?.label;
  }

  get redoLabel(): string | undefined {
    return this.redoStack.at(-1)?.label;
  }

  /** Applies commands as one undoable step. Throws CommandError and changes nothing on failure. */
  execute(commands: Command | Command[], opts: ExecuteOptions = {}): SparrowDocument {
    const list = Array.isArray(commands) ? commands : [commands];
    if (list.length === 0) return this.current;
    const { doc, inverse } = this.applyAll(this.current, list);
    const tx: Transaction = {
      label: opts.label ?? describe(list),
      source: opts.source ?? 'user',
      at: new Date().toISOString(),
      commands: list,
      inverse,
    };
    this.undoStack.push(tx);
    this.redoStack = [];
    this.log('do', tx);
    this.emit(list, tx.label);
    return this.commit(doc);
  }

  /**
   * Applies commands to a copy without committing. Agents use this to
   * preview a batch before a person approves it.
   */
  preview(commands: Command[]): SparrowDocument {
    return this.applyAll(this.current, commands).doc;
  }

  undo(): boolean {
    const tx = this.undoStack.pop();
    if (!tx) return false;
    const { doc } = this.applyAll(this.current, tx.inverse);
    this.redoStack.push(tx);
    this.log('undo', tx);
    this.emit(tx.inverse, `Undo ${tx.label}`);
    this.commit(doc);
    return true;
  }

  redo(): boolean {
    const tx = this.redoStack.pop();
    if (!tx) return false;
    const { doc } = this.applyAll(this.current, tx.commands);
    this.undoStack.push(tx);
    this.log('redo', tx);
    this.emit(tx.commands, tx.label);
    this.commit(doc);
    return true;
  }

  /**
   * Shows a document that changed somewhere else, such as a co-editor's edit,
   * keeping undo: undo then runs this person's own inverse commands on top.
   * Tells no command listener, since nothing was done here.
   */
  replace(doc: SparrowDocument): void {
    this.commit(doc);
  }

  /** Replaces the document, for example after opening a file. Clears undo. */
  reset(doc: SparrowDocument): void {
    this.undoStack = [];
    this.redoStack = [];
    this.history.length = 0;
    this.commit(doc);
  }

  /** The document with its undo, redo and log, for restore(). */
  snapshot(): BusSnapshot {
    return {
      doc: this.current,
      undo: [...this.undoStack],
      redo: [...this.redoStack],
      history: [...this.history],
    };
  }

  /** Puts back a snapshot, undo and all. */
  restore(s: BusSnapshot): void {
    this.undoStack = [...s.undo];
    this.redoStack = [...s.redo];
    this.history.length = 0;
    this.history.push(...s.history);
    this.commit(s.doc);
  }

  /** Hears every local step's commands, for sending them to co-editors. */
  onCommands(fn: CommandListener): () => void {
    this.commandListeners.add(fn);
    return () => this.commandListeners.delete(fn);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private applyAll(start: SparrowDocument, commands: Command[]) {
    let doc = start;
    const inverse: Command[] = [];
    for (const cmd of commands) {
      const r = applyCommand(doc, cmd);
      doc = r.doc;
      inverse.unshift(r.inverse);
    }
    return { doc, inverse };
  }

  private emit(commands: Command[], label: string) {
    for (const fn of this.commandListeners) fn(commands, label);
  }

  private commit(doc: SparrowDocument): SparrowDocument {
    this.current = doc;
    for (const fn of this.listeners) fn(doc);
    return doc;
  }

  private log(kind: HistoryEntry['kind'], tx: Transaction) {
    this.history.push({
      kind,
      label: tx.label,
      source: tx.source,
      at: new Date().toISOString(),
      commands: tx.commands,
    });
  }
}

function describe(list: Command[]): string {
  const first = list[0]!;
  switch (first.type) {
    case 'feature.add':
      return `Add ${first.feature.name}`;
    case 'feature.remove':
      return 'Delete feature';
    case 'feature.update':
      return 'Edit feature';
    case 'sketch.set':
      return 'Edit sketch';
    case 'feature.rename':
      return `Rename to ${first.name}`;
    case 'feature.suppress':
      return first.suppressed ? 'Suppress feature' : 'Unsuppress feature';
    case 'feature.move':
      return 'Reorder feature';
    case 'part.rollback':
      return 'Move rollback bar';
    case 'comment.set':
      return first.comment === null ? 'Delete comment' : 'Comment';
    case 'folder.set':
      return first.name === null ? 'Remove folder' : 'Change folder';
    case 'feature.folder':
      return first.folder === null ? 'Take out of folder' : 'Move into folder';
    case 'drawing.set':
      return 'Drawing setup';
    case 'document.rename':
      return `Rename to ${first.name}`;
    case 'properties.set':
      return 'Edit part properties';
    case 'variant.set':
      return first.values === null ? `Delete variant ${first.name}` : `Save variant ${first.name}`;
    case 'variant.use':
      return first.name === null ? 'Leave variant' : `Switch to ${first.name}`;
    case 'variable.set':
      return first.expr === null ? `Delete ${first.name}` : `Set ${first.name}`;
    case 'feature.bind':
      return first.expr === null ? 'Unlink value' : 'Link value';
    case 'assembly.insert':
      return `Insert ${first.instance.name}`;
    case 'instance.remove':
      return 'Remove part';
    case 'instance.update':
      return first.params.placement ? 'Move part' : 'Edit part';
    case 'component.update':
      return 'Update part';
    case 'mate.add':
      return `Add ${first.mate.name}`;
    case 'mate.remove':
      return 'Delete mate';
    case 'mate.update':
      return 'Edit mate';
    case 'assembly.explode':
      return first.amount ? 'Explode' : 'Collapse';
    case 'branches.set':
      return 'Change branch';
  }
}
