import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import { CommandBus, readSpcad, writeSpcad } from '@sparrowcad/core';
import { AgentSession } from '@sparrowcad/mcp';
import type { GeometryClient } from '@sparrowcad/protocol';
import { runCli } from './cli.js';

let geometry: GeometryClient;
let dir: string;
let file: string;

beforeAll(async () => {
  ({ client: geometry } = await createNodeGeometryClient());
  dir = await mkdtemp(join(tmpdir(), 'sparrow-cli-'));
  file = join(dir, 'box.spcad');
  // A 40 × 20 box whose depth follows a variable, with two variants.
  const s = await AgentSession.open(file, geometry);
  await s.setVariable('len', 10);
  await s.addFeature({ type: 'sketch', shapes: [{ kind: 'rectangle', width: 40, height: 20 }] });
  await s.addFeature({ type: 'extrude', sketch: 'Sketch 1', depth: 10 });
  await s.setParameter('Extrude 1', 'depth', 'len');
  await s.applyChanges();
  const { doc, history } = readSpcad(new Uint8Array(await readFile(file)));
  const bus = new CommandBus(doc);
  bus.execute({ type: 'variant.set', name: 'Short', values: { len: '10' }, active: true });
  bus.execute({ type: 'variant.set', name: 'Tall', values: { len: '30' } });
  await writeFile(file, writeSpcad(bus.doc, history, 'test'));
});

async function cli(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, {
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    geometry,
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

describe('sparrowcad cli', () => {
  it('reports a part, a variant and overrides', async () => {
    const plain = await cli('info', file);
    expect(plain.code).toBe(0);
    expect(plain.out).toContain('Variants: Short, Tall');
    expect(plain.out).toContain('Body: 40 × 20 × 10 mm, 8 cm³');

    const tall = JSON.parse((await cli('info', file, '--variant', 'Tall', '--json')).out);
    expect(tall.variant).toBe('Tall');
    expect(tall.body.volume).toBeCloseTo(24000);

    const set = JSON.parse((await cli('info', file, '--set', 'len=5', '--json')).out);
    expect(set.body.volume).toBeCloseTo(4000);
  });

  it('exports every variant and checks them', async () => {
    const r = await cli('export', file, '--all', '--format', 'step', '--json');
    expect(r.code).toBe(0);
    const files = JSON.parse(r.out);
    expect(files.map((f: { file: string }) => f.file)).toEqual([
      join(dir, 'box-Short.step'),
      join(dir, 'box-Tall.step'),
    ]);
    expect((await readFile(files[1].file, 'utf8')).startsWith('ISO-10303-21')).toBe(true);
    const out = join(dir, 'one.3mf');
    expect((await cli('export', file, '--format', '3mf', '--out', out)).out).toContain(out);

    expect(await cli('check', file)).toMatchObject({ code: 0, out: 'Short: ok\nTall: ok' });
    const bad = await cli('check', file, '--set', 'len=-5');
    expect(bad.code).toBe(1);
    expect(bad.err).toBe('Depth must be more than 0 mm.');
  });

  it('says what to fix', async () => {
    expect((await cli('info', file, '--variant', 'Huge')).err).toBe(
      'There is no variant called Huge. Pick from Short, Tall.',
    );
    expect((await cli('info', join(dir, 'nope.spcad'))).err).toMatch(
      /^Can't find .*nope\.spcad\.$/,
    );
    expect((await cli('export', file, '--format', 'obj')).err).toBe(
      "Can't export obj. Use step, stl or 3mf.",
    );
    expect((await cli('info', file, '--set', 'wall')).err).toMatch(/name=value/);
    expect((await cli('frobnicate', file)).code).toBe(1);
  });
});
