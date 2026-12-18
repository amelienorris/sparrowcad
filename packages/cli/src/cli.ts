import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  CommandBus,
  CommandError,
  ExpressionError,
  Rebuilder,
  SketchSolver,
  evaluateVariables,
  readSpcad,
  settle,
  stlTo3mf,
  switchVariant,
  type Command,
  type RebuildResult,
  type SparrowDocument,
} from '@sparrowcad/core';
import type { GeometryClient } from '@sparrowcad/protocol';

export const USAGE = `Usage: sparrowcad <command> <file.spcad> [options]

Commands:
  info     Features, variables, variants and the body's size
  check    Rebuilds every variant; exits 1 if any feature fails
  export   Writes STEP, STL or 3MF next to the file

Options:
  --variant <name>     Use a variant (export: repeat it, or use --all)
  --all                Every variant (check, export)
  --set <name=expr>    Override a variable; repeat for more
  --format <fmt>       step, stl or 3mf (export; default stl)
  --out <path>         Output file, or folder with --all (export)
  --json               Machine-readable output
`;

export interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
  geometry: GeometryClient;
}

/** Thrown for anything the user can fix; main prints the message and exits 1. */
export class UsageError extends Error {}

type Format = 'step' | 'stl' | '3mf';

interface Built {
  variant: string | null;
  doc: SparrowDocument;
  result: RebuildResult;
}

/** Runs one CLI invocation and returns the exit code. */
export async function runCli(argv: string[], io: Io): Promise<number> {
  try {
    return await run(argv, io);
  } catch (e) {
    if (
      e instanceof UsageError ||
      e instanceof CommandError ||
      e instanceof ExpressionError ||
      (e instanceof TypeError && 'code' in e && String(e.code).startsWith('ERR_PARSE_ARGS'))
    ) {
      io.err(e.message);
      return 1;
    }
    if (e && typeof e === 'object' && 'code' in e && e.code === 'ENOENT') {
      io.err(`Can't find ${(e as { path?: string }).path ?? 'that file'}.`);
      return 1;
    }
    throw e;
  }
}

async function run(argv: string[], io: Io): Promise<number> {
  const { values: opt, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      variant: { type: 'string', multiple: true },
      all: { type: 'boolean' },
      set: { type: 'string', multiple: true },
      format: { type: 'string' },
      out: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, file] = positionals;
  if (opt.help || !command) {
    io.out(USAGE);
    return command || opt.help ? 0 : 1;
  }
  if (!['info', 'check', 'export'].includes(command))
    throw new UsageError(`Unknown command ${command}. Try info, check or export.`);
  if (!file) throw new UsageError(`Give a .spcad file: sparrowcad ${command} part.spcad`);
  if (extname(file).toLowerCase() !== '.spcad')
    throw new UsageError(`${file} is not a .spcad file.`);

  const { doc } = readSpcad(new Uint8Array(await readFile(file)));
  if (doc.assembly) throw new UsageError('Assemblies are not supported yet. Open a part file.');

  const variants = pickVariants(doc, opt.variant ?? [], !!opt.all, command === 'check');
  const overrides = (opt.set ?? []).map(parseSet);
  const solver = await SketchSolver.create();
  const rebuilder = new Rebuilder(io.geometry);
  const built: Built[] = [];
  for (const variant of variants) {
    const d = configure(doc, variant, overrides, solver);
    built.push({ variant, doc: d, result: await rebuilder.rebuild(d) });
  }

  if (command === 'info') {
    const report = info(built[0]!);
    if (opt.json) io.out(JSON.stringify(report, null, 2));
    else printInfo(report, io);
    return 0;
  }

  if (command === 'check') {
    const reports = built.map((b) => ({ variant: b.variant, problems: problems(b) }));
    if (opt.json) io.out(JSON.stringify(reports, null, 2));
    else
      for (const r of reports)
        io.out(
          `${r.variant ?? doc.name}: ${r.problems.length ? r.problems.map((p) => `${p.feature}: ${p.message}`).join('; ') : 'ok'}`,
        );
    return reports.some((r) => r.problems.length) ? 1 : 0;
  }

  const format = (opt.format ?? 'stl').toLowerCase();
  if (format !== 'step' && format !== 'stl' && format !== '3mf')
    throw new UsageError(`Can't export ${format}. Use step, stl or 3mf.`);
  const files = [];
  for (const b of built) {
    const target = outPath(file, b, format, opt.out, built.length > 1);
    files.push({ variant: b.variant, ...(await exportBody(rebuilder, b, format, target)) });
  }
  if (opt.json) io.out(JSON.stringify(files, null, 2));
  else for (const f of files) io.out(`Wrote ${f.file} (${f.bytes} bytes)`);
  return 0;
}

/** Which variants to build: null is the part as saved. */
function pickVariants(
  doc: SparrowDocument,
  names: string[],
  all: boolean,
  checkAll: boolean,
): (string | null)[] {
  const list = doc.part.variants ?? [];
  if (all || (checkAll && !names.length)) return list.length ? list.map((v) => v.name) : [null];
  for (const n of names)
    if (!list.some((v) => v.name === n))
      throw new UsageError(
        list.length
          ? `There is no variant called ${n}. Pick from ${list.map((v) => v.name).join(', ')}.`
          : `${doc.name} has no variants.`,
      );
  return names.length ? names : [null];
}

function parseSet(s: string): { name: string; expr: string } {
  const at = s.indexOf('=');
  if (at < 1) throw new UsageError(`Write --set as name=value, such as --set wall=2.`);
  return { name: s.slice(0, at).trim(), expr: s.slice(at + 1).trim() };
}

/** The document with a variant and overrides applied, every bound number settled. */
function configure(
  doc: SparrowDocument,
  variant: string | null,
  overrides: { name: string; expr: string }[],
  solver: SketchSolver,
): SparrowDocument {
  const bus = new CommandBus(doc);
  const list: Command[] = variant ? switchVariant(doc.part, variant) : [];
  for (const o of overrides) {
    if (!doc.part.variables?.some((v) => v.name === o.name))
      throw new UsageError(`There is no variable called ${o.name}.`);
    list.push({ type: 'variable.set', name: o.name, expr: o.expr });
  }
  if (!list.length) return doc;
  const after = bus.preview(list);
  return bus.preview([...list, ...settle(after, solver)]);
}

function problems(b: Built) {
  const out: { feature: string; message: string }[] = [];
  for (const f of b.doc.part.features) {
    const s = b.result.status.get(f.id);
    if (s?.state === 'error' || s?.state === 'skipped')
      out.push({ feature: f.name, message: s.message });
  }
  return out;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

function info(b: Built) {
  const { doc, result } = b;
  const values = evaluateVariables(doc.part.variables ?? []).values;
  const body = result.body?.measure;
  return {
    name: doc.name,
    units: doc.units,
    variant: b.variant ?? doc.part.variant ?? null,
    variants: (doc.part.variants ?? []).map((v) => ({ name: v.name, values: v.values })),
    variables: (doc.part.variables ?? []).map((v) => ({
      name: v.name,
      expr: v.expr,
      value: values?.get(v.name) ?? null,
    })),
    features: doc.part.features.map((f) => ({
      name: f.name,
      type: f.type,
      status: result.status.get(f.id)?.state ?? 'ok',
    })),
    body: body
      ? {
          volume: round(body.volume),
          size: body.bbox.max.map((x, i) => round(x - body.bbox.min[i]!)),
        }
      : null,
    problems: problems(b),
  };
}

function printInfo(r: ReturnType<typeof info>, io: Io) {
  io.out(`${r.name}${r.variant ? ` (${r.variant})` : ''}`);
  if (r.variables.length)
    io.out(`Variables: ${r.variables.map((v) => `${v.name} = ${v.value ?? v.expr}`).join(', ')}`);
  if (r.variants.length) io.out(`Variants: ${r.variants.map((v) => v.name).join(', ')}`);
  io.out(
    `Features: ${r.features.map((f) => (f.status === 'ok' ? f.name : `${f.name} (${f.status})`)).join(', ') || 'none'}`,
  );
  io.out(
    r.body
      ? `Body: ${r.body.size.join(' × ')} mm, ${round(r.body.volume / 1000)} cm³`
      : 'Body: none yet',
  );
  for (const p of r.problems) io.out(`Problem: ${p.feature}: ${p.message}`);
}

function outPath(
  file: string,
  b: Built,
  format: Format,
  out: string | undefined,
  many: boolean,
): string {
  const stem = basename(file, extname(file));
  const name = `${stem}${b.variant ? `-${b.variant.replace(/[^\w.-]+/g, '_')}` : ''}.${format}`;
  if (!out) return join(dirname(file), name);
  if (many) return join(out, name);
  return extname(out) ? out : `${out}.${format}`;
}

async function exportBody(rebuilder: Rebuilder, b: Built, format: Format, file: string) {
  const label = b.variant ? `${b.doc.name} (${b.variant})` : b.doc.name;
  if (!b.result.body) throw new UsageError(`${label} has no solid to export yet.`);
  const bad = problems(b)[0];
  if (bad)
    throw new UsageError(`${label}: ${bad.feature} fails to build. Fix it before exporting.`);
  const r = await rebuilder.export(b.result.body.shape, format === '3mf' ? 'stl' : format);
  const data = format === '3mf' ? stlTo3mf(r.data, b.doc.name) : r.data;
  await writeFile(file, data);
  return { file, bytes: data.byteLength };
}
