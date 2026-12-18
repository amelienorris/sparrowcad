import { describe, expect, it } from 'vitest';
import {
  CHALLENGES,
  CommandBus,
  createDocument,
  extrude,
  rectangleSketch,
  type RebuildResult,
} from '@sparrowcad/core';
import { POINTABLE, TUTOR_SYSTEM, describeScene, parseReply } from './context';

describe('tutor', () => {
  it('describes the part without names or files', () => {
    const bus = new CommandBus(createDocument());
    const s = rectangleSketch(bus.doc, 'XY', 40, 20);
    bus.execute({ type: 'feature.add', feature: s });
    const e = extrude(bus.doc, s, 8);
    bus.execute({ type: 'feature.add', feature: e });
    const result = {
      doc: bus.doc,
      status: new Map([
        [s.id, { state: 'ok' }],
        [e.id, { state: 'error', message: 'The sketch is not closed.', hint: 'Close the gap.' }],
      ]),
      body: null,
      failed: e.id,
      before: new Map(),
      ms: 1,
    } as unknown as RebuildResult;
    const text = describeScene({
      doc: bus.doc,
      result,
      challenge: CHALLENGES[0]!,
      checks: [{ goal: CHALLENGES[0]!.goals[0]!, met: false, text: 'Size 40 × 20 × 10 mm' }],
      editing: null,
      earned: ['Sketch'],
      experience: 'new',
    });
    expect(text).toContain('1. Sketch 1: Sketch · Top');
    expect(text).toContain('2. Extrude 1: Extrude · 8 mm (ERROR: The sketch is not closed.');
    expect(text).toContain(`Challenge: ${CHALLENGES[0]!.name}`);
    expect(text).toContain('- not yet: Size 40 × 20 × 10 mm');
    expect(text).not.toContain(bus.doc.part.name);
  });

  it('turns pointers into buttons only for known places', () => {
    expect(
      parseReply('Click [[show:toolbar.extrude|Extrude]] then [[show:evil.button|this]].'),
    ).toEqual([
      { text: 'Click ' },
      { show: 'toolbar.extrude', label: 'Extrude' },
      { text: ' then ' },
      { text: 'this' },
      { text: '.' },
    ]);
  });

  it('lists every pointable place in the system prompt', () => {
    for (const id of Object.keys(POINTABLE)) expect(TUTOR_SYSTEM).toContain(id);
  });
});
