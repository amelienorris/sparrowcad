import type { Challenge, GoalCheck } from '@sparrowcad/core';
import { Icon } from './Icon';

/** The challenge under way, with each goal ticking off as the part changes. */
export function ChallengeTracker({
  challenge,
  checks,
  done,
  onQuit,
  onNext,
  left = false,
}: {
  challenge: Challenge;
  checks: GoalCheck[];
  done: boolean;
  onQuit: () => void;
  onNext: () => void;
  /** Sits bottom left instead, when a side panel covers the right. */
  left?: boolean;
}) {
  return (
    <section
      aria-label={`Challenge: ${challenge.name}`}
      data-ui-id="challenge"
      data-done={done}
      className="pop"
      style={{
        position: 'absolute',
        ...(left ? { left: 16 } : { right: 16 }),
        bottom: 16,
        zIndex: 5,
        width: 260,
        padding: 14,
        borderRadius: 'var(--radius)',
        background: done ? 'var(--minttint)' : 'var(--surface)',
        border: `1px solid ${done ? 'var(--brand-strong)' : 'var(--line)'}`,
        boxShadow: '0 12px 32px rgba(22,33,58,.14)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        fontSize: 'var(--text-sm)',
      }}
    >
      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span className="eyebrow">{done ? 'Challenge done' : 'Challenge'}</span>
        <button
          className="btn ghost icon"
          data-ui-id="challenge.quit"
          aria-label="Stop this challenge"
          title={done ? 'Close' : 'Stop this challenge'}
          style={{ marginLeft: 'auto', width: 28, height: 28 }}
          onClick={onQuit}
        >
          <Icon name="close" size={14} />
        </button>
      </span>
      <strong style={{ fontSize: 'var(--text-md)' }}>{challenge.name}</strong>
      <span style={{ color: 'var(--muted)' }}>{challenge.brief}</span>
      <ul
        data-ui-id="challenge.goals"
        style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }}
      >
        {checks.map((c, i) => (
          <li
            key={i}
            data-met={c.met}
            style={{ display: 'flex', gap: 6, color: c.met ? 'var(--brand-strong)' : undefined }}
          >
            <span aria-hidden style={{ width: 14 }}>
              {c.met ? '✓' : '○'}
            </span>
            <span>
              <span className="sr-only">{c.met ? 'Done: ' : 'To do: '}</span>
              {c.text}
            </span>
          </li>
        ))}
      </ul>
      {done && (
        <button
          className="btn cta"
          data-ui-id="challenge.next"
          style={{ alignSelf: 'flex-start' }}
          onClick={onNext}
        >
          Next challenge
        </button>
      )}
    </section>
  );
}
