import {
  CHALLENGES,
  challengeDone,
  checkChallenge,
  type Challenge,
  type GoalCheck,
} from './challenges.js';
import type { SparrowDocument } from './model.js';
import type { Rebuilder } from './rebuild.js';

/**
 * Classroom mode, with no accounts and no server. A teacher makes a class
 * pack (which challenges, in what order) and shares it as a link or file.
 * Students hand in their .spcad files however the school already does; the
 * teacher marks them on their own machine against the pack's challenges.
 */
export interface ClassPack {
  format: 'sparrowcad-class';
  version: 1;
  /** The class, as students see it: "Year 9 Design, spring". */
  name: string;
  /** Challenge ids, in the order students should do them. */
  challenges: string[];
}

export class ClassPackError extends Error {}

export function createClassPack(name: string, challenges: string[]): ClassPack {
  return checkClassPack({ format: 'sparrowcad-class', version: 1, name, challenges });
}

/** Checks a pack read from a link or file; unknown challenges are dropped. */
export function checkClassPack(raw: unknown): ClassPack {
  const p = raw as Partial<ClassPack>;
  if (!p || typeof p !== 'object' || p.format !== 'sparrowcad-class')
    throw new ClassPackError('This is not a class pack.');
  if (typeof p.version !== 'number' || p.version > 1)
    throw new ClassPackError('This class was made by a newer SparrowCAD. Update to join it.');
  const name = typeof p.name === 'string' ? p.name.trim().slice(0, 80) : '';
  if (!name) throw new ClassPackError('The class needs a name.');
  const known = new Set(CHALLENGES.map((c) => c.id));
  const challenges = [...new Set(Array.isArray(p.challenges) ? p.challenges : [])].filter(
    (id): id is string => typeof id === 'string' && known.has(id),
  );
  if (!challenges.length) throw new ClassPackError('Pick at least one challenge.');
  return { format: 'sparrowcad-class', version: 1, name, challenges };
}

export const packChallenges = (p: ClassPack): Challenge[] =>
  p.challenges.map((id) => CHALLENGES.find((c) => c.id === id)!);

export interface Mark {
  /** The file it came from. */
  file: string;
  /** The part's own name. */
  part: string;
  checks: GoalCheck[];
  done: boolean;
  /** Features that failed to build, by name. */
  broken: string[];
}

/** Marks one handed-in part against a challenge, rebuilding it here. */
export async function markWork(
  file: string,
  doc: SparrowDocument,
  challenge: Challenge,
  rebuilder: Rebuilder,
): Promise<Mark> {
  const r = await rebuilder.rebuild(doc);
  const checks = checkChallenge(challenge, doc, r.status, r.body?.measure ?? null);
  const broken = doc.part.features
    .filter((f) => r.status.get(f.id)?.state === 'error')
    .map((f) => f.name);
  return { file, part: doc.name, checks, done: challengeDone(checks), broken };
}

/** A spreadsheet of marks: one row per file, one column per goal. */
export function marksToCsv(challenge: Challenge, marks: Mark[]): string {
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const goals = marks[0]?.checks.map((c) => c.text.replace(/ \(now .*\)$/, '')) ?? [];
  const rows = [
    ['File', 'Part', 'Done', ...goals, 'Broken features'],
    ...marks.map((m) => [
      m.file,
      m.part,
      m.done ? 'yes' : 'no',
      ...m.checks.map((c) => (c.met ? 'yes' : 'no')),
      m.broken.join('; '),
    ]),
  ];
  return `${challenge.name}\n` + rows.map((r) => r.map(cell).join(',')).join('\n') + '\n';
}
