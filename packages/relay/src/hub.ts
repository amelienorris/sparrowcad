import type { ClientMessage, Peer, RelayMessage, RelayStep } from '@sparrowcad/core';

/**
 * Rooms and ordering, with no network code: the server feeds it parsed
 * messages and sends what it hands back. Everything lives in memory and a
 * room is forgotten as soon as its last person leaves.
 */

export interface HubOptions {
  /** When set, a hello must carry this token. */
  token?: string;
  /** Steps kept before the relay asks for a fresh snapshot. */
  maxSteps?: number;
  /** People per room. */
  maxPeers?: number;
}

export interface Conn {
  receive(msg: unknown): void;
  gone(): void;
}

interface Member {
  id: string;
  name: string;
  send: (m: RelayMessage) => void;
}

interface Room {
  snapshot: { seq: number; doc: unknown } | null;
  steps: RelayStep[];
  seq: number;
  members: Map<string, Member>;
  compacting: boolean;
}

const ROOM = /^[A-Z0-9-]{8,64}$/;
/** Matches COEDIT_VERSION in @sparrowcad/core; kept here so the relay has no dependencies. */
export const RELAY_VERSION = 1;

export class RelayHub {
  private rooms = new Map<string, Room>();
  private next = 1;

  constructor(private opts: HubOptions = {}) {}

  /** How many rooms are open, for the health check. */
  get roomCount(): number {
    return this.rooms.size;
  }

  connect(send: (m: RelayMessage) => void, close: () => void): Conn {
    const id = `p${this.next++}`;
    let room: Room | null = null;
    let code = '';
    const fail = (message: string) => {
      send({ t: 'error', message });
      close();
    };
    const peers = (r: Room): Peer[] =>
      [...r.members.values()].map(({ id, name }) => ({ id, name }));
    const all = (r: Room, m: RelayMessage) => {
      for (const p of r.members.values()) p.send(m);
    };
    return {
      receive: (raw) => {
        const msg = raw as ClientMessage;
        if (!msg || typeof msg !== 'object') return fail('That message was not understood.');
        if (msg.t === 'hello') {
          if (room) return;
          if (msg.v !== RELAY_VERSION)
            return fail('This relay speaks another version. Update SparrowCAD or the relay.');
          if (this.opts.token && msg.token !== this.opts.token)
            return fail('This relay needs a token. Ask whoever runs it.');
          if (typeof msg.room !== 'string' || !ROOM.test(msg.room))
            return fail('That room code is not valid.');
          code = msg.room;
          let r = this.rooms.get(code);
          if (!r) {
            r = { snapshot: null, steps: [], seq: 0, members: new Map(), compacting: false };
            this.rooms.set(code, r);
          }
          if (r.members.size >= (this.opts.maxPeers ?? 50)) return fail('This room is full.');
          const name =
            (typeof msg.name === 'string' ? msg.name.trim() : '').slice(0, 40) || 'Guest';
          r.members.set(id, { id, name, send });
          room = r;
          send({
            t: 'welcome',
            v: RELAY_VERSION,
            you: id,
            peers: peers(r),
            snapshot: r.snapshot as { seq: number; doc: never } | null,
            steps: r.steps,
          });
          for (const p of r.members.values())
            if (p.id !== id) p.send({ t: 'peers', peers: peers(r) });
          return;
        }
        if (!room) return fail('Say hello first.');
        if (msg.t === 'snapshot') {
          if (!msg.doc || typeof msg.doc !== 'object' || typeof msg.seq !== 'number') return;
          if (!room.snapshot) {
            if (msg.seq !== 0) return;
            room.snapshot = { seq: room.seq, doc: msg.doc };
            all(room, { t: 'start', seq: room.seq, doc: msg.doc as never });
          } else if (room.compacting && msg.seq >= room.snapshot.seq && msg.seq <= room.seq) {
            room.snapshot = { seq: msg.seq, doc: msg.doc };
            room.steps = room.steps.filter((s) => s.seq > msg.seq);
            room.compacting = false;
          }
          return;
        }
        if (msg.t === 'step') {
          if (!room.snapshot) return;
          if (typeof msg.id !== 'string' || !Array.isArray(msg.commands)) return;
          const step: RelayStep = {
            seq: ++room.seq,
            from: id,
            id: msg.id,
            label: typeof msg.label === 'string' ? msg.label.slice(0, 120) : '',
            commands: msg.commands,
          };
          room.steps.push(step);
          all(room, { t: 'step', ...step });
          if (room.steps.length > (this.opts.maxSteps ?? 1000) && !room.compacting) {
            room.compacting = true;
            send({ t: 'compact' });
          }
          return;
        }
      },
      gone: () => {
        const r = room;
        if (!r) return;
        r.members.delete(id);
        room = null;
        if (!r.members.size) this.rooms.delete(code);
        else {
          // Whoever was asked for a snapshot may be the one who left.
          r.compacting = false;
          all(r, { t: 'peers', peers: peers(r) });
        }
      },
    };
  }
}
