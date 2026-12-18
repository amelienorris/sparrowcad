import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import type { GeometryClient } from '@sparrowcad/protocol';
import { CommandBus, readSpcad, writeSpcad } from '@sparrowcad/core';
import { AgentSession } from './session.js';

let client: GeometryClient;
beforeAll(async () => {
  ({ client } = await createNodeGeometryClient());
});

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sparrow-mcp-'));
  file = join(dir, 'bracket.spcad');
});

const open = () => AgentSession.open(file, client);
const onDisk = async () => readSpcad(new Uint8Array(await readFile(file)));

async function box(s: AgentSession) {
  await s.addFeature({ type: 'sketch', shapes: [{ kind: 'rectangle', width: 40, height: 20 }] });
  await s.addFeature({ type: 'extrude', sketch: 'Sketch 1', depth: 10 });
}

describe('AgentSession', () => {
  it('starts a new document named after the file', async () => {
    const tree = await (await open()).getTree();
    expect(tree.name).toBe('bracket');
    expect(tree.features).toEqual([]);
    expect(tree.body).toBeNull();
  });

  it('stages changes without saving, previews them, then applies them as one undo step', async () => {
    const s = await open();
    await box(s);
    expect(s.doc.part.features).toHaveLength(0);
    await expect(readFile(file)).rejects.toThrow();

    const preview = await s.previewChanges();
    expect(preview.pending).toEqual(['Add Sketch 1', 'Add Extrude 1']);
    expect(preview.before).toBeNull();
    expect(preview.after.body!.volume).toBeCloseTo(8000, 1);
    expect(preview.after.features.map((f) => f.status.state)).toEqual(['ok', 'ok']);

    const done = await s.applyChanges('Make a box');
    expect(done.tree.pending).toEqual([]);
    expect(done.tree.body!.volume).toBeCloseTo(8000, 1);

    const { doc, history } = await onDisk();
    expect(doc.part.features.map((f) => f.name)).toEqual(['Sketch 1', 'Extrude 1']);
    expect(history).toEqual([
      expect.objectContaining({ kind: 'do', source: 'agent', label: 'Make a box' }),
    ]);
    // The logged commands replay to the same document, and their inverse empties it.
    const bus = new CommandBus({ ...doc, part: { ...doc.part, features: [] } });
    bus.execute(history[0]!.commands);
    expect(bus.doc.part.features).toEqual(doc.part.features);
    bus.undo();
    expect(bus.doc.part.features).toEqual([]);
  });

  it('undoes an applied step and saves', async () => {
    const s = await open();
    await box(s);
    await s.applyChanges();
    await s.setParameter('Extrude 1', 'depth', 5);
    await s.applyChanges();
    expect((await s.getTree()).body!.volume).toBeCloseTo(4000, 1);
    const undone = await s.undo();
    expect(undone.undone).toBe('Set Extrude 1 depth to 5');
    expect(undone.tree.body!.volume).toBeCloseTo(8000, 1);
    const { doc, history } = await onDisk();
    expect(doc.part.features[1]).toMatchObject({ depth: 10 });
    expect(history.map((h) => h.kind)).toEqual(['do', 'do', 'undo']);
  });

  it('moves features and refuses moves that break the order', async () => {
    const s = await open();
    await box(s);
    await s.addFeature({ type: 'sketch', shapes: [{ kind: 'circle', radius: 2 }] });
    const moved = await s.moveFeature('Sketch 2', { to: 'top' });
    expect(moved.order).toEqual(['Sketch 2', 'Sketch 1', 'Extrude 1']);
    expect(moved.pending.at(-1)).toBe('Move Sketch 2 to the top');
    await expect(s.moveFeature('Sketch 1', { below: 'Extrude 1' })).rejects.toThrow(
      'Extrude 1 builds on Sketch 1, so it has to stay below it.',
    );
    await expect(s.moveFeature('Sketch 2', { above: 'Sketch 2' })).rejects.toThrow('different');
    await expect(s.moveFeature('Sketch 2', {})).rejects.toThrow('Give one of');
    const back = await s.moveFeature('Sketch 2', { below: 'Extrude 1' });
    expect(back.order).toEqual(['Sketch 1', 'Extrude 1', 'Sketch 2']);
    await s.applyChanges();
    const { doc } = await onDisk();
    expect(doc.part.features.map((f) => f.name)).toEqual(['Sketch 1', 'Extrude 1', 'Sketch 2']);
  });

  it('draws a slot that extrudes to the right volume', async () => {
    const s = await open();
    await s.addFeature({
      type: 'sketch',
      shapes: [{ kind: 'slot', length: 20, width: 10, angle: 30 }],
    });
    await s.addFeature({ type: 'extrude', sketch: 'Sketch 1', depth: 2 });
    const { after } = await s.previewChanges();
    // 20 x 10 middle plus a 10 mm round: (200 + 25 pi) x 2.
    expect(after.body!.volume).toBeCloseTo((200 + 25 * Math.PI) * 2, 1);
    await expect(
      s.addFeature({ type: 'sketch', shapes: [{ kind: 'slot', length: 0, width: 3 }] }),
    ).rejects.toThrow('Slots need a length and width above 0 mm.');
  });

  it('rejects bad input and leaves the queue as it was', async () => {
    const s = await open();
    await box(s);
    await expect(s.setParameter('Extrude 9', 'depth', 5)).rejects.toThrow(
      'No feature called Extrude 9. Features: Sketch 1, Extrude 1.',
    );
    await expect(s.setParameter('Extrude 1', 'depth', -1)).rejects.toThrow('more than 0 mm');
    await expect(s.setParameter('Extrude 1', 'radius', 1)).rejects.toThrow(
      'no setting called radius',
    );
    await expect(s.addFeature({ type: 'extrude', sketch: 'Extrude 1', depth: 3 })).rejects.toThrow(
      'Extrude 1 is not a sketch.',
    );
    await expect(
      s.addFeature({ type: 'sketch', name: 'sketch 1', shapes: [{ kind: 'circle', radius: 2 }] }),
    ).rejects.toThrow('already exists');
    await expect(s.applyChanges()).resolves.toBeTruthy();
    await expect(s.applyChanges()).rejects.toThrow('Nothing to apply');
  });

  it('discards pending changes', async () => {
    const s = await open();
    await box(s);
    expect(s.discardChanges().discarded).toHaveLength(2);
    expect((await s.previewChanges()).after.features).toEqual([]);
  });

  it('fillets edges by the names get_tree lists, with holes from circles', async () => {
    const s = await open();
    await s.addFeature({
      type: 'sketch',
      shapes: [
        { kind: 'rectangle', width: 40, height: 20 },
        { kind: 'circle', radius: 3, center: [10, 0] },
      ],
    });
    await s.addFeature({ type: 'extrude', sketch: 'Sketch 1', depth: 10 });
    const tree = (await s.applyChanges()).tree;
    const hole = Math.PI * 9 * 10;
    expect(tree.body!.volume).toBeCloseTo(8000 - hole, 0);
    const vertical = tree.body!.edges.filter((e) => /side:.*\|.*side:/.test(e));
    expect(vertical).toHaveLength(4);
    await s.addFeature({ type: 'fillet', radius: 2, edges: vertical });
    const after = (await s.previewChanges()).after;
    expect(after.features[2]!.status.state).toBe('ok');
    const cut = 4 * 10 * (1 - Math.PI / 4) * 4;
    expect(after.body!.volume).toBeCloseTo(8000 - hole - cut, 0);
  });

  it('cuts a sketch out of the body', async () => {
    const s = await open();
    await box(s);
    await s.addFeature({ type: 'sketch', shapes: [{ kind: 'circle', radius: 4 }] });
    await s.addFeature({ type: 'cut', sketch: 'Sketch 2', depth: 3 });
    const tree = (await s.applyChanges()).tree;
    expect(tree.features.map((f) => f.name)).toEqual([
      'Sketch 1',
      'Extrude 1',
      'Sketch 2',
      'Cut 1',
    ]);
    expect(tree.features[3]!.params).toMatchObject({ sketch: 'Sketch 2', depth: 3 });
    expect(tree.body!.volume).toBeCloseTo(8000 - Math.PI * 16 * 3, 1);
  });

  it('chamfers edges and changes the distance', async () => {
    const s = await open();
    await box(s);
    await s.addFeature({ type: 'chamfer', distance: 1 });
    await s.applyChanges();
    await s.setParameter('Chamfer 1', 'distance', 2);
    const tree = (await s.applyChanges()).tree;
    expect(tree.features[2]).toMatchObject({
      name: 'Chamfer 1',
      params: { distance: 2, edges: 'all' },
    });
    expect(tree.features[2]!.status.state).toBe('ok');
    expect(tree.body!.volume).toBeLessThan(8000);
  });

  it('revolves a sketch into a ring', async () => {
    const s = await open();
    await s.addFeature({
      type: 'sketch',
      plane: 'front',
      shapes: [{ kind: 'rectangle', width: 10, height: 5, center: [15, 2.5] }],
    });
    await s.addFeature({ type: 'revolve', sketch: 'Sketch 1' });
    let tree = (await s.applyChanges()).tree;
    expect(tree.features[1]).toMatchObject({
      name: 'Revolve 1',
      params: { angle: 360, axis: 'vertical' },
    });
    expect(tree.body!.volume).toBeCloseTo(Math.PI * 300 * 5, 0);
    await s.setParameter('Revolve 1', 'angle', 180);
    tree = (await s.applyChanges()).tree;
    expect(tree.body!.volume).toBeCloseTo((Math.PI * 300 * 5) / 2, 0);
    await expect(s.setParameter('Revolve 1', 'axis', 'diagonal')).rejects.toThrow(/horizontal/);
  });

  it('shells the body open at the faces get_tree lists', async () => {
    const s = await open();
    await box(s);
    const tree = (await s.applyChanges()).tree;
    const top = tree.body!.faces.find((f) => f.includes('/end:'))!;
    await s.addFeature({ type: 'shell', thickness: 2, faces: [top] });
    const after = (await s.applyChanges()).tree;
    expect(after.features[2]).toMatchObject({ name: 'Shell 1', params: { thickness: 2 } });
    expect(after.body!.volume).toBeCloseTo(8000 - 36 * 16 * 8, 1);
    await expect(s.addFeature({ type: 'shell', thickness: 1, faces: [] })).rejects.toThrow(
      /at least one face/,
    );
  });

  it('bulges the top of the body into a dome', async () => {
    const s = await open();
    await box(s);
    const tree = (await s.applyChanges()).tree;
    const top = tree.body!.faces.find((f) => f.includes('/end:'))!;
    await s.addFeature({ type: 'bulge', height: 3, faces: [top] });
    const after = (await s.applyChanges()).tree;
    expect(after.features[2]).toMatchObject({
      name: 'Bulge 1',
      params: { height: 3, faces: [top] },
      status: { state: 'ok' },
    });
    expect(after.body!.volume).toBeGreaterThan(8000 + 0.25 * 800 * 3);
    await s.setParameter('Bulge 1', 'height', -2);
    expect((await s.applyChanges()).tree.body!.volume).toBeLessThan(8000);
    await expect(s.addFeature({ type: 'bulge', height: 1, faces: [] })).rejects.toThrow(
      /flat face/,
    );
  });

  it('threads a round shaft', async () => {
    const s = await open();
    await s.addFeature({ type: 'sketch', shapes: [{ kind: 'circle', radius: 4 }] });
    await s.addFeature({ type: 'extrude', sketch: 'Sketch 1', depth: 12 });
    const tree = (await s.applyChanges()).tree;
    const side = tree.body!.faces.find((f) => f.includes('/side:'))!;
    await s.addFeature({ type: 'thread', faces: [side] });
    const after = (await s.applyChanges()).tree;
    expect(after.features[2]).toMatchObject({
      name: 'Thread 1',
      params: { pitch: 1.25, faces: [side] },
      status: { state: 'ok' },
    });
    expect(after.body!.volume).toBeLessThan(tree.body!.volume - 20);
  });

  it('drafts the side faces so the box narrows upward', async () => {
    const s = await open();
    await box(s);
    const tree = (await s.applyChanges()).tree;
    const sides = tree.body!.faces.filter((f) => f.includes('/side:'));
    await s.addFeature({ type: 'draft', angle: 5, faces: sides });
    let after = (await s.applyChanges()).tree;
    expect(after.features[2]).toMatchObject({
      name: 'Draft 1',
      params: { angle: 5, plane: 'top', offset: 0 },
      status: { state: 'ok' },
    });
    expect(after.body!.volume).toBeLessThan(8000);
    await s.setParameter('Draft 1', 'offset', 10);
    after = (await s.applyChanges()).tree;
    expect(after.body!.volume).toBeGreaterThan(8000);
  });

  it('drills counterbored holes at sketch points and edits them', async () => {
    const s = await open();
    await box(s);
    await s.addFeature({
      type: 'sketch',
      shapes: [
        { kind: 'point', center: [-10, 0] },
        { kind: 'point', center: [10, 0] },
      ],
    });
    await s.addFeature({
      type: 'hole',
      sketch: 'Sketch 2',
      diameter: 4,
      counterbore: { diameter: 8, depth: 2 },
    });
    let tree = (await s.applyChanges()).tree;
    expect(tree.features[2]).toMatchObject({ params: { points: 2 } });
    expect(tree.features[3]).toMatchObject({
      name: 'Hole 1',
      params: { kind: 'counterbore', depth: 'through', counterbore: { diameter: 8, depth: 2 } },
    });
    expect(tree.body!.volume).toBeCloseTo(8000 - 2 * Math.PI * (16 * 2 + 4 * 8), 1);
    await s.setParameter('Hole 1', 'counterboreDepth', 3);
    tree = (await s.applyChanges()).tree;
    expect(tree.body!.volume).toBeCloseTo(8000 - 2 * Math.PI * (16 * 3 + 4 * 7), 1);
    await expect(
      s.addFeature({
        type: 'hole',
        sketch: 'Sketch 2',
        diameter: 4,
        counterbore: { diameter: 8, depth: 2 },
        countersink: { diameter: 8, angle: 90 },
      }),
    ).rejects.toThrow(/not both/);
  });

  it('drives settings from variables, and unlinks them with a plain number', async () => {
    const s = await open();
    await box(s);
    await s.setVariable('wall', 2);
    await s.setVariable('tall', 'wall * 6');
    await s.setParameter('Extrude 1', 'depth', 'tall + 3');
    let tree = (await s.applyChanges()).tree;
    expect(tree.variables).toEqual([
      { name: 'wall', expr: '2', value: 2 },
      { name: 'tall', expr: 'wall * 6', value: 12 },
    ]);
    expect(tree.features[1]).toMatchObject({
      params: { depth: 15, linked: { depth: 'tall + 3' } },
    });
    expect(tree.body!.volume).toBeCloseTo(40 * 20 * 15, 1);
    await s.setVariable('wall', 1);
    tree = (await s.applyChanges()).tree;
    expect(tree.body!.volume).toBeCloseTo(40 * 20 * 9, 1);
    await expect(s.setVariable('tall', null)).rejects.toThrow(/Extrude 1 uses tall/);
    await expect(s.setParameter('Extrude 1', 'depth', 'nope')).rejects.toThrow(/no variable/);
    await s.setParameter('Extrude 1', 'depth', 5);
    tree = (await s.applyChanges()).tree;
    expect(tree.features[1]!.params).not.toHaveProperty('linked');
    expect(tree.body!.volume).toBeCloseTo(4000, 1);
    // Saved with the file.
    expect((await onDisk()).doc.part.variables).toHaveLength(2);
  });

  it('lofts from a square up to a circle', async () => {
    const s = await open();
    await s.addFeature({ type: 'sketch', shapes: [{ kind: 'rectangle', width: 20, height: 20 }] });
    await s.addFeature({
      type: 'sketch',
      offset: 25,
      shapes: [{ kind: 'circle', radius: 6 }],
    });
    await s.addFeature({ type: 'loft', sketches: ['Sketch 1', 'Sketch 2'] });
    const tree = (await s.applyChanges()).tree;
    expect(tree.features[2]).toMatchObject({
      name: 'Loft 1',
      params: { sketches: ['Sketch 1', 'Sketch 2'], ruled: false },
      status: { state: 'ok' },
    });
    expect(tree.body!.bbox.max[2]).toBeCloseTo(25, 3);
    expect(tree.body!.volume).toBeGreaterThan(25 * Math.PI * 36);
    expect(tree.body!.volume).toBeLessThan(25 * 400);
    await expect(s.addFeature({ type: 'loft', sketches: ['Sketch 1'] })).rejects.toThrow(
      /at least two/,
    );
  });

  it('sweeps a circle along a bent path', async () => {
    const s = await open();
    await s.addFeature({
      type: 'sketch',
      plane: 'front',
      shapes: [{ kind: 'circle', radius: 2 }],
    });
    await s.addFeature({
      type: 'sketch',
      shapes: [
        {
          kind: 'path',
          points: [
            [0, 0],
            [0, 20],
            [20, 20],
          ],
        },
      ],
    });
    await s.addFeature({ type: 'sweep', sketch: 'Sketch 1', path: 'Sketch 2' });
    const tree = (await s.applyChanges()).tree;
    expect(tree.features[2]).toMatchObject({
      name: 'Sweep 1',
      params: { sketch: 'Sketch 1', path: 'Sketch 2' },
      status: { state: 'ok' },
    });
    expect(tree.body!.volume).toBeCloseTo(Math.PI * 4 * 40, 0);
    await expect(s.setParameter('Sweep 1', 'path', 'Sketch 1')).rejects.toThrow(
      /their own sketches/,
    );
  });

  it('bends a side view into sheet metal', async () => {
    const s = await open();
    await s.addFeature({
      type: 'sketch',
      plane: 'right',
      shapes: [
        {
          kind: 'path',
          points: [
            [0, 30],
            [0, 0],
            [40, 0],
          ],
        },
      ],
    });
    await s.addFeature({ type: 'sheet', sketch: 'Sketch 1', thickness: 2, radius: 2, width: 25 });
    const tree = (await s.applyChanges()).tree;
    expect(tree.features[1]).toMatchObject({
      name: 'Sheet 1',
      params: { sketch: 'Sketch 1', thickness: 2, radius: 2, width: 25, flip: false },
      status: { state: 'ok' },
    });
    // The lines are the outside; volume follows the true mid-thickness length.
    expect(tree.body!.volume).toBeCloseTo(2 * 25 * (62 + (Math.PI / 2) * 3), 0);
    await s.setParameter('Sheet 1', 'flip', true);
    expect((await s.applyChanges()).tree.features[1]!.status).toEqual({ state: 'ok' });
  });

  it('repeats a hole round the origin and edits the pattern', async () => {
    const s = await open();
    await box(s);
    await s.addFeature({ type: 'sketch', shapes: [{ kind: 'point', center: [8, 0] }] });
    await s.addFeature({ type: 'hole', sketch: 'Sketch 2', diameter: 4 });
    await s.addFeature({ type: 'pattern', features: ['Hole 1'], kind: 'circular', count: 4 });
    let tree = (await s.applyChanges()).tree;
    expect(tree.features[4]).toMatchObject({
      name: 'Pattern 1',
      params: { features: ['Hole 1'], kind: 'circular', count: 4, angle: 360 },
    });
    expect(tree.body!.volume).toBeCloseTo(8000 - 4 * Math.PI * 4 * 10, 1);
    await s.setParameter('Pattern 1', 'count', 2);
    tree = (await s.applyChanges()).tree;
    expect(tree.body!.volume).toBeCloseTo(8000 - 2 * Math.PI * 4 * 10, 1);
  });

  it('mirrors a hole across the sketch axis', async () => {
    const s = await open();
    await box(s);
    await s.addFeature({ type: 'sketch', shapes: [{ kind: 'point', center: [-12, 4] }] });
    await s.addFeature({ type: 'hole', sketch: 'Sketch 2', diameter: 4 });
    await s.addFeature({ type: 'mirror', features: ['Hole 1'] });
    const tree = (await s.applyChanges()).tree;
    expect(tree.features[4]).toMatchObject({
      name: 'Mirror 1',
      params: { features: ['Hole 1'], across: 'vertical' },
    });
    expect(tree.body!.volume).toBeCloseTo(8000 - 2 * Math.PI * 4 * 10, 1);
  });

  it('sketches on top of the part with an offset', async () => {
    const s = await open();
    await box(s);
    await s.addFeature({
      type: 'sketch',
      offset: 10,
      shapes: [{ kind: 'circle', radius: 5 }],
    });
    await s.addFeature({ type: 'extrude', sketch: 'Sketch 2', depth: 5 });
    const tree = (await s.applyChanges()).tree;
    expect(tree.features[2]).toMatchObject({ params: { offset: 10 } });
    expect(tree.body!.volume).toBeCloseTo(8000 + Math.PI * 25 * 5, 1);
    await s.setParameter('Sketch 2', 'offset', 0);
    expect((await s.applyChanges()).tree.body!.volume).toBeCloseTo(8000, 1);
  });

  it('reports a failing feature in the preview without saving it', async () => {
    const s = await open();
    await box(s);
    await s.applyChanges();
    await s.addFeature({ type: 'fillet', radius: 50 });
    const after = (await s.previewChanges()).after;
    expect(after.features[2]!.status.state).toBe('error');
    expect(after.body!.volume).toBeCloseTo(8000, 1);
    expect((await onDisk()).doc.part.features).toHaveLength(2);
  });

  it('picks up changes made to the file in the app', async () => {
    const s = await open();
    await box(s);
    await s.applyChanges();
    const { doc, history } = await onDisk();
    (doc.part.features[1] as { depth: number }).depth = 20;
    await new Promise((r) => setTimeout(r, 20));
    await writeFile(file, writeSpcad(doc, history));
    expect((await s.getTree()).body!.volume).toBeCloseTo(16000, 1);
  });

  it('exports STEP, STL and 3MF next to the file only', async () => {
    const s = await open();
    await expect(s.export('step')).rejects.toThrow('no solid');
    await box(s);
    await s.applyChanges();
    const step = await s.export('step');
    expect(step.file).toBe(join(dir, 'bracket.step'));
    expect((await readFile(step.file, 'utf8')).startsWith('ISO-10303-21')).toBe(true);
    const stl = await s.export('stl', '../../elsewhere/part');
    expect(stl.file).toBe(join(dir, 'part.stl'));
    expect(stl.bytes).toBeGreaterThan(0);
    const threemf = await s.export('3mf');
    expect(threemf.file).toBe(join(dir, 'bracket.3mf'));
    // A zip: starts with "PK".
    expect([...(await readFile(threemf.file)).subarray(0, 2)]).toEqual([0x50, 0x4b]);
  });

  it('refuses files that are not .spcad', async () => {
    await expect(AgentSession.open(join(dir, 'x.txt'), client)).rejects.toThrow('.spcad');
  });
});
