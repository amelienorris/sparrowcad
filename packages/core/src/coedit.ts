import type { CommandBus } from './bus.js';
import { CommandError, applyCommand, type Command } from './commands.js';
import { migrate } from './spcad.js';
import type { SparrowDocument } from './model.js';

/**
 * Real-time co-editing through a relay that a school or club runs itself.
 *
 * Off unless someone starts or joins a session. The relay only orders and
 * forwards messages: it keeps a room's latest snapshot and the steps since in
 * memory while anyone is in the room, and nothing once it is empty.
 *
 * Every client applies the same steps in the relay's order to the same
 * snapshot, so all of them end up with the same part. A step that no longer
 * applies (say, it edits a feature someone else just deleted) is skipped by
 * everyone alike. Until the relay echoes a person's own step back, it is
 * shown on top of the agreed part; when someone else's step lands first,
 * pending steps are replayed on top of it, and any that no longer apply are
 * dropped with a notice.
 */

export const COEDIT_VERSION = 1;

/** A step as the relay hands it out, in its order. */
export interface RelayStep {
  seq: number;
  /** Which connection sent it. */
  from: string;
  /** The sender's id for the step, so it knows its own. */
  id: string;
  label: string;
  commands: Command[];
}

export interface Peer {
  id: string;
  name: string;
}

export type ClientMessage =
  | { t: 'hello'; v: number; room: string; name: string; token?: string }
  /** The part as of step `seq`: the first one in a room, or one the relay asked for. */
  | { t: 'snapshot'; seq: number; doc: SparrowDocument }
  | { t: 'step'; id: string; label: string; commands: Command[] };

export type RelayMessage =
  | {
      t: 'welcome';
      v: number;
      you: string;
      peers: Peer[];
      /** Null in a new room: send yours. */
      snapshot: { seq: number; doc: SparrowDocument } | null;
      steps: RelayStep[];
    }
  /** The room's part from now on, when the first snapshot arrives. */
  | { t: 'start'; seq: number; doc: SparrowDocument }
  | ({ t: 'step' } & RelayStep)
  | { t: 'peers'; peers: Peer[] }
  /** Send a snapshot as of your latest step, so the relay can forget older steps. */
  | { t: 'compact' }
  | { t: 'error'; message: string };

export type CoeditStatus = 'connecting' | 'live' | 'reconnecting' | 'closed';

/** How a session talks to the relay: a WebSocket in the app, anything in tests. */
export interface CoeditLink {
  send(msg: ClientMessage): void;
  close(): void;
}

export interface CoeditEvents {
  status?: (s: CoeditStatus) => void;
  peers?: (peers: Peer[], you: string) => void;
  /** Something the person should know, such as a dropped step. */
  notice?: (message: string) => void;
}

/** A code that is hard to guess, so only people given it can join. */
export function roomCode(): string {
  const abc = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const chars = [...bytes].map((b) => abc[b % abc.length]);
  return [0, 4, 8].map((i) => chars.slice(i, i + 4).join('')).join('-');
}

export class CoeditSession {
  /** The part every client agrees on: snapshot plus relay steps. */
  private agreed: SparrowDocument | null = null;
  private seq = 0;
  private pending: { id: string; label: string; commands: Command[] }[] = [];
  private you = '';
  private link: CoeditLink | null = null;
  private off: () => void;
  private quiet = false;
  /** The part this person offered to a new room, to know it when it comes back. */
  private offered: string | null = null;

  constructor(
    private bus: CommandBus,
    readonly room: string,
    private name: string,
    private events: CoeditEvents = {},
    private token?: string,
  ) {
    this.off = bus.onCommands((commands, label) => {
      if (this.quiet || this.agreed === null) return;
      const step = { id: globalThis.crypto.randomUUID(), label, commands };
      this.pending.push(step);
      this.link?.send({ t: 'step', ...step });
    });
  }

  /** Hands the session a fresh connection: on start, and after each reconnect. */
  attach(link: CoeditLink): void {
    this.link = link;
    this.events.status?.(this.agreed ? 'reconnecting' : 'connecting');
    link.send({
      t: 'hello',
      v: COEDIT_VERSION,
      room: this.room,
      name: this.name,
      ...(this.token ? { token: this.token } : {}),
    });
  }

  /** The connection dropped; steps made meanwhile wait and go out on attach(). */
  detach(): void {
    this.link = null;
    this.events.status?.('reconnecting');
  }

  leave(): void {
    this.off();
    this.link?.close();
    this.link = null;
    this.events.status?.('closed');
  }

  /** Steps sent but not yet back from the relay. */
  get waiting(): number {
    return this.pending.length;
  }

  receive(msg: RelayMessage): void {
    switch (msg.t) {
      case 'welcome': {
        this.you = msg.you;
        this.events.peers?.(msg.peers, msg.you);
        if (msg.v !== COEDIT_VERSION) {
          this.events.notice?.(
            'This relay speaks another version. Update SparrowCAD or the relay.',
          );
          this.leave();
          return;
        }
        if (!msg.snapshot) {
          // A new room: this part is where everyone starts.
          if (this.agreed === null) {
            this.offered = JSON.stringify(this.bus.doc);
            this.link?.send({ t: 'snapshot', seq: 0, doc: this.bus.doc });
          } else {
            // The room emptied while this person was away: start it again from here.
            this.offered = JSON.stringify(this.agreed);
            this.link?.send({ t: 'snapshot', seq: 0, doc: this.agreed });
          }
          return;
        }
        const joining = this.agreed === null;
        this.agreed = migrate(msg.snapshot.doc);
        this.seq = msg.snapshot.seq;
        // Steps the relay already has from before a reconnect are not resent.
        const known = new Set(msg.steps.map((s) => s.id));
        this.pending = this.pending.filter((p) => !known.has(p.id));
        for (const s of msg.steps) this.agree(s);
        for (const p of this.pending) this.link?.send({ t: 'step', ...p });
        // Joining swaps in the room's part, so the old part's undo steps go.
        this.show(joining);
        this.events.status?.('live');
        return;
      }
      case 'start': {
        // Someone else's part won the race to start the room: take it, fresh.
        const joining = this.agreed === null && JSON.stringify(msg.doc) !== this.offered;
        this.agreed = migrate(msg.doc);
        this.seq = msg.seq;
        for (const p of this.pending) this.link?.send({ t: 'step', ...p });
        this.show(joining);
        this.events.status?.('live');
        return;
      }
      case 'step': {
        if (!this.agreed || msg.seq <= this.seq) return;
        const mine = this.pending[0]?.id === msg.id;
        this.agree(msg);
        if (mine) this.pending.shift();
        else this.show();
        return;
      }
      case 'peers':
        this.events.peers?.(msg.peers, this.you);
        return;
      case 'compact':
        if (this.agreed) this.link?.send({ t: 'snapshot', seq: this.seq, doc: this.agreed });
        return;
      case 'error':
        this.events.notice?.(msg.message);
        return;
    }
  }

  private agree(step: RelayStep) {
    this.seq = step.seq;
    try {
      let doc = this.agreed!;
      for (const c of step.commands) doc = applyCommand(doc, c).doc;
      this.agreed = doc;
    } catch (e) {
      // Everyone skips the same step the same way.
      if (!(e instanceof CommandError)) throw e;
    }
  }

  /** Shows the agreed part with this person's pending steps on top. */
  private show(fresh = false) {
    let doc = this.agreed!;
    const kept: typeof this.pending = [];
    let dropped = 0;
    for (const p of this.pending) {
      try {
        let next = doc;
        for (const c of p.commands) next = applyCommand(next, c).doc;
        doc = next;
        kept.push(p);
      } catch (e) {
        if (!(e instanceof CommandError)) throw e;
        dropped++;
      }
    }
    // A dropped step still reaches the relay, which mostly skips it the same way.
    this.pending = kept;
    if (dropped)
      this.events.notice?.(
        dropped === 1
          ? 'Someone changed that first, so your last change was undone.'
          : `Someone changed those first, so ${dropped} of your changes were undone.`,
      );
    this.quiet = true;
    try {
      if (fresh) this.bus.reset(doc);
      else this.bus.replace(doc);
    } finally {
      this.quiet = false;
    }
  }
}
