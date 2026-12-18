import { describe, expect, it } from 'vitest';
import { CommandBus, CommandError, createDocument, readSpcad, writeSpcad } from './index.js';
import type { SheetSize } from './drawing.js';

describe('drawing settings', () => {
  it('saves with the document and undoes', () => {
    const bus = new CommandBus(createDocument());
    bus.execute({ type: 'drawing.set', drawing: { size: 'A3' } });
    const full = { size: 'A3', variant: 'Large', section: { view: 'right', at: 4 } } as const;
    bus.execute({ type: 'drawing.set', drawing: full });
    expect(readSpcad(writeSpcad(bus.doc)).doc.drawing).toEqual(full);
    bus.undo();
    expect(bus.doc.drawing).toEqual({ size: 'A3' });
    bus.undo();
    expect(bus.doc.drawing).toBeUndefined();
    expect(() =>
      bus.execute({ type: 'drawing.set', drawing: { size: 'B5' as SheetSize } }),
    ).toThrow(CommandError);
  });
});
