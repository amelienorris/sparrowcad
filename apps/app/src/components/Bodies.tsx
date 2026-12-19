import type { BodyInfo } from '@sparrowcad/core';
import { Icon } from './Icon';

interface Props {
  bodies: BodyInfo[];
  hidden: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
  onSave: (id: string) => void;
}

/** The part's bodies, when it has more than one: show, hide, delete, or save one as a part. */
export function Bodies({ bodies, hidden, onToggle, onDelete, onSave }: Props) {
  if (bodies.length < 2) return null;
  return (
    <section
      data-ui-id="bodies"
      aria-label="Bodies"
      style={{
        borderTop: '1px solid var(--line)',
        padding: '8px 8px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        maxHeight: '30%',
        overflowY: 'auto',
        flex: 'none',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', height: 30, padding: '0 8px' }}>
        <span className="eyebrow">Bodies</span>
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)', marginLeft: 6 }}>
          {bodies.length}
        </span>
      </div>
      {bodies.map((b) => {
        const off = hidden.has(b.id);
        return (
          <div
            key={b.id}
            className="tree-row"
            data-ui-id={`bodies.row:${b.name}`}
            style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 4px 2px 10px' }}
          >
            <Icon name="extrude" size={16} />
            <span
              title={`${b.name} · ${(b.volume / 1000).toFixed(2)} cm³`}
              style={{
                flex: 1,
                fontSize: 'var(--text-md)',
                color: off ? 'var(--muted)' : undefined,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {b.name}
            </span>
            <button
              type="button"
              className="btn ghost icon"
              data-ui-id={`bodies.hide:${b.name}`}
              style={{ width: 30, height: 30 }}
              aria-label={off ? `Show ${b.name}` : `Hide ${b.name}`}
              aria-pressed={off}
              title={off ? 'Show' : 'Hide'}
              onClick={() => onToggle(b.id)}
            >
              <Icon name={off ? 'eyeOff' : 'eye'} />
            </button>
            <button
              type="button"
              className="btn ghost icon"
              data-ui-id={`bodies.save:${b.name}`}
              style={{ width: 30, height: 30 }}
              aria-label={`Save ${b.name} as a part`}
              title="Save as a part"
              onClick={() => onSave(b.id)}
            >
              <Icon name="save" />
            </button>
            <button
              type="button"
              className="btn ghost icon"
              data-ui-id={`bodies.delete:${b.name}`}
              style={{ width: 30, height: 30 }}
              aria-label={`Delete ${b.name}`}
              title="Delete body"
              onClick={() => onDelete(b.id)}
            >
              <Icon name="trash" />
            </button>
          </div>
        );
      })}
    </section>
  );
}
