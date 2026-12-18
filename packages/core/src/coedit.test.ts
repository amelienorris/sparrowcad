import { describe, expect, it } from 'vitest';
import {
  CoeditSession,
  CommandBus,
  createDocument,
  extrude,
  rectangleSketch,
  roomCode,
  type ClientMessage,
  type RelayMessage,
  type RelayStep,
} from './index.js';

/** A relay in miniature that holds messages until flush(), to stage races. */
function fakeRelay() {
  let seq = 0;
  let snapshot: { seq: number; doc: never } | null = null;
  const steps: RelayStep[] = [];
  const clients = new Map<string, { s: CoeditSession; inbox: RelayMessage[] }>();
  const queue: { from: string; m: ClientMessage }[] = [];
  let n = 0;
  const handle = (from: string, m: ClientMessage) => {
    const c = clients.get(from)!;
    if (m.t === 'hello')
      c.inbox.push({ t: 'welcome', v: 1, you: from, peers: [], snapshot, steps: [...steps] });
    else if (m.t === 'snapshot' && !snapshot) {
      snapshot = { seq, doc: m.doc as never };
      for (const x of clients.values()) x.inbox.push({ t: 'start', seq, doc: m.doc as never });
    } else if (m.t === 'step') {
      const step = { seq: ++seq, from, id: m.id, label: m.label, commands: m.commands };
      steps.push(step);
      for (const x of clients.values()) x.inbox.push({ t: 'step', ...step });
    }
  };
  return {
    join(bus: CommandBus, room: string, notices: string[] = []) {
      const id = `c${++n}`;
      const s = new CoeditSession(bus, room, id, { notice: (m) => notices.push(m) });
      clients.set(id, { s, inbox: [] });
      s.attach({ send: (m) => queue.push({ from: id, m }), close: () => {} });
      return { s, id };
    },
    /** Relay takes in everything sent, then every client reads its inbox. */
    flush() {
      for (
        let i = 0;
        i < 20 && (queue.length || [...clients.values()].some((c) => c.inbox.length));
        i++
      ) {
        while (queue.length) {
          const { from, m } = queue.shift()!;
          handle(from, m);
        }
        for (const c of clients.values()) while (c.inbox.length) c.s.receive(c.inbox.shift()!);
      }
    },
    /** Delivers only what one client sent, leaving the rest queued. */
    deliverFrom(id: string) {
      for (const q of queue.filter((x) => x.from === id)) handle(q.from, q.m);
      queue.splice(0, queue.length, ...queue.filter((x) => x.from !== id));
    },
  };
}

function block(name = 'Block') {
  const bus = new CommandBus(createDocument(name));
  const s = rectangleSketch(bus.doc, 'XY', 40, 20);
  bus.execute({ type: 'feature.add', feature: s });
  const ex = extrude(bus.doc, s, 10);
  bus.execute({ type: 'feature.add', feature: ex });
  return { bus, ex };
}

describe('co-editing', () => {
  it('makes room codes that are hard to guess', () => {
    const a = roomCode();
    expect(a).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(roomCode()).not.toBe(a);
  });

  it('starts from the first person’s part and keeps everyone in step, undo too', () => {
    const relay = fakeRelay();
    const alice = block();
    const bob = new CommandBus(createDocument('Something else'));
    relay.join(alice.bus, 'ROOM-TEST-0001');
    relay.flush();
    relay.join(bob, 'ROOM-TEST-0001');
    relay.flush();
    expect(bob.doc).toEqual(alice.bus.doc);
    expect(bob.canUndo).toBe(false);

    bob.execute({ type: 'feature.update', id: alice.ex.id, params: { depth: 25 } });
    relay.flush();
    expect(alice.bus.doc.part.features[1]).toMatchObject({ depth: 25 });
    // Alice's undo stack is hers: Bob's edit is not on it.
    expect(alice.bus.undoLabel).toBe('Add Extrude 1');

    alice.bus.execute({ type: 'document.rename', name: 'Shared block' });
    relay.flush();
    expect(bob.doc.name).toBe('Shared block');

    bob.undo();
    relay.flush();
    expect(alice.bus.doc.part.features[1]).toMatchObject({ depth: 10 });
    expect(alice.bus.doc).toEqual(bob.doc);
  });

  it('agrees on one order when two people edit at once', () => {
    const relay = fakeRelay();
    const alice = block();
    const bob = new CommandBus(createDocument());
    const a = relay.join(alice.bus, 'ROOM-TEST-0002');
    relay.flush();
    const b = relay.join(bob, 'ROOM-TEST-0002');
    relay.flush();
    // Both edit before hearing from the other; Bob's reaches the relay first.
    alice.bus.execute({ type: 'feature.update', id: alice.ex.id, params: { depth: 30 } });
    bob.execute({ type: 'feature.rename', id: alice.ex.id, name: 'Base' });
    relay.deliverFrom(b.id);
    relay.deliverFrom(a.id);
    relay.flush();
    expect(alice.bus.doc).toEqual(bob.doc);
    expect(bob.doc.part.features[1]).toMatchObject({ name: 'Base', depth: 30 });
  });

  it('drops a change that no longer applies and says so', () => {
    const relay = fakeRelay();
    const alice = block();
    const bob = new CommandBus(createDocument());
    const notices: string[] = [];
    const a = relay.join(alice.bus, 'ROOM-TEST-0003');
    relay.flush();
    const b = relay.join(bob, 'ROOM-TEST-0003', notices);
    relay.flush();
    alice.bus.execute({ type: 'feature.remove', id: alice.ex.id });
    bob.execute({ type: 'feature.update', id: alice.ex.id, params: { depth: 30 } });
    relay.deliverFrom(a.id);
    relay.deliverFrom(b.id);
    relay.flush();
    expect(bob.doc).toEqual(alice.bus.doc);
    expect(bob.doc.part.features).toHaveLength(1);
    expect(notices.join(' ')).toMatch(/Someone changed that first/);
  });

  it('sends nothing until a session starts, and stops when it ends', () => {
    const { bus } = block();
    const sent: ClientMessage[] = [];
    const s = new CoeditSession(bus, 'ROOM-TEST-0004', 'Ana');
    bus.execute({ type: 'document.rename', name: 'Before' });
    expect(sent).toEqual([]);
    s.attach({ send: (m) => sent.push(m), close: () => {} });
    expect(sent.map((m) => m.t)).toEqual(['hello']);
    s.leave();
    bus.execute({ type: 'document.rename', name: 'After' });
    expect(sent.map((m) => m.t)).toEqual(['hello']);
  });
});
