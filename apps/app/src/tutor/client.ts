import Anthropic from '@anthropic-ai/sdk';
import { useCallback, useState } from 'react';
import { TUTOR_SYSTEM } from './context';

/**
 * The tutor is off until someone pastes their own Claude API key. The key
 * stays in this browser and requests go straight from here to Anthropic.
 */
const KEY = 'sparrowcad.tutor.v1';
const MODEL = 'claude-opus-5-5';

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

/** Plain-words message for a failed request. */
export function tutorError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError)
    return 'That key was not accepted. Check it, or turn the tutor off and add it again.';
  if (e instanceof Anthropic.PermissionDeniedError)
    return 'That key cannot use this model. Check your Claude Console account.';
  if (e instanceof Anthropic.RateLimitError)
    return 'Too many questions at once. Wait a moment and ask again.';
  if (e instanceof Anthropic.APIConnectionError)
    return 'Could not reach the tutor. Check your internet connection.';
  if (e instanceof Anthropic.APIError) return `The tutor had a problem (${e.status}). Try again.`;
  return 'The tutor had a problem. Try again.';
}

/**
 * Asks the tutor. `scene` describes the model right now; it rides on the
 * newest question so earlier turns stay as they were.
 */
export async function askTutor(
  apiKey: string,
  history: TutorTurn[],
  question: string,
  scene: string,
  onText: (soFar: string) => void,
  signal?: AbortSignal,
): Promise<{ reply: string; sent: string }> {
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  const sent = `<model_now>\n${scene}\n</model_now>\n\n${question}`;
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...history.map((t) => ({ role: t.role, content: t.sent ?? t.text })),
    { role: 'user', content: sent },
  ];
  const stream = client.beta.messages.stream(
    {
      model: MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: [{ type: 'text', text: TUTOR_SYSTEM, cache_control: { type: 'ephemeral' } }],
      messages,
    },
    { signal },
  );
  let text = '';
  stream.on('text', (delta) => {
    text += delta;
    onText(text);
  });
  const final = await stream.finalMessage();
  if (final.stop_reason === 'refusal' && !text)
    return { reply: "I can't help with that one. Ask me about your model.", sent };
  return { reply: text, sent };
}
