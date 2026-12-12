/**
 * Stdio transport (Node only): talks to a native geometry service process,
 * one JSON envelope per line. Binary fields arrive as
 * { "$bytes": "<base64>", "type": "f32" | "u32" | "u8" } and are turned back
 * into typed arrays here. Import from '@sparrowcad/protocol/stdio'.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { ResponseEnvelope } from './messages.js';
import type { Transport } from './client.js';

type Encoded = { $bytes: string; type: 'f32' | 'u32' | 'u8' };

const isEncoded = (x: unknown): x is Encoded =>
  typeof x === 'object' && x !== null && typeof (x as Encoded).$bytes === 'string';

/** Replaces every encoded binary field in a parsed message with a typed array. */
export function decodeBinary(value: unknown): unknown {
  if (isEncoded(value)) {
    const raw = Buffer.from(value.$bytes, 'base64');
    // Copy so the typed array is aligned and owns its memory.
    const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    if (value.type === 'f32') return new Float32Array(buf);
    if (value.type === 'u32') return new Uint32Array(buf);
    return new Uint8Array(buf);
  }
  if (Array.isArray(value)) return value.map(decodeBinary);
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decodeBinary(v)]));
  return value;
}

export function stdioTransport(path: string, args: string[] = []): Transport {
  const child = spawn(path, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  let handler: ((m: ResponseEnvelope) => void) | undefined;
  createInterface({ input: child.stdout }).on('line', (line) =>
    handler?.(decodeBinary(JSON.parse(line)) as ResponseEnvelope),
  );
  return {
    send: (msg) => child.stdin.write(JSON.stringify(msg) + '\n'),
    onMessage: (h) => (handler = h),
    close: () => child.kill(),
  };
}
