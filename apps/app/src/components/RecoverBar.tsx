import { useState } from 'react';
import { whenLabel, type SnapshotMeta } from '../recovery';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Offers the autosaves a session left behind when it didn't close normally,
 * newest first, with earlier copies a click away.
 */
export function RecoverBar({
  list,
  title,
  dismissLabel,
  onRecover,
  onDismiss,
}: {
  list: SnapshotMeta[];
  title: string;
  dismissLabel: string;
  onRecover: (s: SnapshotMeta) => void;
  onDismiss: () => void;
}) {
  const [more, setMore] = useState(false);
  const [newest, ...earlier] = list;
  if (!newest) return null;
  const line = (s: SnapshotMeta) =>
    `${s.name} · ${whenLabel(s.savedAt)} · ${plural(s.features, 'feature')}`;
  return (
    <div
      role="dialog"
      aria-label={title}
      data-ui-id="recover"
      className="pop"
      style={{
        position: 'absolute',
        top: 64,
        left: 0,
        right: 0,
        width: 'max-content',
        maxWidth: 'calc(100% - 32px)',
        margin: '0 auto',
        zIndex: 30,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '10px 10px 10px 14px',
        borderRadius: 12,
        background: 'var(--surface)',
        border: '1px solid var(--line)',
        boxShadow: '0 12px 32px rgba(22,33,58,.18)',
        fontSize: 'var(--text-md)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <strong>{title}</strong>
          <span style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)' }}>{line(newest)}</span>
        </div>
        <span style={{ flex: 1 }} />
        <button className="btn cta" data-ui-id="recover.newest" onClick={() => onRecover(newest)}>
          Recover
        </button>
        {earlier.length > 0 && (
          <button
            className="btn ghost"
            data-ui-id="recover.earlier"
            aria-expanded={more}
            onClick={() => setMore((m) => !m)}
          >
            Earlier
          </button>
        )}
        <button className="btn ghost" data-ui-id="recover.dismiss" onClick={onDismiss}>
          {dismissLabel}
        </button>
      </div>
      {more && (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 4 }}>
          {earlier.map((s) => (
            <li key={s.key}>
              <button
                className="btn ghost"
                data-ui-id={`recover.item.${s.key}`}
                style={{ width: '100%', justifyContent: 'flex-start' }}
                onClick={() => onRecover(s)}
              >
                {line(s)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
