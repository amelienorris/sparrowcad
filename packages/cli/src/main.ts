import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import { runCli, USAGE } from './cli.js';

/**
 * sparrowcad <info|check|export> <file.spcad> [options]
 *
 * Headless: no window, no network. The kernel's own logging goes to stderr
 * so stdout stays clean for --json.
 */
console.log = console.info = console.debug = console.error;
const write = (s: string) => process.stdout.write(`${s}\n`);
const argv = process.argv.slice(2);

if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
  write(USAGE);
  process.exit(argv.length ? 0 : 1);
}

try {
  const { client } = await createNodeGeometryClient();
  process.exitCode = await runCli(argv, {
    out: write,
    err: (s) => process.stderr.write(`${s}\n`),
    geometry: client,
  });
} catch (e) {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
}
process.exit();
