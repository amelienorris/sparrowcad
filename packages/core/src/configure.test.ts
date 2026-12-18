import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import {
  CommandBus,
  createDocument,
  extrude,
  rectangleSketch,
  variantDocument,
  variantNames,
  zipFiles,
  type ExtrudeFeature,
} from './index.js';

/** A box whose depth follows `len`, with Short and Tall variants. */
function box() {
  const bus = new CommandBus(createDocument('Box'));
  bus.execute({ type: 'variable.set', name: 'len', expr: '10' });
  const s = rectangleSketch(bus.doc, 'XY', 40, 20);
  bus.execute({ type: 'feature.add', feature: s });
  const ex = extrude(bus.doc, s, 10);
  bus.execute({ type: 'feature.add', feature: ex });
  bus.execute({ type: 'feature.bind', id: ex.id, key: 'depth', expr: 'len' });
  bus.execute({ type: 'variant.set', name: 'Short', values: { len: '10' }, active: true });
  bus.execute({ type: 'variant.set', name: 'Tall', values: { len: '30' } });
  return { bus, ex };
}

const depth = (doc: ReturnType<typeof box>['bus']['doc'], id: string) =>
  (doc.part.features.find((f) => f.id === id) as ExtrudeFeature).depth;

describe('variants for drawings and exports', () => {
  it('makes each variant without touching the document', () => {
    const { bus, ex } = box();
    const before = JSON.stringify(bus.doc);
    expect(variantNames(bus.doc)).toEqual(['Short', 'Tall']);
    const tall = variantDocument(bus.doc, 'Tall');
    expect(depth(tall, ex.id)).toBe(30);
    expect(tall.part.variant).toBe('Tall');
    expect(depth(variantDocument(bus.doc, 'Short'), ex.id)).toBe(10);
    expect(variantDocument(bus.doc, null)).toBe(bus.doc);
    expect(
      depth(variantDocument(bus.doc, null, undefined, [{ name: 'len', expr: '12' }]), ex.id),
    ).toBe(12);
    expect(JSON.stringify(bus.doc)).toBe(before);
    expect(() => variantDocument(bus.doc, 'Huge')).toThrow('There is no variant called Huge.');
  });

  it('zips files by name', () => {
    const z = unzipSync(
      zipFiles([
        { name: 'a.txt', data: 'hi' },
        { name: 'b.bin', data: new Uint8Array([1, 2]) },
      ]),
    );
    expect(strFromU8(z['a.txt']!)).toBe('hi');
    expect([...z['b.bin']!]).toEqual([1, 2]);
  });
});
