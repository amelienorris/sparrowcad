import { describe, expect, it } from 'vitest';
import {
  CommandBus,
  addCircle,
  addPoint,
  createDocument,
  intentsFor,
  rectangleSketch,
  sketch,
  type ExtrudeFeature,
  type FilletFeature,
} from './index.js';

const circleSketch = (doc: ReturnType<typeof createDocument>, r: number) => {
  const s = sketch(doc);
  const c = addPoint(s.sketch, 0, 0);
  return { ...s, sketch: addCircle(c.sketch, c.ids[0]!, r).sketch };
};

describe('intent cards', () => {
  it('offers block, plate and soft-edged block sized from a rectangle', () => {
    const bus = new CommandBus(createDocument());
    const s = rectangleSketch(bus.doc, 'XY', 40, 20);
    bus.execute({ type: 'feature.add', feature: s });
    const cards = intentsFor(bus.doc, s.id);
    expect(cards.map((c) => c.id)).toEqual(['block', 'plate', 'soft']);
    expect(cards[0]!.blurb).toBe('40 mm × 20 mm × 10 mm');
    expect(cards[1]!.blurb).toBe('40 mm × 20 mm × 2 mm');
    // Picking one is a single undo step.
    bus.execute(cards[2]!.commands, { label: 'Make Soft-edged block' });
    const [, e, f] = bus.doc.part.features as [unknown, ExtrudeFeature, FilletFeature];
    expect(e.depth).toBe(10);
    expect(f.type).toBe('fillet');
    expect(f.radius).toBe(2);
    bus.undo();
    expect(bus.doc.part.features).toHaveLength(1);
    // Once something builds on the sketch, it has no cards.
    bus.execute(cards[0]!.commands);
    expect(intentsFor(bus.doc, s.id)).toEqual([]);
  });

  it('offers peg and disc for a circle, and cuts once there is a solid', () => {
    const bus = new CommandBus(createDocument());
    const c = circleSketch(bus.doc, 5);
    bus.execute({ type: 'feature.add', feature: c });
    const cards = intentsFor(bus.doc, c.id);
    expect(cards.map((x) => x.title)).toEqual(['Peg', 'Disc', 'Soft-edged disc']);
    expect(cards[0]!.blurb).toBe('⌀10 mm, 20 mm tall');

    const on = circleSketch(bus.doc, 3);
    bus.execute({ type: 'feature.add', feature: { ...on, offset: 8 } });
    const cuts = intentsFor(bus.doc, on.id, 40);
    expect(cuts.map((x) => x.title)).toEqual(['Hole through', 'Pocket', 'Post']);
    const pocket = cuts[1]!.commands[0]!;
    expect(pocket.type === 'feature.add' && pocket.feature).toMatchObject({
      type: 'cut',
      direction: 'reverse',
    });
  });

  it('has nothing for an open sketch', () => {
    const doc = createDocument();
    const s = sketch(doc);
    const p = addPoint(s.sketch, 0, 0);
    const bus = new CommandBus(doc);
    bus.execute({ type: 'feature.add', feature: { ...s, sketch: p.sketch } });
    expect(intentsFor(bus.doc, s.id)).toEqual([]);
  });
});
