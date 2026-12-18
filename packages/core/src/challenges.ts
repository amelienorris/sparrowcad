import type { MeasureResult } from '@sparrowcad/protocol';
import type { FeatureType, Id, SparrowDocument } from './model.js';
import type { FeatureStatus } from './rebuild.js';
import type { SkillId, SkillProgress } from './skills.js';

/**
 * Challenges: small parts to make, checked live against the real geometry.
 * A goal is met by what the part is, not by which buttons were pressed, except
 * where a challenge is about practising one feature.
 */
export type Goal =
  /** Overall size in mm, in any orientation. */
  | { kind: 'size'; size: [number, number, number]; tol?: number }
  /** mm³, within a fraction. */
  | { kind: 'volume'; value: number; tol?: number }
  /** Less material than a solid block of the overall size: it has holes or pockets. */
  | { kind: 'hollow' }
  /** At least `count` features of a type that build. */
  | { kind: 'uses'; feature: FeatureType; count?: number };

export interface Challenge {
  id: string;
  name: string;
  /** What to make, in a sentence. */
  brief: string;
  /** Opens once any of these skills is earned. Empty: open from the start. */
  after: SkillId[];
  goals: Goal[];
}

const ring = (outer: number, inner: number, h: number) =>
  (Math.PI * (outer * outer - inner * inner) * h) / 4;

export const CHALLENGES: readonly Challenge[] = [
  {
    id: 'block',
    name: 'First block',
    brief: 'Make a block 40 × 20 × 10 mm.',
    after: [],
    goals: [{ kind: 'size', size: [40, 20, 10] }],
  },
  {
    id: 'tag',
    name: 'Key tag',
    brief: 'A 50 × 25 × 3 mm tag with a hole for a key ring.',
    after: ['extrude'],
    goals: [{ kind: 'size', size: [50, 25, 3] }, { kind: 'hollow' }],
  },
  {
    id: 'washer',
    name: 'Washer',
    brief: 'A washer: 20 mm across, an 8 mm hole, 2 mm thick.',
    after: ['extrude'],
    goals: [
      { kind: 'size', size: [20, 20, 2] },
      { kind: 'volume', value: ring(20, 8, 2) },
    ],
  },
  {
    id: 'coaster',
    name: 'Soft coaster',
    brief: 'A 90 × 90 × 5 mm coaster with rounded edges.',
    after: ['extrude'],
    goals: [
      { kind: 'size', size: [90, 90, 5] },
      { kind: 'uses', feature: 'fillet' },
    ],
  },
  {
    id: 'peg',
    name: 'Turned peg',
    brief: 'Revolve a peg 12 mm across and 30 mm long.',
    after: ['revolve', 'extrude'],
    goals: [
      { kind: 'size', size: [12, 12, 30] },
      { kind: 'uses', feature: 'revolve' },
    ],
  },
  {
    id: 'rail',
    name: 'Mounting rail',
    brief: 'A 100 × 20 × 5 mm rail with a row of at least 4 holes, made with a pattern.',
    after: ['hole', 'cut'],
    goals: [
      { kind: 'size', size: [100, 20, 5] },
      { kind: 'hollow' },
      { kind: 'uses', feature: 'pattern' },
    ],
  },
  {
    id: 'cup',
    name: 'Pencil cup',
    brief: 'A cup 70 × 70 × 100 mm, hollowed with Shell.',
    after: ['fillet', 'chamfer', 'shell'],
    goals: [
      { kind: 'size', size: [70, 70, 100] },
      { kind: 'hollow' },
      { kind: 'uses', feature: 'shell' },
    ],
  },
  {
    id: 'bolt',
    name: 'Bolt',
    brief: 'A threaded rod 10 mm across and 40 mm long.',
    after: ['thread', 'hole'],
    goals: [
      { kind: 'size', size: [10, 10, 40], tol: 1 },
      { kind: 'uses', feature: 'thread' },
    ],
  },
];

export interface GoalCheck {
  goal: Goal;
  met: boolean;
  /** The goal in words, with the part's current value when it helps. */
  text: string;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

/** Checks each goal against the part as it is now. */
export function checkChallenge(
  c: Challenge,
  doc: SparrowDocument,
  status: ReadonlyMap<Id, FeatureStatus>,
  measure: MeasureResult | null,
): GoalCheck[] {
  const dims = measure
    ? [0, 1, 2].map((i) => measure.bbox.max[i]! - measure.bbox.min[i]!).sort((a, b) => b - a)
    : null;
  return c.goals.map((goal): GoalCheck => {
    switch (goal.kind) {
      case 'size': {
        const want = [...goal.size].sort((a, b) => b - a);
        const tol = goal.tol ?? 0.5;
        const met = !!dims && want.every((w, i) => Math.abs(dims[i]! - w) <= tol);
        const now = dims ? ` (now ${dims.map(r1).join(' × ')})` : '';
        return { goal, met, text: `Size ${goal.size.join(' × ')} mm${met ? '' : now}` };
      }
      case 'volume': {
        const tol = goal.tol ?? 0.02;
        const v = measure?.volume ?? 0;
        const met = Math.abs(v - goal.value) <= goal.value * tol;
        return {
          goal,
          met,
          text: `Volume ${Math.round(goal.value)} mm³${met || !measure ? '' : ` (now ${Math.round(v)})`}`,
        };
      }
      case 'hollow': {
        const full = dims ? dims[0]! * dims[1]! * dims[2]! : 0;
        const met = !!measure && full > 0 && measure.volume < full * 0.99;
        return { goal, met, text: 'Has a hole or pocket' };
      }
      case 'uses': {
        const n = doc.part.features.filter(
          (f) => f.type === goal.feature && !f.suppressed && status.get(f.id)?.state === 'ok',
        ).length;
        const count = goal.count ?? 1;
        const name = goal.feature[0]!.toUpperCase() + goal.feature.slice(1);
        return {
          goal,
          met: n >= count,
          text: count > 1 ? `Uses ${count} × ${name}` : `Uses ${name}`,
        };
      }
    }
  });
}

export const challengeDone = (checks: GoalCheck[]) =>
  checks.length > 0 && checks.every((c) => c.met);

export function challengeOpen(p: SkillProgress, c: Challenge): boolean {
  return !c.after.length || c.after.some((a) => p.earned[a]);
}
