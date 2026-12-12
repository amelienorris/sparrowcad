/**
 * Stdio transport (Node only): talks to a native geometry service process,
 * one JSON envelope per line. Binary fields are decoded by decodeBinary. Import from '@sparrowcad/protocol/stdio'.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { ResponseEnvelope } from './messages.js';
import type { Transport } from './client.js';
import { decodeBinary } from './binary.js';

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
