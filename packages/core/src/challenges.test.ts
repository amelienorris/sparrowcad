import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CHALLENGES,
  CommandBus,
  Rebuilder,
  SKILLS,
  addCircle,
  addPoint,
  challengeDone,
  challengeOpen,
  checkChallenge,
  createDocument,
  earn,
  emptyProgress,
  extrude,
  finish,
  rectangleSketch,
  sketch,
} from './index.js';

const byId = (id: string) => CHALLENGES.find((c) => c.id === id)!;

describe('challenges', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });

  it('have unique ids and open after real skills', () => {
    expect(new Set(CHALLENGES.map((c) => c.id)).size).toBe(CHALLENGES.length);
    const skills = new Set(SKILLS.map((s) => s.id));
    for (const c of CHALLENGES) for (const a of c.after) expect(skills.has(a)).toBe(true);
    expect(challengeOpen(emptyProgress(), byId('block'))).toBe(true);
    expect(challengeOpen(emptyProgress(), byId('tag'))).toBe(false);
    expect(challengeOpen(earn(emptyProgress(), ['extrude'], 'x').progress, byId('tag'))).toBe(true);
  });

  it('checks a block in any orientation, and says what is off', async () => {
    const bus = new CommandBus(createDocument('Block'));
    const s = rectangleSketch(bus.doc, 'XZ', 20, 10);
    bus.execute({ type: 'feature.add', feature: s });
    const ex = extrude(bus.doc, s, 40);
    bus.execute({ type: 'feature.add', feature: ex });
    const rebuilder = new Rebuilder(geometry);
    let r = await rebuilder.rebuild(bus.doc);
    expect(challengeDone(checkChallenge(byId('block'), bus.doc, r.status, r.body!.measure))).toBe(
      true,
    );
    // A solid block is not a key tag: no hole.
    const tag = checkChallenge(byId('tag'), bus.doc, r.status, r.body!.measure);
    expect(tag.map((g) => g.met)).toEqual([false, false]);
    expect(tag[0]!.text).toBe('Size 50 × 25 × 3 mm (now 40 × 20 × 10)');
    bus.execute({ type: 'feature.update', id: ex.id, params: { depth: 30 } });
    r = await rebuilder.rebuild(bus.doc);
    expect(challengeDone(checkChallenge(byId('block'), bus.doc, r.status, r.body!.measure))).toBe(
      false,
    );
  });

  it('checks a washer by its volume', async () => {
    const bus = new CommandBus(createDocument('Washer'));
    let s = sketch(bus.doc, 'XY');
    const c = addPoint(s.sketch, 0, 0);
    let sk = addCircle(c.sketch, c.ids[0]!, 10).sketch;
    sk = addCircle(sk, c.ids[0]!, 4).sketch;
    s = { ...s, sketch: sk };
    bus.execute({ type: 'feature.add', feature: s });
    bus.execute({ type: 'feature.add', feature: extrude(bus.doc, s, 2) });
    const r = await new Rebuilder(geometry).rebuild(bus.doc);
    const checks = checkChallenge(byId('washer'), bus.doc, r.status, r.body!.measure);
    expect(checks.map((g) => g.met)).toEqual([true, true]);
  });

  it('has nothing met before there is a solid', () => {
    const doc = createDocument('Empty');
    expect(challengeDone(checkChallenge(byId('block'), doc, new Map(), null))).toBe(false);
  });

  it('records a finished challenge once', () => {
    const p = finish(emptyProgress(), 'block', '2026-12-18');
    expect(p.challenges).toEqual({ block: '2026-12-18' });
    expect(finish(p, 'block', '2026-12-19')).toBe(p);
    // Earning skills keeps finished challenges.
    expect(earn(p, ['sketch'], 'x').progress.challenges).toEqual({ block: '2026-12-18' });
  });
});
