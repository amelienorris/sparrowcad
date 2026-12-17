import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import { AgentSession } from './session.js';
import { createServer } from './server.js';

async function connect() {
  const { client: geometry } = await createNodeGeometryClient();
  const dir = await mkdtemp(join(tmpdir(), 'sparrow-mcp-'));
  const session = await AgentSession.open(join(dir, 'part.spcad'), geometry);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(session).connect(a);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { type: string; text: string }[];
    };
    const text = r.content[0]!.text;
    return { error: !!r.isError, text, json: r.isError ? null : JSON.parse(text) };
  };
  return { client, call };
}

describe('MCP server', () => {
  it('lists the tools', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'add_feature',
        'apply_changes',
        'discard_changes',
        'export',
        'get_tree',
        'move_feature',
        'preview_changes',
        'set_parameter',
        'set_variable',
        'undo',
      ].sort(),
    );
  });

  it('builds a part through tool calls', async () => {
    const { call } = await connect();
    await call('add_feature', {
      type: 'sketch',
      plane: 'front',
      shapes: [{ kind: 'rectangle', width: 30, height: 30 }],
    });
    await call('add_feature', { type: 'extrude', sketch: 'Sketch 1', depth: 5 });
    const preview = await call('preview_changes');
    expect(preview.json.after.body.volume).toBeCloseTo(4500, 1);
    const applied = await call('apply_changes', { label: 'Plate' });
    expect(applied.json.tree.features).toHaveLength(2);
    const tree = await call('get_tree');
    expect(tree.json.features[0].params.plane).toBe('front');
  });

  it('returns errors people can act on', async () => {
    const { call } = await connect();
    const missing = await call('add_feature', { type: 'extrude', depth: 5 });
    expect(missing).toMatchObject({ error: true, text: 'An extrude needs a sketch.' });
    const none = await call('apply_changes');
    expect(none.error).toBe(true);
    expect(none.text).toContain('Nothing to apply');
  });
});
