import { describe, expect, it } from 'vitest';
import { CommandBus, createDocument } from '@sparrowcad/core';
import { readFileSync } from 'node:fs';
import { SHADOWED, evaluatePlugin, runAction } from './runtime';

const plate = readFileSync(
  new URL('../../../../examples/plugins/mounting-plate.js', import.meta.url),
  'utf8',
);

describe('plugins', () => {
  it('loads the example plugin and builds a plate as commands', () => {
    const { info, runs } = evaluatePlugin(plate);
    expect(info.name).toBe('Mounting plate');
    expect(info.actions.map((a) => a.id)).toEqual(['plate']);
    const doc = createDocument();
    const commands = runAction(runs, info, 'plate', { width: 80, height: 50, holes: 4 }, doc);
    // The app runs them as one undo step.
    const bus = new CommandBus(doc);
    bus.execute(commands, { label: 'Mounting plate', source: 'script' });
    expect(bus.doc.part.features.map((f) => f.type)).toEqual([
      'sketch',
      'extrude',
      'sketch',
      'hole',
    ]);
    bus.undo();
    expect(bus.doc.part.features).toEqual([]);
  });

  it('checks inputs against what the plugin declared', () => {
    const { info, runs } = evaluatePlugin(plate);
    expect(() => runAction(runs, info, 'plate', { width: -5 }, createDocument())).toThrow(
      'Width must be at least 10.',
    );
    expect(() => runAction(runs, info, 'nope', {}, createDocument())).toThrow('no action nope');
  });

  it('explains broken plugins', () => {
    expect(() => evaluatePlugin('syntax error here')).toThrow('The plugin failed to load');
    expect(() => evaluatePlugin('')).toThrow('The plugin did not register itself.');
    expect(() => evaluatePlugin("register({ name: 'X', actions: [] })")).toThrow('no actions');
    // Edits the app would refuse are refused inside the plugin, with the app's words.
    const bad = evaluatePlugin(
      "register({ name: 'Bad', actions: [{ id: 'a', title: 'A', run(b) { b.add(b.extrude({ id: 'x' }, 5)); } }] })",
    );
    expect(() => runAction(bad.runs, bad.info, 'a', {}, createDocument())).toThrow();
  });

  it('hides shadowed globals from plugin code', () => {
    const p = evaluatePlugin(
      "register({ name: 'Peek', actions: [{ id: 'a', title: [typeof fetch, typeof self, typeof Function].join(), run() {} }] })",
      SHADOWED,
    );
    expect(p.info.actions[0]!.title).toBe('undefined,undefined,undefined');
  });
});
