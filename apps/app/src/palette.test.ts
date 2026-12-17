import { describe, expect, it } from 'vitest';
import { score, search, type PaletteAction } from './palette';

const a = (title: string, extra: Partial<PaletteAction> = {}): PaletteAction => ({
  id: title.toLowerCase().replace(/\W+/g, '.'),
  title,
  group: 'Create',
  run: () => {},
  ...extra,
});

const actions = [
  a('New sketch on Top', { keywords: ['draw', 'xy'] }),
  a('Extrude', { keywords: ['solid', 'pull', 'thicken'] }),
  a('Fillet', { keywords: ['round edges'] }),
  a('Export STEP', { group: 'File', keywords: ['download'] }),
  a('Export STL', { group: 'File', keywords: ['download', '3d print'] }),
  a('Undo', { group: 'Edit', disabledReason: 'Nothing to undo' }),
];
const titles = (q: string) => search(actions, q).map((x) => x.title);

describe('palette search', () => {
  it('lists everything in order for an empty query', () => {
    expect(titles('')).toEqual([
      'New sketch on Top',
      'Extrude',
      'Fillet',
      'Export STEP',
      'Export STL',
      'Undo',
    ]);
  });

  it('matches title prefixes before keywords', () => {
    expect(titles('ex')).toEqual(['Extrude', 'Export STEP', 'Export STL']);
    expect(titles('export stl')).toEqual(['Export STL']);
  });

  it('finds tools by the plain words people use', () => {
    expect(titles('round')).toEqual(['Fillet']);
    expect(titles('round edges')).toEqual(['Fillet']);
    expect(titles('draw')).toEqual(['New sketch on Top']);
    expect(titles('3d print')).toEqual(['Export STL']);
  });

  it('matches initials and loose letters', () => {
    expect(titles('nst')[0]).toBe('New sketch on Top');
    expect(score(actions[2]!, 'flt')).toBeGreaterThan(0);
  });

  it('needs every word to match', () => {
    expect(titles('fillet stl')).toEqual([]);
    expect(titles('zzz')).toEqual([]);
  });

  it('keeps disabled actions findable', () => {
    expect(titles('undo')).toEqual(['Undo']);
  });
});
