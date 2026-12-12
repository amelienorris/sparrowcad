import { resolve } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import { AgentSession } from './session.js';
import { createServer } from './server.js';

/**
 * sparrowcad-mcp <file.spcad>
 *
 * Speaks MCP over stdio. stdout carries protocol messages only, so anything
 * the kernel prints goes to stderr.
 */
console.log = console.info = console.debug = console.error;

const arg = process.argv[2];
if (!arg || arg === '--help' || arg === '-h') {
  console.error('Usage: sparrowcad-mcp <file.spcad>');
  process.exit(arg ? 0 : 1);
}

try {
  const { client } = await createNodeGeometryClient();
  const session = await AgentSession.open(resolve(arg), client);
  await createServer(session).connect(new StdioServerTransport());
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
