import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Prefs } from './prefs';
import { ACCENTS, contrast, skinKey, themeClass, themeStyle } from './themes';

// Surfaces text sits on, read from theme.css so the test follows the stylesheet.
const css = readFileSync(new URL('./theme.css', import.meta.url), 'utf8');
function tokens(selector: string) {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries(
    [...block.matchAll(/(--[\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]),
  );
}
const light = tokens('.lt');
const warm = tokens('.dk');
const graphite = { ...warm, ...tokens('.dk.dk-graphite') };
const lightView = tokens('.dk.vp-light .viewport');

const base: Prefs = {
  experience: 'comfy',
  mouse: 'sparrow',
  theme: 'dark',
  axes: false,
  darkStyle: 'warm',
  viewportStyle: 'match',
  accent: 'orange',
  font: 'jakarta',
};

describe('themes', () => {
  it('reads the surfaces from theme.css', () => {
    for (const t of [light, warm, graphite]) expect(t['--surface']).toMatch(/^#/);
    expect(graphite['--surface']).not.toBe(warm['--surface']);
    expect(lightView['--vp2']).toMatch(/^#/);
  });

  it.each([
    ['light', light],
    ['warm graphite', warm],
    ['graphite', graphite],
  ])('%s: ink and muted text reach 4.5:1 on every surface', (_, t) => {
    for (const bg of [t['--surface'], t['--ground'], t['--soft'], t['--hover']])
      for (const fg of [t['--ink'], t['--muted']])
        expect(contrast(fg!, bg!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(ACCENTS.map((a) => [a.name, a] as const))('%s accent is readable everywhere', (_, a) => {
    expect(contrast(a.onBrand, a.brand)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(a.onBrand, a.hover)).toBeGreaterThanOrEqual(4.5);
    for (const t of [warm, graphite])
      for (const bg of [t['--surface'], t['--ground'], t['--soft'], a.dark.tint]) {
        expect(contrast(a.dark.text, bg!)).toBeGreaterThanOrEqual(4.5);
        // Focus rings and thin strokes use the fill colour in dark mode.
        expect(contrast(a.brand, bg!)).toBeGreaterThanOrEqual(3);
      }
    for (const bg of [light['--surface'], light['--ground'], light['--soft'], a.light.tint])
      expect(contrast(a.light.text, bg!)).toBeGreaterThanOrEqual(4.5);
    // Selection in a light 3D view inside dark panels.
    expect(contrast(a.light.text, lightView['--vp2']!)).toBeGreaterThanOrEqual(3);
  });

  it('dark style and light view only apply in dark mode', () => {
    const p = { ...base, darkStyle: 'graphite', viewportStyle: 'light' } as const;
    expect(themeClass(p)).toBe('dk dk-graphite vp-light');
    expect(themeClass({ ...p, theme: 'light' })).toBe('lt');
    expect(themeClass(base)).toBe('dk');
  });

  it('sets the accent and font on the app root', () => {
    const s = themeStyle({ ...base, theme: 'light', accent: 'blue', font: 'atkinson' }) as Record<
      string,
      string
    >;
    expect(s['--brand']).toBe('#4c8dff');
    expect(s['--accenttext']).toBe('#1d5fd1');
    expect(s['--font']).toContain('Atkinson Hyperlegible');
  });

  it('changes the viewport key whenever its colours change', () => {
    expect(skinKey(base)).not.toBe(skinKey({ ...base, accent: 'teal' }));
    expect(skinKey(base)).not.toBe(skinKey({ ...base, viewportStyle: 'light' }));
  });

  it('old saved preferences keep working', () => {
    expect(themeStyle({ theme: 'dark' } as Prefs)['--brand' as never]).toBe('#ff6b2c');
  });
});
