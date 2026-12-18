import type { FeatureStatus } from './rebuild.js';
import {
  activeFeatures,
  type Feature,
  type FeatureType,
  type Id,
  type SparrowDocument,
} from './model.js';
import { isDimension } from './sketch/model.js';
import { sketchRegions } from './sketch/profile.js';

/**
 * The skill tree. Skills are earned by doing, found in the part itself (a
 * fillet that builds earns Fillet) or from a few app events (exporting).
 * Progress lives on the learner's device only.
 */
export type SkillId =
  | 'sketch'
  | 'dimension'
  | 'extrude'
  | 'cut'
  | 'revolve'
  | 'fillet'
  | 'chamfer'
  | 'hole'
  | 'pattern'
  | 'mirror'
  | 'shell'
  | 'variables'
  | 'export'
  | 'loft'
  | 'sweep'
  | 'draft'
  | 'thread'
  | 'assembly'
  | 'drawing'
  | 'fix';

/** Things the app reports, because the document alone cannot show them. */
export type SkillEvent = 'export' | 'drawing' | 'fix';

export interface Skill {
  id: SkillId;
  name: string;
  /** One line: what you can make with it. */
  blurb: string;
  /** Skills to earn first. Any one of them unlocks this skill. */
  after: SkillId[];
  /** Column in the tree, from 0. */
  tier: number;
  /** The feature that earns it, when there is one. */
  feature?: FeatureType;
  /** Where to find it, for skills without a feature of their own. */
  how?: string;
}

export const SKILLS: readonly Skill[] = [
  {
    id: 'sketch',
    name: 'Sketch',
    blurb: 'Draw a closed outline.',
    after: [],
    tier: 0,
    feature: 'sketch',
  },
  {
    id: 'dimension',
    name: 'Dimensions',
    blurb: 'Set exact sizes in a sketch.',
    after: ['sketch'],
    tier: 1,
    how: 'Add a size to a sketch line.',
  },
  {
    id: 'extrude',
    name: 'Extrude',
    blurb: 'Pull an outline into a solid.',
    after: ['sketch'],
    tier: 1,
    feature: 'extrude',
  },
  {
    id: 'cut',
    name: 'Cut',
    blurb: 'Take material away.',
    after: ['extrude'],
    tier: 2,
    feature: 'cut',
  },
  {
    id: 'hole',
    name: 'Hole',
    blurb: 'Drill holes for screws.',
    after: ['extrude'],
    tier: 2,
    feature: 'hole',
  },
  {
    id: 'fillet',
    name: 'Fillet',
    blurb: 'Round sharp edges.',
    after: ['extrude'],
    tier: 2,
    feature: 'fillet',
  },
  {
    id: 'chamfer',
    name: 'Chamfer',
    blurb: 'Bevel sharp edges.',
    after: ['extrude'],
    tier: 2,
    feature: 'chamfer',
  },
  {
    id: 'revolve',
    name: 'Revolve',
    blurb: 'Turn an outline into round parts.',
    after: ['extrude'],
    tier: 2,
    feature: 'revolve',
  },
  {
    id: 'pattern',
    name: 'Pattern',
    blurb: 'Repeat features in a row or circle.',
    after: ['cut', 'hole'],
    tier: 3,
    feature: 'pattern',
  },
  {
    id: 'mirror',
    name: 'Mirror',
    blurb: 'Copy features across a line.',
    after: ['cut', 'hole'],
    tier: 3,
    feature: 'mirror',
  },
  {
    id: 'shell',
    name: 'Shell',
    blurb: 'Hollow a part into a box or cup.',
    after: ['fillet', 'chamfer'],
    tier: 3,
    feature: 'shell',
  },
  {
    id: 'variables',
    name: 'Variables',
    blurb: 'Drive sizes from named values.',
    after: ['dimension'],
    tier: 3,
    how: 'Link a size to a variable.',
  },
  {
    id: 'export',
    name: 'Export',
    blurb: 'Send a part to a printer or another app.',
    after: ['extrude'],
    tier: 3,
    how: 'Export → STL, 3MF or STEP.',
  },
  {
    id: 'loft',
    name: 'Loft',
    blurb: 'Blend between outlines.',
    after: ['revolve'],
    tier: 4,
    feature: 'loft',
  },
  {
    id: 'sweep',
    name: 'Sweep',
    blurb: 'Run an outline along a path.',
    after: ['revolve'],
    tier: 4,
    feature: 'sweep',
  },
  {
    id: 'draft',
    name: 'Draft',
    blurb: 'Tilt faces so moulds release.',
    after: ['shell'],
    tier: 4,
    feature: 'draft',
  },
  {
    id: 'thread',
    name: 'Thread',
    blurb: 'Cut real screw threads.',
    after: ['hole'],
    tier: 4,
    feature: 'thread',
  },
  {
    id: 'assembly',
    name: 'Assembly',
    blurb: 'Fit parts together with mates.',
    after: ['export'],
    tier: 4,
    how: 'Palette → Make an assembly.',
  },
  {
    id: 'drawing',
    name: 'Drawing',
    blurb: 'Make a 2D drawing to share.',
    after: ['export'],
    tier: 4,
    how: 'Export → Drawing.',
  },
  {
    id: 'fix',
    name: 'Fix it',
    blurb: 'Repair a broken feature.',
    after: ['extrude'],
    tier: 4,
    how: 'Use Fix it for me on a red feature.',
  },
];

export const skill = (id: SkillId) => SKILLS.find((s) => s.id === id)!;

/** What a document shows the learner can do. Features must build. */
export function skillsShown(
  doc: SparrowDocument,
  status?: ReadonlyMap<Id, FeatureStatus>,
): Set<SkillId> {
  const out = new Set<SkillId>();
  if (doc.assembly?.mates.length) out.add('assembly');
  const builds = (f: Feature) => !f.suppressed && (!status || status.get(f.id)?.state === 'ok');
  const features = activeFeatures(doc.part).filter(builds);
  for (const f of features) {
    if (f.type === 'sketch') {
      if (f.sketch.constraints.some(isDimension)) out.add('dimension');
      if (sketchRegions(f.sketch, f.plane).regions.length) out.add('sketch');
      continue;
    }
    const s = SKILLS.find((k) => k.feature === f.type);
    if (s) out.add(s.id);
  }
  const bound = doc.part.features.some((f) => Object.keys(f.bindings ?? {}).length);
  if (doc.part.variables?.length && bound) out.add('variables');
  return out;
}

export interface SkillProgress {
  /** When each skill was earned, as an ISO date. */
  earned: Partial<Record<SkillId, string>>;
  /** When each challenge was finished, by challenge id. */
  challenges?: Record<string, string>;
}

export const emptyProgress = (): SkillProgress => ({ earned: {} });

/** A skill can be earned once any skill before it is, or right away at the root. */
export function isOpen(p: SkillProgress, s: Skill): boolean {
  return !s.after.length || s.after.some((a) => p.earned[a]);
}

/**
 * Records skills. Doing something advanced also earns the path to it, so
 * someone who already knows CAD is never told to go back and sketch.
 */
export function earn(
  p: SkillProgress,
  ids: Iterable<SkillId>,
  when: string,
): { progress: SkillProgress; fresh: SkillId[] } {
  const earned = { ...p.earned };
  const fresh: SkillId[] = [];
  const add = (id: SkillId) => {
    if (earned[id]) return;
    earned[id] = when;
    fresh.push(id);
    const s = skill(id);
    if (s.after.length && !s.after.some((a) => earned[a])) add(s.after[0]!);
  };
  for (const id of ids) add(id);
  return { progress: fresh.length ? { ...p, earned } : p, fresh };
}

/** Records a finished challenge. Unchanged when it was already done. */
export function finish(p: SkillProgress, id: string, when: string): SkillProgress {
  return p.challenges?.[id] ? p : { ...p, challenges: { ...p.challenges, [id]: when } };
}

/** Open skills not yet earned, lowest tier first: what to try next. */
export function nextSkills(p: SkillProgress): Skill[] {
  return SKILLS.filter((s) => !p.earned[s.id] && isOpen(p, s));
}
