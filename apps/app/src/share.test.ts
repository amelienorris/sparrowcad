import { describe, expect, it } from 'vitest';
import * as core from '@sparrowcad/core';
import { hasSharedPart, readSharedPart, shareLink } from './share';

describe('share links', () => {
  const doc = core.createDocument('Bracket');
  const s = core.sketch(doc, 'XY');
  doc.part.features.push(s, core.extrude(doc, s, 12));

  it('round-trips a part through the fragment', () => {
    const link = shareLink(doc, 'https://example.test/app/#old');
    expect(link.startsWith('https://example.test/app/#part=')).toBe(true);
    expect(link.slice(link.indexOf('#') + 6)).toMatch(/^[A-Za-z0-9_-]+$/);
    const hash = link.slice(link.indexOf('#'));
    expect(hasSharedPart(hash)).toBe(true);
    expect(readSharedPart(hash)).toEqual(doc);
  });

  it('says when a link is damaged', () => {
    expect(() => readSharedPart('#part=abc')).toThrow('This share link is damaged');
    expect(hasSharedPart('#other')).toBe(false);
  });
});
