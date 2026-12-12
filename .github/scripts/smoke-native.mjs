// Starts the staged native geometry service the way the desktop shell does
// (its own folder first on the library path) and checks it can model.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import path from 'node:path';

const dir = path.resolve(process.argv[2]);
const exe = path.join(
  dir,
  process.platform === 'win32' ? 'sparrow-geometry.exe' : 'sparrow-geometry',
);
const libVar =
  process.platform === 'darwin'
    ? 'DYLD_LIBRARY_PATH'
    : process.platform === 'win32'
      ? 'PATH'
      : 'LD_LIBRARY_PATH';
const env = { ...process.env, [libVar]: [dir, process.env[libVar] ?? ''].join(path.delimiter) };

const child = spawn(exe, [], { env, stdio: ['pipe', 'pipe', 'inherit'] });
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const ask = async (id, req) => {
  child.stdin.write(JSON.stringify({ v: 1, id, req }) + '\n');
  const { value } = await lines.next();
  const res = JSON.parse(value);
  if (!res.ok) throw new Error(`${req.op}: ${JSON.stringify(res.error)}`);
  return res.result;
};

const timer = setTimeout(() => {
  console.error('timed out');
  process.exit(1);
}, 30000);
child.on('exit', (code) => {
  if (code) {
    console.error(`service exited with ${code}`);
    process.exit(1);
  }
});

const hello = await ask(1, { op: 'hello', clientVersion: 1 });
console.log('hello:', hello.kernel, hello.ops.join(' '));
const { shape } = await ask(2, {
  op: 'extrude',
  profile: {
    kind: 'polygon',
    plane: 'XY',
    points: [
      [0, 0],
      [40, 0],
      [40, 20],
      [0, 20],
    ],
  },
  depth: 10,
  direction: 'one',
});
const f = await ask(3, { op: 'fillet', shape, radius: 2, edges: { kind: 'all' } });
const m = await ask(4, { op: 'measure', shape: f.shape });
await ask(5, { op: 'export', shape: f.shape, format: 'step' });
console.log('filleted box volume:', m.volume.toFixed(2));
if (!(m.volume > 7500 && m.volume < 8000)) throw new Error('unexpected volume');
clearTimeout(timer);
child.kill();
console.log('staged native service works on its own');
