import type { Course } from '@sparrowcad/core';
import { ToolArt } from './Explain';
import { Icon } from './Icon';

/**
 * The course under way: every step, the current one open with what to do.
 * Steps tick off from the part itself, so any route to them counts.
 */
export function CoursePanel({
  course,
  at,
  onQuit,
  onNext,
}: {
  course: Course;
  /** Index of the current step; steps.length when the course is done. */
  at: number;
  onQuit: () => void;
  onNext: () => void;
}) {
  const done = at >= course.steps.length;
  return (
    <section
      aria-label={`Course: ${course.name}`}
      data-ui-id="course"
      data-done={done}
      className="pop"
      style={{
        position: 'absolute',
        right: 16,
        bottom: 16,
        zIndex: 5,
        width: 280,
        maxHeight: 'calc(100% - 96px)',
        overflow: 'auto',
        padding: 14,
        display: 'grid',
        gap: 10,
        background: 'var(--surface)',
        border: `1px solid ${done ? 'var(--brand-strong)' : 'var(--line)'}`,
        borderRadius: 'var(--radius)',
        boxShadow: '0 12px 32px rgba(22,33,58,.16)',
        fontSize: 'var(--text-md)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span
          style={{
            fontSize: 'var(--text-xs)',
            letterSpacing: '.08em',
            textTransform: 'uppercase',
            color: 'var(--muted)',
            fontWeight: 600,
          }}
        >
          Course · {Math.min(at + 1, course.steps.length)} of {course.steps.length}
        </span>
        <button
          className="btn ghost icon"
          data-ui-id="course.quit"
          aria-label="Stop the course"
          title="Stop the course"
          onClick={onQuit}
          style={{ marginLeft: 'auto', width: 26, height: 26 }}
        >
          <Icon name="close" />
        </button>
      </div>
      <strong style={{ fontSize: 'var(--text-lg)' }}>{course.name}</strong>
      <ol
        data-ui-id="course.steps"
        style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 6 }}
      >
        {course.steps.map((s, i) => {
          const state = i < at ? 'done' : i === at ? 'now' : 'later';
          return (
            <li
              key={s.id}
              data-ui-id={`course.step:${s.id}`}
              data-state={state}
              style={{
                display: 'grid',
                gridTemplateColumns: '18px 1fr',
                gap: 6,
                color: state === 'later' ? 'var(--muted)' : undefined,
              }}
            >
              <span aria-hidden style={{ color: 'var(--brand-strong)' }}>
                {state === 'done' ? '✓' : state === 'now' ? '●' : '○'}
              </span>
              <span>
                <span style={{ fontWeight: state === 'now' ? 600 : 400 }}>{s.title}</span>
                {state === 'now' && (
                  <span
                    data-ui-id="course.now"
                    style={{ display: 'block', marginTop: 2, color: 'var(--muted)' }}
                  >
                    {s.text}
                    {s.tool && (
                      <span style={{ display: 'block', marginTop: 6 }}>
                        <ToolArt id={s.tool} playing />
                      </span>
                    )}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {done && (
        <div style={{ display: 'grid', gap: 8 }}>
          <span role="status">Done! Your {course.name.toLowerCase()} is ready to print.</span>
          <button className="btn cta" data-ui-id="course.next" onClick={onNext}>
            Try a challenge
          </button>
        </div>
      )}
    </section>
  );
}
