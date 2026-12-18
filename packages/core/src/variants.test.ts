import { describe, expect, it } from 'vitest';
import { CommandBus } from './bus.js';
import { createDocument } from './model.js';
import { currentValues, switchVariant, variantHolds } from './variables.js';

describe('variants', () => {
  const setup = () => {
    const bus = new CommandBus(createDocument('Box'));
    bus.execute({ type: 'variable.set', name: 'w', expr: '40' });
    bus.execute({ type: 'variable.set', name: 'h', expr: 'w / 2' });
    return bus;
  };

  it('saves, switches and undoes variants', () => {
    const bus = setup();
    bus.execute({
      type: 'variant.set',
      name: 'Small',
      values: currentValues(bus.doc.part),
      active: true,
    });
    bus.execute({ type: 'variant.set', name: 'Large', values: { w: '80' } });
    expect(bus.doc.part.variants?.map((v) => v.name)).toEqual(['Small', 'Large']);
    expect(variantHolds(bus.doc.part, 'Small')).toBe(true);

    for (const c of switchVariant(bus.doc.part, 'Large')) bus.execute(c);
    const part = bus.doc.part;
    expect(part.variant).toBe('Large');
    expect(part.variables?.find((v) => v.name === 'w')?.expr).toBe('80');
    expect(part.variables?.find((v) => v.name === 'h')?.expr).toBe('w / 2');
    expect(variantHolds(part, 'Small')).toBe(false);

    bus.undo();
    bus.undo();
    expect(bus.doc.part.variant).toBe('Small');
    expect(bus.doc.part.variables?.find((v) => v.name === 'w')?.expr).toBe('40');

    bus.execute({ type: 'variant.set', name: 'Small', values: null });
    expect(bus.doc.part.variant).toBeUndefined();
    bus.undo();
    expect(bus.doc.part.variant).toBe('Small');
    expect(bus.doc.part.variants?.[0]?.name).toBe('Small');
  });

  it('refuses bad variants and keeps variables they set', () => {
    const bus = setup();
    expect(() => bus.execute({ type: 'variant.set', name: 'X', values: { nope: '1' } })).toThrow(
      'There is no variable called nope.',
    );
    expect(() => bus.execute({ type: 'variant.set', name: 'X', values: { w: 'h' } })).toThrow(
      /depends on itself/,
    );
    expect(() => bus.execute({ type: 'variant.set', name: ' ', values: { w: '1' } })).toThrow(
      /name/,
    );
    expect(() => bus.execute({ type: 'variant.use', name: 'X' })).toThrow(/no variant/);
    bus.execute({ type: 'variant.set', name: 'Tall', values: { h: '90' } });
    expect(() => bus.execute({ type: 'variable.set', name: 'h', expr: null })).toThrow(
      'Variant Tall sets h. Remove it from that variant first.',
    );
  });
});
