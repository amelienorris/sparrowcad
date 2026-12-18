import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CHALLENGES,
  CommandBus,
  Rebuilder,
  checkClassPack,
  createClassPack,
  createDocument,
  extrude,
  fillet,
  markWork,
  marksToCsv,
  packChallenges,
  rectangleSketch,
} from './index.js';

const block = (depth: number, broken = false) => {
  const bus = new CommandBus(createDocument(`Block ${depth}`));
  const s = rectangleSketch(bus.doc, 'XY', 40, 20);
  bus.execute({ type: 'feature.add', feature: s });
  bus.execute({ type: 'feature.add', feature: extrude(bus.doc, s, depth) });
  if (broken) bus.execute({ type: 'feature.add', feature: fillet(bus.doc, 50) });
  return bus.doc;
};

describe('classroom', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });

  it('makes and checks class packs', () => {
    const p = createClassPack('  Year 9 Design  ', ['tag', 'block', 'tag', 'nope']);
    expect(p).toEqual({
      format: 'sparrowcad-class',
      version: 1,
      name: 'Year 9 Design',
      challenges: ['tag', 'block'],
    });
    expect(packChallenges(p).map((c) => c.name)).toEqual(['Key tag', 'First block']);
    expect(checkClassPack(JSON.parse(JSON.stringify(p)))).toEqual(p);
    expect(() => checkClassPack({ format: 'other' })).toThrow('This is not a class pack.');
    expect(() => checkClassPack({ ...p, version: 2 })).toThrow('newer SparrowCAD');
    expect(() => createClassPack('x', ['nope'])).toThrow('Pick at least one challenge.');
    expect(() => createClassPack(' ', ['block'])).toThrow('The class needs a name.');
  });

  it('marks handed-in parts and writes a spreadsheet', async () => {
    const challenge = CHALLENGES.find((c) => c.id === 'block')!;
    const rb = new Rebuilder(geometry);
    const marks = [
      await markWork('ada.spcad', block(10), challenge, rb),
      await markWork('bo, jr.spcad', block(8, true), challenge, rb),
    ];
    expect(marks.map((m) => m.done)).toEqual([true, false]);
    expect(marks[1]!.broken).toEqual(['Fillet 1']);
    const csv = marksToCsv(challenge, marks);
    expect(csv).toBe(
      'First block\n' +
        'File,Part,Done,Size 40 × 20 × 10 mm,Broken features\n' +
        'ada.spcad,Block 10,yes,yes,\n' +
        '"bo, jr.spcad",Block 8,no,no,Fillet 1\n',
    );
  });
});
