import { useCallback, useState } from 'react';
import type { AccentId, DarkStyle, FontChoice, ViewportStyle } from './themes';

/**
 * Preferences stay on this device. Nothing here needs an account, and
 * nothing is sent anywhere.
 */
export type Experience = 'new' | 'tried' | 'comfy' | 'expert';
export type MousePreset = 'sparrow' | 'classic';
export type Theme = 'light' | 'dark';

export interface Prefs {
  experience: Experience | null;
  mouse: MousePreset;
  theme: Theme;
  /** Show the X, Y and Z axes in the view. Off by default. */
  axes: boolean;
  /** Appearance (themes.ts). Dark style and viewport only apply in dark mode. */
  darkStyle: DarkStyle;
  viewportStyle: ViewportStyle;
  accent: AccentId;
  font: FontChoice;
  /** The name comments are signed with. Kept on this device. */
  name?: string;
  /** Plugin actions pinned to the toolbar, as "<plugin>:<action>". */
  pinned?: string[];
}

const KEY = 'sparrowcad.prefs.v1';

function load(): Prefs {
  const fallback: Prefs = {
    experience: null,
    mouse: 'sparrow',
    axes: false,
    darkStyle: 'warm',
    viewportStyle: 'match',
    accent: 'orange',
    font: 'jakarta',
    theme: globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  };
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<Prefs>) } : fallback;
  } catch {
    return fallback;
  }
}

export function usePrefs() {
  const [prefs, setPrefs] = useState<Prefs>(load);
  const update = useCallback((patch: Partial<Prefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Private browsing can block storage; preferences then last for the session.
      }
      return next;
    });
  }, []);
  return [prefs, update] as const;
}

export const isLearner = (e: Experience | null) => e === null || e === 'new' || e === 'tried';
