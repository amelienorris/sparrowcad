import { useCallback, useState } from 'react';

/**
 * The tutor is off until someone pastes their own Claude API key. The key
 * stays in this browser and requests go straight from here to Anthropic.
 */
const KEY = 'sparrowcad.tutor.v1';

export interface TutorTurn {
  role: 'user' | 'assistant';
  text: string;
  /** What was actually sent for a question, with the model description. */
  sent?: string;
}

export function useTutorKey() {
  const [key, setKey] = useState<string | null>(() => {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  });
  const save = useCallback((next: string | null) => {
    try {
      if (next) localStorage.setItem(KEY, next);
      else localStorage.removeItem(KEY);
    } catch {
      // Private browsing: the key lasts for this visit only.
    }
    setKey(next);
  }, []);
  return [key, save] as const;
}

// The Claude SDK is large and most people never turn the tutor on, so the
// request code loads with the first question instead of with the app.
let ask: typeof import('./ask') | undefined;

/**
 * Asks the tutor. `scene` describes the model right now; it rides on the
 * newest question so earlier turns stay as they were.
 */
export async function askTutor(
  ...args: Parameters<typeof import('./ask').askTutor>
): Promise<{ reply: string; sent: string }> {
  ask ??= await import('./ask');
  return ask.askTutor(...args);
}

/** Plain-words message for a failed request. */
export function tutorError(e: unknown): string {
  // The request code never loaded: the network is down.
  if (!ask) return 'Could not reach the tutor. Check your internet connection.';
  return ask.tutorError(e);
}
