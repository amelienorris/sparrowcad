import type { Challenge, GoalCheck, RebuildResult, SparrowDocument } from '@sparrowcad/core';
import { describeFeature } from '../components/FeatureTree';

/**
 * What the tutor is told about the learner's work. Only the model's shape is
 * described: feature names and sizes, errors, the challenge. No file names,
 * no learner name, nothing from other parts.
 */
export interface TutorScene {
  doc: SparrowDocument;
  result: RebuildResult | null;
  challenge: Challenge | null;
  checks: GoalCheck[] | null;
  /** The sketch being edited, if any. */
  editing: string | null;
  /** Skill names already earned, for pitching the level. */
  earned: string[];
  experience: string | null;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export function describeScene(s: TutorScene): string {
  const lines: string[] = [];
  const part = s.doc.part;
  lines.push(`Experience: ${s.experience ?? 'not said'}.`);
  if (s.earned.length) lines.push(`Skills earned: ${s.earned.join(', ')}.`);
  if (s.doc.assembly) lines.push('They are in an assembly.');
  if (s.editing) lines.push(`They are editing the sketch "${s.editing}".`);
  if (part.features.length === 0) lines.push('The part is empty.');
  else {
    lines.push('Feature history, in order:');
    part.features.forEach((f, i) => {
      const st = s.result?.doc === s.doc ? s.result.status.get(f.id) : undefined;
      let note = '';
      if (f.suppressed) note = ' (turned off)';
      else if (st?.state === 'error')
        note = ` (ERROR: ${st.message}${st.hint ? ` Hint shown: ${st.hint}` : ''})`;
      else if (st?.state === 'skipped') note = ` (waiting: ${st.message})`;
      else if (st?.state === 'rolledBack') note = ' (after the rollback bar)';
      lines.push(`${i + 1}. ${f.name}: ${describeFeature(f)}${note}`);
    });
  }
  const vars = Object.entries(part.variables ?? {});
  if (vars.length) lines.push(`Variables: ${vars.map(([k, v]) => `${k} = ${v}`).join(', ')}.`);
  const m = s.result?.doc === s.doc ? s.result.body?.measure : undefined;
  if (m) {
    const size = [0, 1, 2].map((i) => r1(m.bbox.max[i]! - m.bbox.min[i]!));
    lines.push(`Body: ${size.join(' × ')} mm, ${r1(m.volume / 1000)} cm³.`);
  }
  if (s.challenge) {
    lines.push(`Challenge: ${s.challenge.name}. ${s.challenge.brief}`);
    for (const c of s.checks ?? []) lines.push(`- ${c.met ? 'done' : 'not yet'}: ${c.text}`);
  }
  return lines.join('\n');
}

/** Places in the app the tutor may point at, by data-ui-id. */
export const POINTABLE: Record<string, string> = {
  'toolbar.sketch': 'Sketch tool',
  'toolbar.extrude': 'Extrude tool',
  'toolbar.cut': 'Cut tool',
  'toolbar.revolve': 'Revolve tool',
  'toolbar.fillet': 'Fillet tool',
  'toolbar.chamfer': 'Chamfer tool',
  'toolbar.shell': 'Shell tool',
  'toolbar.hole': 'Hole tool',
  'toolbar.pattern': 'Pattern tool',
  'toolbar.mirror': 'Mirror tool',
  'sketch.tool.line': 'Line (in a sketch)',
  'sketch.tool.rect': 'Rectangle (in a sketch)',
  'sketch.tool.circle': 'Circle (in a sketch)',
  'sketch.tool.napkin': 'Draw by hand (in a sketch)',
  'sketch.done': 'Finish sketch',
  'properties.fixit': 'Fix it for me (on a broken feature)',
  'variables.add': 'Add a variable',
  'header.undo': 'Undo',
  'header.skills': 'Skills and challenges',
  'header.export': 'Export menu',
  'header.palette': 'Command palette (Ctrl+K)',
};

export type ReplyPart = { text: string } | { show: string; label: string };

/** Splits a reply into text and [[show:ui.id|label]] pointers to real places. */
export function parseReply(reply: string): ReplyPart[] {
  const parts: ReplyPart[] = [];
  const re = /\[\[show:([a-z0-9.:_-]+)\|([^\]]{1,40})\]\]/gi;
  let at = 0;
  for (const m of reply.matchAll(re)) {
    if (m.index > at) parts.push({ text: reply.slice(at, m.index) });
    if (POINTABLE[m[1]!]) parts.push({ show: m[1]!, label: m[2]! });
    else parts.push({ text: m[2]! });
    at = m.index + m[0].length;
  }
  if (at < reply.length) parts.push({ text: reply.slice(at) });
  return parts;
}

export const TUTOR_SYSTEM = `You are the tutor inside SparrowCAD, a parametric CAD app for learners (many are teenagers new to CAD).

How to help:
- Coach, don't do the work. Give the next step or a hint, ask a question back when it helps them think. Only give a full answer when they ask for it outright or are stuck after a hint.
- Be short: 1 to 4 sentences, plain words, no headings. Explain a CAD word the first time you use it.
- Base everything on the model description you are given. If you can't tell, say what you'd need to know.
- To point at a button, write [[show:ID|short label]] using an ID from this list, and only these:
${Object.entries(POINTABLE)
  .map(([id, what]) => `  ${id}: ${what}`)
  .join('\n')}
- SparrowCAD basics: a part is a history of features (sketch, extrude, cut, revolve, fillet, chamfer, shell, hole, pattern, mirror). Sketches sit on a plane (Top, Front, Right) or a face. Changing a feature rebuilds everything after it. Ctrl+Z undoes. Ctrl+K opens the command palette. Red features have errors; "Fix it for me" tries repairs.
- Stay on CAD, design and making things. Politely steer other topics back.`;
