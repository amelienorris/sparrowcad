import { describe, expect, it } from 'vitest';
import {
  CommandBus,
  CommandError,
  ExpressionError,
  createDocument,
  extrude,
  fillet,
  rectangleSketch,
  type Command,
  type SparrowDocument,
} from './index.js';

/** A plain copy, so key order and undefined fields don't matter. */
const plain = (doc: SparrowDocument) => JSON.parse(JSON.stringify(doc)) as unknown;

/** Runs a command, undoes it and redoes it, checking the document each time. */
function roundTrip(bus: CommandBus, cmd: Command | Command[]) {
  const before = plain(bus.doc);
  bus.execute(cmd);
  const after = plain(bus.doc);
  bus.undo();
  expect(plain(bus.doc)).toEqual(before);
  bus.redo();
  expect(plain(bus.doc)).toEqual(after);
}

function twoSketches() {
  const bus = new CommandBus(createDocument());
  const a = rectangleSketch(bus.doc, 'XY', 10, 10);
  bus.execute({ type: 'feature.add', feature: a });
  const b = rectangleSketch(bus.doc, 'XY', 20, 10);
  bus.execute({ type: 'feature.add', feature: b });
  return { bus, a, b };
}

describe('undo', () => {
  it('brings back the comments of a deleted feature', () => {
    const { bus, a, b } = twoSketches();
    const note = (id: string, feature: string): Command => ({
      type: 'comment.set',
      id,
      comment: { id, feature, text: 'Check this', at: '2026-01-01T00:00:00Z' },
    });
    bus.execute([note('c1', a.id), note('c2', b.id), note('c3', a.id)]);
    roundTrip(bus, { type: 'feature.remove', id: a.id });
    // None is left pointing at the deleted feature.
    expect(bus.doc.part.comments?.map((c) => c.id)).toEqual(['c2']);
    // So a later edit of a comment can still be undone.
    bus.execute({ type: 'comment.set', id: 'c2', comment: null });
    bus.undo();
    bus.undo();
    expect(bus.doc.part.comments?.map((c) => c.id)).toEqual(['c1', 'c2', 'c3']);
  });

  it('keeps a deleted feature behind the rollback bar when it comes back', () => {
    const { bus, a } = twoSketches();
    bus.execute({ type: 'part.rollback', position: 0 });
    roundTrip(bus, { type: 'feature.remove', id: a.id });
    expect(bus.doc.part.rollback).toBe(0);
  });

  it('drops a rollback bar left after the last feature', () => {
    const { bus, b } = twoSketches();
    bus.execute({ type: 'part.rollback', position: 1 });
    bus.execute({ type: 'feature.remove', id: b.id });
    expect(bus.doc.part.rollback).toBeNull();
  });

  it('puts back the variant that was in use before saving another', () => {
    const { bus } = twoSketches();
    bus.execute({ type: 'variable.set', name: 'w', expr: '10' });
    bus.execute({ type: 'variant.set', name: 'Small', values: { w: '10' }, active: true });
    // A new variant made active, then an existing one.
    roundTrip(bus, { type: 'variant.set', name: 'Large', values: { w: '30' }, active: true });
    bus.undo();
    expect(bus.doc.part.variant).toBe('Small');
    bus.execute({ type: 'variant.set', name: 'Large', values: { w: '30' } });
    roundTrip(bus, { type: 'variant.set', name: 'Large', values: { w: '40' }, active: true });
    bus.undo();
    expect(bus.doc.part.variant).toBe('Small');
  });

  it('puts a feature back in its old folder when a new folder takes it', () => {
    const { bus, a } = twoSketches();
    bus.execute({ type: 'folder.set', id: 'f1', name: 'Base', features: [a.id] });
    roundTrip(bus, { type: 'folder.set', id: 'f2', name: 'Other', features: [a.id] });
    bus.undo();
    expect(bus.doc.part.features[0]!.folder).toBe('f1');
  });

  it('refuses a feature added above its own sketch', () => {
    const { bus, b } = twoSketches();
    bus.execute({ type: 'part.rollback', position: 1 });
    // The end of the active features is above Sketch 2, which is rolled back.
    expect(() => bus.execute({ type: 'feature.add', feature: extrude(bus.doc, b, 5) })).toThrow(
      /has to stay below/,
    );
  });

  it('undoes and redoes any run of edits exactly', () => {
    for (let seed = 1; seed <= 150; seed++) {
      let state = seed;
      const random = () => {
        state = (state * 1103515245 + 12345) & 0x7fffffff;
        return state / 0x7fffffff;
      };
      const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
      const slot = (n: number) => Math.floor(random() * (n + 1));
      const bus = new CommandBus(createDocument());
      const states = [plain(bus.doc)];
      for (let step = 0; step < 40; step++) {
        const doc = bus.doc;
        const features = doc.part.features;
        const sketches = features.filter((f) => f.type === 'sketch');
        const f = features.length ? pick(features) : null;
        const makers: (() => Command | null)[] = [
          () => ({
            type: 'feature.add',
            feature: rectangleSketch(doc, 'XY', 10 + step, 10),
            index: slot(features.length),
          }),
          () =>
            sketches.length
              ? { type: 'feature.add', feature: extrude(doc, pick(sketches), 5) }
              : null,
          () => ({ type: 'feature.add', feature: fillet(doc, 1) }),
          () => f && { type: 'feature.remove', id: f.id },
          () => f && { type: 'feature.suppress', id: f.id, suppressed: random() < 0.5 },
          () => f && { type: 'feature.move', id: f.id, to: slot(features.length) },
          () =>
            f && {
              type: 'feature.move',
              id: f.id,
              to: slot(features.length),
              rollback: random() < 0.5 ? null : slot(features.length),
            },
          () => ({
            type: 'part.rollback',
            position: random() < 0.3 ? null : slot(features.length),
          }),
          () => ({
            type: 'folder.set',
            id: `folder${slot(2)}`,
            name: random() < 0.3 ? null : `Folder ${step}`,
            features: features.filter(() => random() < 0.3).map((x) => x.id),
            index: slot(2),
          }),
          () =>
            f && {
              type: 'feature.folder',
              id: f.id,
              folder: random() < 0.5 ? null : `folder${slot(2)}`,
            },
          () => {
            const id = `c${slot(2)}`;
            return {
              type: 'comment.set',
              id,
              comment: random() < 0.3 || !f ? null : { id, feature: f.id, text: 'Hi', at: 'now' },
            };
          },
          () => ({
            type: 'variable.set',
            name: pick(['a', 'b']),
            expr: random() < 0.3 ? null : pick(['1', '2', 'a+1']),
          }),
          () => f && { type: 'feature.bind', id: f.id, key: 'depth', expr: pick([null, 'a', '3']) },
          () => ({
            type: 'variant.set',
            name: pick(['V1', 'V2']),
            values: random() < 0.3 ? null : { a: String(slot(4) + 1) },
            active: random() < 0.5,
          }),
          () => ({ type: 'variant.use', name: pick([null, 'V1', 'V2']) }),
        ];
        const cmd = pick(makers)();
        if (!cmd) continue;
        try {
          bus.execute(cmd);
        } catch (e) {
          if (e instanceof CommandError || e instanceof ExpressionError) continue;
          throw e;
        }
        states.push(plain(bus.doc));
      }
      for (let i = states.length - 2; i >= 0; i--) {
        bus.undo();
        expect(plain(bus.doc), `seed ${seed}, undo to step ${i}`).toEqual(states[i]);
      }
      for (let i = 1; i < states.length; i++) {
        bus.redo();
        expect(plain(bus.doc), `seed ${seed}, redo to step ${i}`).toEqual(states[i]);
      }
    }
  }, 30_000);
});
