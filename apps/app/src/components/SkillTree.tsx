import {
  CHALLENGES,
  COURSES,
  SKILLS,
  challengeOpen,
  isOpen,
  skill,
  type Challenge,
  type ClassPack,
  type Course,
  type Skill,
  type SkillProgress,
} from '@sparrowcad/core';
import { useEffect, useRef, useState } from 'react';
import { ToolArt } from './Explain';
import { Icon } from './Icon';

const TIERS = Math.max(...SKILLS.map((s) => s.tier)) + 1;

export type LearnTab = 'skills' | 'challenges';

/**
 * Skills in columns, earned ones filled in, locked ones saying what opens
 * them; and the challenges, with Start on the open ones.
 */
export function SkillTree({
  progress,
  onClose,
  onTry,
  onStart,
  active,
  initialTab = 'skills',
  classPack = null,
  onLeaveClass,
  onStartCourse,
  activeCourse = null,
}: {
  progress: SkillProgress;
  onClose: () => void;
  /** Starts the feature for a skill, when it has one. */
  onTry: (s: Skill) => void;
  onStart: (c: Challenge) => void;
  /** The challenge under way, if any. */
  active: string | null;
  initialTab?: LearnTab;
  /** The class joined, whose challenges come first and are always open. */
  classPack?: ClassPack | null;
  onLeaveClass?: () => void;
  onStartCourse?: (c: Course) => void;
  /** The course under way, if any. */
  activeCourse?: string | null;
}) {
  const [tab, setTab] = useState<LearnTab>(initialTab);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const count = SKILLS.filter((s) => progress.earned[s.id]).length;
  const done = CHALLENGES.filter((c) => progress.challenges?.[c.id]).length;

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
        <div role="tablist" aria-label="Learn" style={{ display: 'flex', gap: 4 }}>
          {(['skills', 'challenges'] as const).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              className={tab === t ? 'btn' : 'btn ghost'}
              data-ui-id={`skills.tab.${t}`}
              onClick={() => setTab(t)}
            >
              {t === 'skills' ? 'Skills' : 'Challenges'}
            </button>
          ))}
        </div>
        <span
          data-ui-id="skills.count"
          style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)' }}
        >
          {tab === 'skills'
            ? `${count} of ${SKILLS.length}`
            : `${done} of ${CHALLENGES.length} done`}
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
      {tab === 'challenges' ? (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflow: 'auto',
            padding: 24,
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
            gap: 16,
            alignContent: 'start',
          }}
        >
          {onStartCourse &&
            COURSES.map((c) => (
              <CourseCard
                key={c.id}
                c={c}
                done={!!progress.challenges?.[c.id]}
                active={activeCourse === c.id}
                onStart={onStartCourse}
              />
            ))}
          {classPack && (
            <div
              data-ui-id="challenges.class"
              style={{
                gridColumn: '1 / -1',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 'var(--text-md)',
              }}
            >
              <strong>{classPack.name}</strong>
              <span style={{ color: 'var(--muted)' }}>Set by your teacher</span>
              <button
                className="btn ghost"
                data-ui-id="challenges.leave"
                style={{ marginLeft: 'auto' }}
                onClick={onLeaveClass}
              >
                Leave class
              </button>
            </div>
          )}
          {(classPack ? classPack.challenges : []).map((id) => {
            const c = CHALLENGES.find((x) => x.id === id)!;
            return (
              <ChallengeCard
                key={c.id}
                c={c}
                progress={progress}
                active={active === c.id}
                onStart={onStart}
                forceOpen
              />
            );
          })}
          {classPack && (
            <div
              style={{ gridColumn: '1 / -1', marginTop: 8, color: 'var(--muted)', fontWeight: 600 }}
            >
              More challenges
            </div>
          )}
          {CHALLENGES.filter((c) => !classPack?.challenges.includes(c.id)).map((c) => (
            <ChallengeCard
              key={c.id}
              c={c}
              progress={progress}
              active={active === c.id}
              onStart={onStart}
            />
          ))}
        </div>
      ) : (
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
      )}
    </div>
  );
}

function CourseCard({
  c,
  done,
  active,
  onStart,
}: {
  c: Course;
  done: boolean;
  active: boolean;
  onStart: (c: Course) => void;
}) {
  return (
    <div
      data-ui-id={`challenges.course:${c.id}`}
      data-state={done ? 'done' : 'open'}
      style={{
        gridColumn: '1 / -1',
        padding: 16,
        borderRadius: 'var(--radius)',
        background: 'var(--minttint)',
        border: `1px solid ${active ? 'var(--brand-strong)' : 'var(--line)'}`,
        display: 'flex',
        alignItems: 'center',
        gap: 16,
        fontSize: 'var(--text-sm)',
      }}
    >
      <span style={{ display: 'grid', gap: 4 }}>
        <span style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <span
            style={{
              fontSize: 'var(--text-xs)',
              letterSpacing: '.08em',
              textTransform: 'uppercase',
              color: 'var(--muted)',
              fontWeight: 600,
            }}
          >
            Course
          </span>
          <strong style={{ fontSize: 'var(--text-md)' }}>{c.name}</strong>
          {done && (
            <span aria-label="Done" style={{ color: 'var(--brand-strong)' }}>
              ✓
            </span>
          )}
        </span>
        <span>
          {c.brief} {c.steps.length} steps, about {c.minutes} min.
        </span>
      </span>
      <button
        className={done ? 'btn ghost' : 'btn cta'}
        data-ui-id={`challenges.startcourse:${c.id}`}
        disabled={active}
        style={{ marginLeft: 'auto', flexShrink: 0 }}
        onClick={() => onStart(c)}
      >
        {active ? 'Under way' : done ? 'Do it again' : 'Start'}
      </button>
    </div>
  );
}

function ChallengeCard({
  c,
  progress,
  active,
  onStart,
  forceOpen = false,
}: {
  c: Challenge;
  progress: SkillProgress;
  active: boolean;
  onStart: (c: Challenge) => void;
  forceOpen?: boolean;
}) {
  const done = !!progress.challenges?.[c.id];
  const open = forceOpen || challengeOpen(progress, c);
  return (
    <div
      data-ui-id={`challenges.challenge:${c.id}`}
      data-state={done ? 'done' : open ? 'open' : 'locked'}
      style={{
        padding: 14,
        borderRadius: 'var(--radius)',
        background: done ? 'var(--minttint)' : 'var(--surface)',
        border: `1px solid ${done || active ? 'var(--brand-strong)' : 'var(--line)'}`,
        opacity: open || done ? 1 : 0.6,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        fontSize: 'var(--text-sm)',
      }}
    >
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-md)' }}>
        <strong>{c.name}</strong>
        {done && (
          <span aria-label="Done" style={{ color: 'var(--brand-strong)', marginLeft: 'auto' }}>
            ✓
          </span>
        )}
      </span>
      <span>{c.brief}</span>
      {open ? (
        <button
          className={done ? 'btn ghost' : 'btn'}
          data-ui-id={`challenges.start:${c.id}`}
          disabled={active}
          style={{ alignSelf: 'flex-start', height: 28, marginTop: 4 }}
          onClick={() => onStart(c)}
        >
          {active ? 'Under way' : done ? 'Do it again' : 'Start'}
        </button>
      ) : (
        <span style={{ color: 'var(--muted)' }}>
          After {c.after.map((a) => skill(a).name).join(' or ')}
        </span>
      )}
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
  const [playing, setPlaying] = useState(false);
  return (
    <div
      data-ui-id={`skills.skill:${s.id}`}
      data-state={state}
      onPointerEnter={() => setPlaying(true)}
      onPointerLeave={() => setPlaying(false)}
      onFocus={() => setPlaying(true)}
      onBlur={() => setPlaying(false)}
      style={{
        padding: 12,
        borderRadius: 'var(--radius)',
        background: earned ? 'var(--minttint)' : 'var(--surface)',
        border: `1px solid ${earned ? 'var(--brand-strong)' : 'var(--line)'}`,
        opacity: state === 'locked' ? 0.6 : 1,
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        fontSize: 'var(--text-sm)',
      }}
    >
      {s.feature && (
        <span style={{ alignSelf: 'center', opacity: state === 'locked' ? 0.7 : 1 }}>
          <ToolArt id={s.feature} playing={playing} />
        </span>
      )}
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
