import { describe, expect, it } from 'vitest';
import {
  CommandBus,
  SKILLS,
  createDocument,
  earn,
  emptyProgress,
  extrude,
  fillet,
  isOpen,
  nextSkills,
  rectangleSketch,
  skill,
  skillsShown,
  type FeatureStatus,
} from './index.js';

describe('skill tree', () => {
  it('is a tree: every skill comes after skills in earlier columns', () => {
    const ids = new Set(SKILLS.map((s) => s.id));
    expect(ids.size).toBe(SKILLS.length);
    for (const s of SKILLS)
      for (const a of s.after) {
        expect(ids.has(a)).toBe(true);
        expect(skill(a).tier).toBeLessThan(s.tier);
      }
  });

  it('reads skills from the part, counting only features that build', () => {
    const bus = new CommandBus(createDocument('Block'));
    const s = rectangleSketch(bus.doc, 'XY', 40, 20);
    bus.execute({ type: 'feature.add', feature: s });
    const ex = extrude(bus.doc, s, 10);
    bus.execute({ type: 'feature.add', feature: ex });
    const f = fillet(bus.doc, 30);
    bus.execute({ type: 'feature.add', feature: f });
    expect([...skillsShown(bus.doc)].sort()).toEqual(['dimension', 'extrude', 'fillet', 'sketch']);
    const status = new Map<string, FeatureStatus>([
      [s.id, { state: 'ok' }],
      [ex.id, { state: 'ok' }],
      [f.id, { state: 'error', message: 'too big' }],
    ]);
    expect(skillsShown(bus.doc, status).has('fillet')).toBe(false);
    bus.execute({ type: 'feature.suppress', id: f.id, suppressed: true });
    expect(skillsShown(bus.doc).has('fillet')).toBe(false);
  });

  it('earns the path to an advanced skill, once', () => {
    const { progress, fresh } = earn(emptyProgress(), ['shell'], '2026-12-18');
    expect(fresh).toEqual(['shell', 'fillet', 'extrude', 'sketch']);
    expect(isOpen(progress, skill('draft'))).toBe(true);
    const again = earn(progress, ['shell', 'extrude'], '2026-12-19');
    expect(again.fresh).toEqual([]);
    expect(again.progress).toBe(progress);
  });

  it('suggests what is open next', () => {
    expect(nextSkills(emptyProgress()).map((s) => s.id)).toEqual(['sketch']);
    const { progress } = earn(emptyProgress(), ['sketch'], '2026-12-18');
    expect(nextSkills(progress).map((s) => s.id)).toEqual(['dimension', 'extrude']);
  });
});
