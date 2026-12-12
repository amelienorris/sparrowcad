/**
 * Runs the same client against the native C++ service, to prove both
 * runtimes speak one protocol. Set SPARROW_NATIVE_GEOMETRY to the path of a
 * built sparrow-geometry binary to enable it (CI does).
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { describe, expect, it } from 'vitest';
import { GeometryClient, type ResponseEnvelope, type Transport } from './index.js';

const bin = process.env.SPARROW_NATIVE_GEOMETRY;

function stdioTransport(path: string): Transport {
  const child = spawn(path, [], { stdio: ['pipe', 'pipe', 'inherit'] });
  let handler: ((m: ResponseEnvelope) => void) | undefined;
  createInterface({ input: child.stdout }).on('line', (line) => handler?.(JSON.parse(line)));
  return {
    send: (msg) => child.stdin.write(JSON.stringify(msg) + '\n'),
    onMessage: (h) => (handler = h),
    close: () => child.kill(),
  };
}

describe.skipIf(!bin)('native geometry service', () => {
  it('answers hello and reports unported ops as UNSUPPORTED', async () => {
    const client = new GeometryClient(stdioTransport(bin!));
    try {
      await expect(client.hello()).resolves.toMatchObject({
        service: 'sparrowcad-geometry-native',
      });
      await expect(client.request({ op: 'measure', shape: 's1' })).rejects.toMatchObject({
        code: 'UNSUPPORTED',
      });
    } finally {
      client.close();
    }
  });
});
