import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CoeditSession,
  CommandBus,
  createDocument,
  extrude,
  rectangleSketch,
  roomCode,
  type Peer,
  type RelayMessage,
} from '@sparrowcad/core';
import { startRelay } from './index.js';

let relay: Awaited<ReturnType<typeof startRelay>>;
let url = '';
beforeAll(async () => {
  relay = await startRelay({ port: 0, host: '127.0.0.1', maxSteps: 3 });
  url = `ws://127.0.0.1:${relay.port}`;
});
afterAll(() => relay.close());

async function until(ok: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** A person in a room: their bus, session and socket. */
function person(name: string, room: string, bus = new CommandBus(createDocument()), to = url) {
  const state = {
    peers: [] as Peer[],
    status: '',
    notices: [] as string[],
    ws: null as WebSocket | null,
  };
  const s = new CoeditSession(bus, room, name, {
    peers: (p) => (state.peers = p),
    status: (x) => (state.status = x),
    notice: (m) => state.notices.push(m),
  });
  const connect = () => {
    const ws = new WebSocket(to);
    state.ws = ws;
    ws.onopen = () =>
      s.attach({ send: (m) => ws.send(JSON.stringify(m)), close: () => ws.close() });
    ws.onmessage = (e) => s.receive(JSON.parse(String(e.data)) as RelayMessage);
    ws.onclose = () => state.ws === ws && s.detach();
  };
  connect();
  return { bus, s, state, connect };
}

function block() {
  const bus = new CommandBus(createDocument('Block'));
  const sk = rectangleSketch(bus.doc, 'XY', 40, 20);
  bus.execute({ type: 'feature.add', feature: sk });
  const ex = extrude(bus.doc, sk, 10);
  bus.execute({ type: 'feature.add', feature: ex });
  return { bus, ex };
}

describe('relay', () => {
  it('answers plain HTTP with a health line', async () => {
    const text = await (await fetch(`http://127.0.0.1:${relay.port}/`)).text();
    expect(text).toMatch(/SparrowCAD relay/);
  });

  it('carries edits between two people over WebSockets', async () => {
    const room = roomCode();
    const { bus, ex } = block();
    const ana = person('Ana', room, bus);
    await until(() => ana.state.status === 'live');
    const ben = person('Ben', room);
    await until(() => ben.state.status === 'live' && ana.state.peers.length === 2);
    expect(ben.bus.doc).toEqual(ana.bus.doc);
    expect(ana.state.peers.map((p) => p.name).sort()).toEqual(['Ana', 'Ben']);

    ben.bus.execute({ type: 'feature.update', id: ex.id, params: { depth: 12 } });
    await until(() => (ana.bus.doc.part.features[1] as { depth: number }).depth === 12);
    ana.bus.execute({ type: 'feature.rename', id: ex.id, name: 'Base' });
    await until(() => ben.bus.doc.part.features[1]!.name === 'Base');
    await until(() => ana.s.waiting === 0 && ben.s.waiting === 0);
    expect(ben.bus.doc).toEqual(ana.bus.doc);

    // A latecomer after the relay compacted its steps still gets the same part.
    for (const d of [13, 14, 15, 16])
      ana.bus.execute({ type: 'feature.update', id: ex.id, params: { depth: d } });
    await until(() => ana.s.waiting === 0);
    const cy = person('Cy', room);
    await until(() => cy.state.status === 'live');
    await until(() => (cy.bus.doc.part.features[1] as { depth: number }).depth === 16);
    expect(cy.bus.doc).toEqual(ana.bus.doc);

    ben.s.leave();
    await until(() => ana.state.peers.length === 2);
    ana.s.leave();
    cy.s.leave();
    await until(() => relay.hub.roomCount === 0);
  });

  it('sends steps made while offline once back', async () => {
    const room = roomCode();
    const { bus, ex } = block();
    const ana = person('Ana', room, bus);
    await until(() => ana.state.status === 'live');
    const ben = person('Ben', room);
    await until(() => ben.state.status === 'live');
    ben.state.ws!.close();
    await until(() => ben.state.status === 'reconnecting');
    ben.bus.execute({ type: 'feature.update', id: ex.id, params: { depth: 40 } });
    ben.connect();
    await until(() => (ana.bus.doc.part.features[1] as { depth: number }).depth === 40);
    await until(() => ben.s.waiting === 0);
    expect(ben.bus.doc).toEqual(ana.bus.doc);
    ana.s.leave();
    ben.s.leave();
  });

  it('turns people away without the token, or with a bad room code', async () => {
    const locked = await startRelay({ port: 0, host: '127.0.0.1', token: 'letmein' });
    try {
      const ana = person('Ana', roomCode(), block().bus, `ws://127.0.0.1:${locked.port}`);
      await until(() => ana.state.notices.length > 0);
      expect(ana.state.notices[0]).toMatch(/needs a token/);
      const bad = person('Ben', 'no', block().bus);
      await until(() => bad.state.notices.length > 0);
      expect(bad.state.notices[0]).toMatch(/room code/);
    } finally {
      await locked.close();
    }
  });
});
