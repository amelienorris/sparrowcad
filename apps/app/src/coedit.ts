import { useEffect, useRef, useState } from 'react';
import {
  CoeditSession,
  roomCode,
  type CoeditStatus,
  type CommandBus,
  type Peer,
  type RelayMessage,
} from '@sparrowcad/core';

const KEY = 'sparrowcad.coedit.v1';

/** The relay and name a person last used. Kept on this device only. */
export interface CoeditPrefs {
  relay: string;
  name: string;
  token: string;
}

export function loadCoeditPrefs(): CoeditPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<CoeditPrefs> | null;
    return { relay: p?.relay ?? '', name: p?.name ?? '', token: p?.token ?? '' };
  } catch {
    return { relay: '', name: '', token: '' };
  }
}

export function saveCoeditPrefs(p: CoeditPrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // Private mode: they type it again next time.
  }
}

/** Checks a relay address and says what's wrong with it, or null when fine. */
export function relayProblem(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'Enter the relay address, like wss://relay.example.org.';
  }
  if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return 'The address starts with wss://.';
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol === 'ws:' && location.protocol === 'https:' && !local)
    return 'This page is on https, so the relay needs a wss:// address.';
  return null;
}

export interface Coedit {
  status: CoeditStatus | 'off';
  room: string | null;
  peers: Peer[];
  you: string;
  notice: string | null;
  clearNotice: () => void;
  /** Starts a new room from this part. */
  start: (p: CoeditPrefs) => void;
  /** Joins a room; the room's part replaces this one. */
  join: (p: CoeditPrefs, room: string) => void;
  leave: () => void;
}

/**
 * Co-editing over a relay the person names. Nothing connects until they
 * start or join, and leaving closes the connection for good.
 */
export function useCoedit(bus: CommandBus): Coedit {
  const [status, setStatus] = useState<Coedit['status']>('off');
  const [room, setRoom] = useState<string | null>(null);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [you, setYou] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const live = useRef<{
    s: CoeditSession;
    ws: WebSocket | null;
    timer: number;
    stop: boolean;
  } | null>(null);

  const leave = () => {
    const l = live.current;
    live.current = null;
    if (!l) return;
    l.stop = true;
    clearTimeout(l.timer);
    l.s.leave();
    l.ws?.close();
    setStatus('off');
    setRoom(null);
    setPeers([]);
  };

  const begin = (p: CoeditPrefs, code: string) => {
    leave();
    saveCoeditPrefs(p);
    const s = new CoeditSession(
      bus,
      code,
      p.name.trim() || 'Guest',
      {
        status: (x) => {
          if (live.current?.s !== s) return;
          if (x === 'live') reached = true;
          setStatus(x);
        },
        peers: (list, me) => {
          if (live.current?.s !== s) return;
          setPeers(list);
          setYou(me);
        },
        notice: (m) => live.current?.s === s && setNotice(m),
      },
      p.token.trim() || undefined,
    );
    const l = { s, ws: null as WebSocket | null, timer: 0, stop: false };
    live.current = l;
    setRoom(code);
    setStatus('connecting');
    let tries = 0;
    let reached = false;
    const connect = () => {
      if (l.stop) return;
      let ws: WebSocket;
      try {
        ws = new WebSocket(p.relay.trim());
      } catch {
        setNotice('That relay address did not work.');
        leave();
        return;
      }
      l.ws = ws;
      ws.onopen = () => {
        tries = 0;
        s.attach({ send: (m) => ws.send(JSON.stringify(m)), close: () => ws.close() });
      };
      ws.onmessage = (e) => {
        let msg: RelayMessage;
        try {
          msg = JSON.parse(String(e.data)) as RelayMessage;
        } catch {
          return; // Not from a SparrowCAD relay.
        }
        if (msg.t === 'error') {
          // The relay turned this person away; trying again won't help.
          setNotice(msg.message);
          leave();
          return;
        }
        s.receive(msg);
      };
      ws.onclose = () => {
        if (l.stop || l.ws !== ws) return;
        if (!reached) {
          setNotice('Can\u2019t reach that relay. Check the address, or ask whoever runs it.');
          leave();
          return;
        }
        s.detach();
        // Back off up to 15 s between tries; edits wait and go out on reconnect.
        l.timer = window.setTimeout(connect, Math.min(15000, 500 * 2 ** tries++));
      };
    };
    connect();
  };

  useEffect(() => () => leave(), []);

  return {
    status,
    room,
    peers,
    you,
    notice,
    clearNotice: () => setNotice(null),
    start: (p) => begin(p, roomCode()),
    join: (p, code) => begin(p, code.trim().toUpperCase()),
    leave,
  };
}
