import { SKILLS, isOpen, skill, type Skill, type SkillProgress } from '@sparrowcad/core';
import { useEffect, useRef } from 'react';
import { Icon } from './Icon';

const TIERS = Math.max(...SKILLS.map((s) => s.tier)) + 1;

/** Every skill in columns, earned ones filled in, locked ones saying what opens them. */
export function SkillTree({
  progress,
  onClose,
  onTry,
}: {
  progress: SkillProgress;
  onClose: () => void;
  /** Starts the feature for a skill, when it has one. */
  onTry: (s: Skill) => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const count = SKILLS.filter((s) => progress.earned[s.id]).length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Skills"
      data-ui-id="skills"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 25,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--ground)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '10px 16px',
          borderBottom: '1px solid var(--line)',
          background: 'var(--surface)',
        }}
      >
        <Icon name="skills" />
        <strong style={{ fontSize: 'var(--text-md)' }}>Skills</strong>
        <span
          data-ui-id="skills.count"
          style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)' }}
        >
          {count} of {SKILLS.length}
        </span>
        <div style={{ flex: 1 }} />
        <button
          ref={closeRef}
          className="btn ghost icon"
          data-ui-id="skills.close"
          aria-label="Close skills"
          title="Close (Esc)"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          padding: 24,
          display: 'grid',
          gridTemplateColumns: `repeat(${TIERS}, minmax(170px, 1fr))`,
          gap: 16,
          alignContent: 'start',
        }}
      >
        {Array.from({ length: TIERS }, (_, tier) => (
          <div key={tier} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {SKILLS.filter((s) => s.tier === tier).map((s) => (
              <SkillCard key={s.id} s={s} progress={progress} onTry={onTry} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function SkillCard({
  s,
  progress,
  onTry,
}: {
  s: Skill;
  progress: SkillProgress;
  onTry: (s: Skill) => void;
}) {
  const earned = !!progress.earned[s.id];
  const open = isOpen(progress, s);
  const state = earned ? 'earned' : open ? 'open' : 'locked';
  return (
    <div
      data-ui-id={`skills.skill:${s.id}`}
      data-state={state}
      style={{
        padding: 12,
        borderRadius: 12,
        background: earned ? 'var(--minttint)' : 'var(--surface)',
        border: `1px solid ${earned ? 'var(--brand-strong)' : 'var(--line)'}`,
        opacity: state === 'locked' ? 0.6 : 1,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        fontSize: 'var(--text-sm)',
      }}
    >
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-md)' }}>
        <strong>{s.name}</strong>
        {earned && (
          <span aria-label="Earned" style={{ color: 'var(--brand-strong)', marginLeft: 'auto' }}>
            ✓
          </span>
        )}
      </span>
      <span style={{ color: 'var(--muted)' }}>{s.blurb}</span>
      {state === 'locked' && (
        <span style={{ color: 'var(--muted)' }}>
          After {s.after.map((a) => skill(a).name).join(' or ')}
        </span>
      )}
      {state === 'open' && s.how && <span>{s.how}</span>}
      {state === 'open' && s.feature && (
        <button
          className="btn"
          data-ui-id={`skills.try:${s.id}`}
          style={{ alignSelf: 'flex-start', height: 28, marginTop: 4 }}
          onClick={() => onTry(s)}
        >
          Try it
        </button>
      )}
    </div>
  );
}
