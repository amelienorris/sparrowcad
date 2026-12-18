import { nextSkills, skill, type SkillId, type SkillProgress } from '@sparrowcad/core';
import { useEffect, useRef } from 'react';

/** "New skill" for a few seconds, with what it opens up next. */
export function SkillToast({
  ids,
  progress,
  onOpen,
  onDone,
}: {
  ids: SkillId[];
  progress: SkillProgress;
  onOpen: () => void;
  onDone: () => void;
}) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const t = setTimeout(() => done.current(), 6000);
    return () => clearTimeout(t);
  }, [ids]);
  const next = nextSkills(progress)[0];
  const title = ids.length === 1 ? `New skill: ${skill(ids[0]!).name}` : `${ids.length} new skills`;
  return (
    <div
      role="status"
      data-ui-id="skills.toast"
      className="pop"
      style={{
        position: 'absolute',
        left: 16,
        bottom: 48,
        zIndex: 15,
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '10px 10px 10px 14px',
        borderRadius: 'var(--radius)',
        background: 'var(--surface)',
        border: '1px solid var(--brand-strong)',
        boxShadow: '0 12px 32px rgba(22,33,58,.18)',
        fontSize: 'var(--text-md)',
      }}
    >
      <span style={{ display: 'flex', flexDirection: 'column' }}>
        <strong>{title}</strong>
        {next && (
          <span style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)' }}>
            Next up: {next.name}
          </span>
        )}
      </span>
      <button className="btn ghost" data-ui-id="skills.toast.open" onClick={onOpen}>
        See skills
      </button>
    </div>
  );
}
