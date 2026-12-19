import type { CSSProperties } from 'react';
import type { Prefs } from './prefs';

/**
 * Appearance options on top of the light and dark modes in theme.css.
 * Mode and dark style are CSS classes; the accent and font are variables set
 * on the app root, so every token that reads them follows.
 */
export type DarkStyle = 'warm' | 'graphite';
export type ViewportStyle = 'match' | 'light';
export type FontChoice = 'jakarta' | 'atkinson';
export type AccentId = 'orange' | 'teal' | 'blue' | 'violet' | 'green';

export interface Accent {
  id: AccentId;
  name: string;
  /** Fills: buttons, the selection ring, the status dot. */
  brand: string;
  hover: string;
  /** Text on a brand fill. */
  onBrand: string;
  /** Text, thin strokes and selection on dark and on light surfaces. */
  dark: { text: string; tint: string };
  light: { text: string; tint: string };
}

export const ACCENTS: readonly Accent[] = [
  {
    id: 'orange',
    name: 'Orange',
    brand: '#ff6b2c',
    hover: '#f25a1a',
    onBrand: '#1c0d04',
    dark: { text: '#ff8a55', tint: '#3a2418' },
    light: { text: '#b8430f', tint: '#ffeadf' },
  },
  {
    id: 'teal',
    name: 'Teal',
    brand: '#02c39a',
    hover: '#00a896',
    onBrand: '#06302a',
    dark: { text: '#3fd8b4', tint: '#0f3b35' },
    light: { text: '#00755e', tint: '#ddf7ef' },
  },
  {
    id: 'blue',
    name: 'Blue',
    brand: '#4c8dff',
    hover: '#3a7bf0',
    onBrand: '#04122b',
    dark: { text: '#7aa9ff', tint: '#1c2a44' },
    light: { text: '#1d5fd1', tint: '#e3edff' },
  },
  {
    id: 'violet',
    name: 'Violet',
    brand: '#a77bff',
    hover: '#9566f5',
    onBrand: '#160a2e',
    dark: { text: '#bf9cff', tint: '#2d2244' },
    light: { text: '#6b3fd4', tint: '#efe7ff' },
  },
  {
    id: 'green',
    name: 'Green',
    brand: '#5fc46f',
    hover: '#4cb15c',
    onBrand: '#07210c',
    dark: { text: '#7cd68b', tint: '#1d3322' },
    light: { text: '#2f7a3b', tint: '#e3f5e6' },
  },
];

export const FONTS: Record<FontChoice, { name: string; short: string; stack: string }> = {
  jakarta: {
    name: 'Plus Jakarta Sans',
    short: 'Jakarta',
    stack: "'Plus Jakarta Sans', system-ui, -apple-system, 'Segoe UI', sans-serif",
  },
  atkinson: {
    name: 'Atkinson Hyperlegible',
    short: 'Hyperlegible',
    stack: "'Atkinson Hyperlegible', system-ui, -apple-system, 'Segoe UI', sans-serif",
  },
};

export const accentOf = (id: AccentId | undefined) =>
  ACCENTS.find((a) => a.id === id) ?? ACCENTS[0]!;

/** Classes for the app root. */
export function themeClass(p: Prefs): string {
  if (p.theme !== 'dark') return 'lt';
  return [
    'dk',
    p.darkStyle === 'graphite' && 'dk-graphite',
    p.viewportStyle === 'light' && 'vp-light',
  ]
    .filter(Boolean)
    .join(' ');
}

/** Variables for the app root: accent and font. */
export function themeStyle(p: Prefs): CSSProperties {
  const a = accentOf(p.accent);
  const mode = p.theme === 'dark' ? a.dark : a.light;
  return {
    '--brand': a.brand,
    '--brand-hover': a.hover,
    '--on-brand': a.onBrand,
    '--accenttext': mode.text,
    '--sel': mode.text,
    '--brand-strong': p.theme === 'dark' ? a.brand : a.light.text,
    '--minttint': mode.tint,
    // A light viewport inside dark chrome draws selection in the light-mode colour.
    '--accent-on-light': a.light.text,
    '--font': FONTS[p.font ?? 'jakarta'].stack,
    '--font-display': FONTS[p.font ?? 'jakarta'].stack,
  } as CSSProperties;
}

/** Changes whenever the viewport's colours do, so it re-reads them. */
export const skinKey = (p: Prefs) => [p.theme, p.darkStyle, p.viewportStyle, p.accent].join(':');

/** WCAG relative luminance contrast between two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
