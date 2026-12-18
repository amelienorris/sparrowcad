import { describe, expect, it } from 'vitest';
import {
  CommandBus,
  createDocument,
  findSize,
  hole,
  holeSizeParams,
  nearestSize,
  sizesIn,
  sketch,
  threadSizeParams,
} from './index.js';

describe('screw sizes', () => {
  it('knows metric coarse and inch UNC and UNF sizes in mm', () => {
    expect(findSize('M5')).toMatchObject({ major: 5, pitch: 0.8, tap: 4.2, clearance: 5.5 });
    expect(findSize('1/4-20 UNC')).toMatchObject({ major: 6.35, pitch: 1.27, tap: 5.11 });
    expect(findSize('#10-32 UNF')).toMatchObject({ major: 4.83, pitch: 0.7938 });
    expect(sizesIn('metric').every((s) => s.id.startsWith('M'))).toBe(true);
    expect(sizesIn('inch').length).toBe(24);
    // Every size's drills sit where they should round the thread.
    for (const s of sizesIn('metric').concat(sizesIn('inch'))) {
      expect(s.tap).toBeLessThan(s.major);
      expect(s.clearance).toBeGreaterThan(s.major);
      expect(s.counterbore.diameter).toBeGreaterThan(s.clearance);
    }
  });

  it('jumps to the nearest size when the units switch', () => {
    expect(nearestSize('M6', 'inch')).toBe('1/4-20 UNC');
    expect(nearestSize('M5', 'inch')).toBe('#10-24 UNC');
    expect(nearestSize('M3', 'inch')).toBe('#4-40 UNC');
    expect(nearestSize('1/4-20 UNC', 'metric')).toBe('M6');
    expect(nearestSize('1/2-13 UNC', 'metric')).toBe('M12');
    // Fine stays fine.
    expect(nearestSize('#10-32 UNF', 'metric')).toBe('M5');
    expect(nearestSize('M8', 'metric')).toBe('M8');
  });

  it('sizes a hole and a thread through commands, and undoes', () => {
    const bus = new CommandBus(createDocument());
    const s = sketch(bus.doc, 'XY');
    bus.execute({ type: 'feature.add', feature: s });
    const h = hole(bus.doc, s);
    bus.execute({ type: 'feature.add', feature: h });
    bus.execute({ type: 'feature.update', id: h.id, params: holeSizeParams('M4', 'tap') });
    expect(bus.doc.part.features[1]).toMatchObject({ size: 'M4', fit: 'tap', diameter: 3.3 });
    bus.execute({
      type: 'feature.update',
      id: h.id,
      params: holeSizeParams(nearestSize('M4', 'inch'), 'clearance'),
    });
    expect(bus.doc.part.features[1]).toMatchObject({ size: '#8-32 UNC', diameter: 4.31 });
    bus.undo();
    expect(bus.doc.part.features[1]).toMatchObject({ size: 'M4', diameter: 3.3 });
    expect(() => bus.execute({ type: 'feature.update', id: h.id, params: { size: 'M7' } })).toThrow(
      /M7/,
    );
    expect(threadSizeParams('3/8-16 UNC')).toEqual({ size: '3/8-16 UNC', pitch: 1.5875 });
  });
});
