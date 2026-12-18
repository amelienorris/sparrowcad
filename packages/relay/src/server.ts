import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { RelayHub, type HubOptions } from './hub.js';

/**
 * A plain WebSocket server (RFC 6455, text frames only) in front of the hub,
 * written out so the relay needs no packages. Put it behind an HTTPS proxy
 * such as Caddy or nginx for wss:// when the app is served over HTTPS.
 */

export interface RelayOptions extends HubOptions {
  port?: number;
  host?: string;
  /** Allowed page origins; empty allows any. */
  origins?: string[];
  /** Largest message, bytes. */
  maxMessage?: number;
  /** Seconds between pings; a client that misses two is dropped. */
  ping?: number;
}

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function frame(opcode: number, payload: Buffer): Buffer {
  const n = payload.length;
  const head =
    n < 126
      ? Buffer.from([0x80 | opcode, n])
      : n < 65536
        ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255])
        : Buffer.concat([Buffer.from([0x80 | opcode, 127]), u64(n)]);
  return Buffer.concat([head, payload]);
}

function u64(n: number): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
}

export function startRelay(opts: RelayOptions = {}): Promise<{
  server: Server;
  port: number;
  hub: RelayHub;
  close: () => Promise<void>;
}> {
  const hub = new RelayHub(opts);
  const max = opts.maxMessage ?? 4 * 1024 * 1024;
  const sockets = new Set<Duplex>();
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(`SparrowCAD relay. ${hub.roomCount} open rooms.\n`);
  });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
    const key = req.headers['sec-websocket-key'];
    const origin = req.headers.origin ?? '';
    if (
      req.headers.upgrade?.toLowerCase() !== 'websocket' ||
      typeof key !== 'string' ||
      (opts.origins?.length && !opts.origins.includes(origin))
    ) {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    const accept = createHash('sha1')
      .update(key + GUID)
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    sockets.add(socket);

    let open = true;
    let buf = Buffer.alloc(0);
    let parts: Buffer[] = [];
    let missed = 0;
    const shut = (code = 1000) => {
      if (!open) return;
      open = false;
      const c = Buffer.alloc(2);
      c.writeUInt16BE(code);
      socket.end(frame(8, c));
      conn.gone();
      clearInterval(beat);
      sockets.delete(socket);
    };
    const conn = hub.connect(
      (m) => open && socket.write(frame(1, Buffer.from(JSON.stringify(m)))),
      () => shut(1008),
    );
    const beat = setInterval(
      () => {
        if (++missed > 2) return shut(1001);
        socket.write(frame(9, Buffer.alloc(0)));
      },
      (opts.ping ?? 30) * 1000,
    );

    socket.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      while (open && buf.length >= 2) {
        const fin = (buf[0]! & 0x80) !== 0;
        const opcode = buf[0]! & 0x0f;
        const masked = (buf[1]! & 0x80) !== 0;
        let len = buf[1]! & 0x7f;
        let at = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          at = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          const big = buf.readBigUInt64BE(2);
          if (big > BigInt(max)) return shut(1009);
          len = Number(big);
          at = 10;
        }
        // Browsers always mask; anything else is not a browser talking.
        if (!masked) return shut(1002);
        if (len > max) return shut(1009);
        if (buf.length < at + 4 + len) return;
        const mask = buf.subarray(at, at + 4);
        const data = Buffer.from(buf.subarray(at + 4, at + 4 + len));
        for (let i = 0; i < data.length; i++) data[i]! ^= mask[i & 3]!;
        buf = buf.subarray(at + 4 + len);
        missed = 0;
        if (opcode === 8) return shut(1000);
        if (opcode === 9) {
          socket.write(frame(10, data));
          continue;
        }
        if (opcode === 10) continue;
        if (opcode === 1 || opcode === 0) {
          parts.push(data);
          if (parts.reduce((n, p) => n + p.length, 0) > max) return shut(1009);
          if (!fin) continue;
          const text = Buffer.concat(parts).toString('utf8');
          parts = [];
          let msg: unknown;
          try {
            msg = JSON.parse(text);
          } catch {
            return shut(1007);
          }
          conn.receive(msg);
          continue;
        }
        return shut(1003); // binary or unknown
      }
    });
    socket.on('close', () => {
      if (open) {
        open = false;
        conn.gone();
        clearInterval(beat);
        sockets.delete(socket);
      }
    });
    socket.on('error', () => socket.destroy());
  });

  return new Promise((resolve) => {
    server.listen(opts.port ?? 8787, opts.host ?? '0.0.0.0', () => {
      const addr = server.address();
      resolve({
        server,
        port: typeof addr === 'object' && addr ? addr.port : (opts.port ?? 8787),
        hub,
        close: () =>
          new Promise<void>((done) => {
            for (const s of sockets) s.destroy();
            server.close(() => done());
          }),
      });
    });
  });
}
