import { startRelay } from './server.js';

/**
 * sparrowcad-relay [--port 8787] [--host 0.0.0.0]
 *
 * Environment: RELAY_TOKEN (people must enter it to join), RELAY_ORIGINS
 * (comma-separated page origins allowed to connect). Nothing is written to
 * disk and nothing about rooms is logged.
 */
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const port = Number(arg('port') ?? process.env.PORT ?? 8787);
const host = arg('host') ?? '0.0.0.0';
const origins = (process.env.RELAY_ORIGINS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const r = await startRelay({
  port,
  host,
  origins,
  ...(process.env.RELAY_TOKEN ? { token: process.env.RELAY_TOKEN } : {}),
});
process.stdout.write(
  `SparrowCAD relay on ws://${host}:${r.port}${process.env.RELAY_TOKEN ? ' (token required)' : ''}\n`,
);
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => void r.close().then(() => process.exit(0)));
