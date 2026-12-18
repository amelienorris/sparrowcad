import type { Command } from './commands.js';
import { applyCommand } from './commands.js';
import {
  usesEdges,
  type Feature,
  type Id,
  type SketchFeature,
  type SparrowDocument,
} from './model.js';
import type { RebuildResult, Rebuilder } from './rebuild.js';
import { ORIGIN, constraintRefs, type Sketch, type SketchId } from './sketch/model.js';

/**
 * "Fix my model": repairs for the first broken feature, each one tried on a
 * copy of the document first. Only repairs that make the feature build are
 * offered, so a click never trades one error for the same error.
 */
export interface Repair {
  /** The feature that is broken. */
  feature: Id;
  /** Short button text, for example "Use 2 mm radius". */
  label: string;
  /** The commands to run, as one undo step. */
  commands: Command[];
  /** True when the whole part then builds; false when a later feature still fails. */
  clean: boolean;
}

interface Candidate {
  label: string;
  commands: Command[];
  /** Offered only when nothing else works. */
  lastResort?: true;
}

/** Rounds to a value people would type: 2 significant figures, at least 0.1. */
export function tidy(v: number): number {
  if (v <= 0) return 0;
  const p = 10 ** (Math.floor(Math.log10(v)) - 1);
  return Math.max(0.1, Number((Math.round(v / p) * p).toPrecision(2)));
}

/** Sets one setting, unlinking it first if it follows an expression. */
function set(f: Feature, key: string, value: unknown): Command[] {
  const out: Command[] = [];
  if (f.bindings?.[key] !== undefined)
    out.push({ type: 'feature.bind', id: f.id, key, expr: null });
  out.push({ type: 'feature.update', id: f.id, params: { [key]: value } });
  return out;
}

const smaller = (v: number) =>
  [...new Set([0.75, 0.5, 0.25, 0.1].map((k) => tidy(v * k)))].filter((x) => x > 0 && x < v);

/**
 * Joins the loose ends of an outline: each end used by only one line or arc
 * is merged with the nearest other loose end, closest pairs first.
 */
export function closeGaps(sketch: Sketch): { sketch: Sketch; joined: number } | null {
  const pos = new Map<SketchId, [number, number]>();
  for (const g of sketch.geometry) if (g.kind === 'point') pos.set(g.id, [g.x, g.y]);
  const uses = new Map<SketchId, number>();
  const bump = (id: SketchId) => uses.set(id, (uses.get(id) ?? 0) + 1);
  for (const g of sketch.geometry) {
    if (g.kind === 'line' && !g.construction) (bump(g.a), bump(g.b));
    if (g.kind === 'arc' && !g.construction) (bump(g.start), bump(g.end));
  }
  // Points already held together by a coincident constraint count as one end.
  const joinedBy = new Map<SketchId, SketchId>();
  for (const c of sketch.constraints)
    if (c.kind === 'coincident') (joinedBy.set(c.a, c.b), joinedBy.set(c.b, c.a));
  const loose = [...uses]
    .filter(([id, n]) => n === 1 && !(joinedBy.has(id) && uses.get(joinedBy.get(id)!) === 1))
    .map(([id]) => id)
    .filter((id) => pos.has(id));
  if (loose.length < 2) return null;
  const xs = [...pos.values()];
  const span = Math.max(
    1,
    Math.max(...xs.map((p) => p[0])) - Math.min(...xs.map((p) => p[0])),
    Math.max(...xs.map((p) => p[1])) - Math.min(...xs.map((p) => p[1])),
  );
  const pairs: [number, SketchId, SketchId][] = [];
  for (let i = 0; i < loose.length; i++)
    for (let j = i + 1; j < loose.length; j++) {
      const a = pos.get(loose[i]!)!;
      const b = pos.get(loose[j]!)!;
      pairs.push([Math.hypot(a[0] - b[0], a[1] - b[1]), loose[i]!, loose[j]!]);
    }
  pairs.sort((p, q) => p[0] - q[0]);
  const into = new Map<SketchId, SketchId>();
  for (const [d, a, b] of pairs) {
    // Only small gaps: a fifth of the sketch is already a big guess.
    if (d > span * 0.2) break;
    if (into.has(a) || into.has(b) || [...into.values()].some((v) => v === a || v === b)) continue;
    into.set(b, a);
  }
  if (!into.size) return null;
  const r = (id: SketchId) => into.get(id) ?? id;
  const geometry = sketch.geometry
    .filter((g) => !(g.kind === 'point' && into.has(g.id)))
    .map((g) =>
      g.kind === 'line'
        ? { ...g, a: r(g.a), b: r(g.b) }
        : g.kind === 'arc'
          ? { ...g, center: r(g.center), start: r(g.start), end: r(g.end) }
          : g.kind === 'circle'
            ? { ...g, center: r(g.center) }
            : g,
    )
    .filter((g) => !(g.kind === 'line' && g.a === g.b));
  const ids = new Set(geometry.map((g) => g.id));
  const constraints = sketch.constraints
    .map((c) => {
      const m = { ...c } as Record<string, unknown>;
      for (const k of ['a', 'b', 'point'] as const)
        if (typeof m[k] === 'string') m[k] = r(m[k] as string);
      return m as unknown as typeof c;
    })
    .filter((c) =>
      c.kind === 'coincident'
        ? c.a !== c.b
        : constraintRefs(c).every((id) => ids.has(id) || id === ORIGIN),
    );
  return { sketch: { geometry, constraints }, joined: into.size };
}

function candidates(
  doc: SparrowDocument,
  f: Feature,
  result: RebuildResult,
  edges: readonly string[],
): Candidate[] {
  const out: Candidate[] = [];
  const st = result.status.get(f.id);
  // The rebuilder's own suggestion comes first when it has one.
  if (st?.state === 'error' && st.fix)
    out.push({
      label: st.fix.label,
      commands: [{ type: 'feature.update', id: f.id, params: st.fix.params }],
    });
  // Then leaving out the edges it blamed, at the size asked for.
  if (st?.state === 'error' && st.edges?.length && usesEdges(f)) {
    const bad = new Set(st.edges);
    const names = (f.edges.kind === 'names' ? f.edges.names : edges).filter((n) => !bad.has(n));
    if (names.length)
      out.push({
        label: `Leave out ${bad.size === 1 ? 'that edge' : `those ${bad.size} edges`}`,
        commands: [
          { type: 'feature.update', id: f.id, params: { edges: { kind: 'names', names } } },
        ],
      });
  }
  const sketchOf = (id: Id) =>
    doc.part.features.find((x): x is SketchFeature => x.id === id && x.type === 'sketch');
  const gaps = (id: Id) => {
    const s = sketchOf(id);
    const closed = s && closeGaps(s.sketch);
    if (s && closed)
      out.push({
        label: `Close ${closed.joined === 1 ? 'the gap' : `${closed.joined} gaps`} in ${s.name}`,
        commands: [{ type: 'sketch.set', id: s.id, sketch: closed.sketch }],
      });
  };
  switch (f.type) {
    case 'fillet':
      for (const v of smaller(f.radius))
        out.push({ label: `Use ${v} mm`, commands: set(f, 'radius', v) });
      break;
    case 'chamfer':
      for (const v of smaller(f.distance))
        out.push({ label: `Use ${v} mm`, commands: set(f, 'distance', v) });
      break;
    case 'shell':
      for (const v of smaller(f.thickness))
        out.push({ label: `Use ${v} mm`, commands: set(f, 'thickness', v) });
      break;
    case 'draft':
      for (const v of smaller(Math.abs(f.angle)))
        out.push({
          label: `Tilt ${v}°`,
          commands: set(f, 'angle', Math.sign(f.angle) * v),
        });
      break;
    case 'extrude':
    case 'cut':
      gaps(f.sketch);
      for (const d of ['reverse', 'one', 'symmetric'] as const)
        if (d !== f.direction)
          out.push({
            label: d === 'reverse' ? 'Flip direction' : d === 'one' ? 'Go one way' : 'Go both ways',
            commands: set(f, 'direction', d),
          });
      if (f.type === 'cut')
        out.push({
          label: `Cut ${tidy(f.depth * 2)} mm deep`,
          commands: set(f, 'depth', tidy(f.depth * 2)),
        });
      break;
    case 'revolve':
      gaps(f.sketch);
      break;
    case 'hole':
      out.push({ label: 'Flip side', commands: set(f, 'flip', !f.flip) });
      if (!f.through)
        out.push({ label: 'Go all the way through', commands: set(f, 'through', true) });
      for (const v of smaller(f.diameter))
        out.push({ label: `Use ⌀${v} mm`, commands: set(f, 'diameter', v) });
      if (f.kind === 'counterbore')
        for (const v of smaller(f.counterbore.depth))
          out.push({
            label: `Counterbore ${v} mm deep`,
            commands: [
              {
                type: 'feature.update',
                id: f.id,
                params: { counterbore: { ...f.counterbore, depth: v } },
              },
            ],
          });
      break;
    case 'pattern':
      if (f.count > 2)
        out.push({ label: `Make ${f.count - 1} in all`, commands: set(f, 'count', f.count - 1) });
      if (f.kind === 'linear')
        out.push({
          label: `Space them ${tidy(f.spacing * 1.5)} mm apart`,
          commands: set(f, 'spacing', tidy(f.spacing * 1.5)),
        });
      for (const id of f.features) {
        const seed = doc.part.features.find((x) => x.id === id);
        if (seed?.suppressed)
          out.push({
            label: `Turn ${seed.name} back on`,
            commands: [{ type: 'feature.suppress', id, suppressed: false }],
          });
      }
      break;
    default:
      break;
  }
  // Last resort, always possible: switch it off and keep the rest.
  out.push({
    label: `Turn off ${f.name}`,
    commands: [{ type: 'feature.suppress', id: f.id, suppressed: true }],
    lastResort: true,
  });
  return out;
}

/**
 * Up to `max` repairs for the first broken feature, best first. Each is
 * checked with a real rebuild. Empty when nothing is broken.
 */
export async function findRepairs(
  doc: SparrowDocument,
  rebuilder: Rebuilder,
  result: RebuildResult,
  max = 3,
): Promise<Repair[]> {
  const f = result.failed && doc.part.features.find((x) => x.id === result.failed);
  if (!f) return [];
  const found: Repair[] = [];
  const seen = new Set<string>();
  const st = result.status.get(f.id);
  const before = result.before.get(f.id);
  const edges =
    st?.state === 'error' && st.edges?.length && before
      ? (await rebuilder.mesh(before)).edgeNames
      : [];
  for (const c of candidates(doc, f, result, edges)) {
    if (c.lastResort && found.length) break;
    const key = JSON.stringify(c.commands);
    if (seen.has(key) || seen.has(c.label)) continue;
    seen.add(key).add(c.label);
    let trial = doc;
    try {
      for (const cmd of c.commands) trial = applyCommand(trial, cmd).doc;
    } catch {
      continue;
    }
    const r = await rebuilder.rebuild(trial);
    const st = r.status.get(f.id)?.state;
    if (st !== 'ok' && !(c.lastResort && st === 'suppressed')) continue;
    found.push({ feature: f.id, label: c.label, commands: c.commands, clean: r.failed === null });
    if (found.length >= max) break;
  }
  // Repairs that fix the whole part first; otherwise keep the order tried.
  return found.sort((a, b) => Number(b.clean) - Number(a.clean));
}
