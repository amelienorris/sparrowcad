import type { Intent } from '@sparrowcad/core';
import { Icon } from './Icon';

/**
 * "Make it into…": a few ready ways to build on a fresh sketch. Hovering a
 * card previews it in the view; clicking adds it as one undo step.
 */
export function IntentCards({
  intents,
  onPreview,
  onPick,
  onClose,
}: {
  intents: Intent[];
  onPreview: (i: Intent | null) => void;
  onPick: (i: Intent) => void;
  onClose: () => void;
}) {
  return (
    <section
      aria-label="Make it into"
      data-ui-id="intent"
      className="pop"
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 16,
        margin: '0 auto',
        width: 'fit-content',
        zIndex: 6,
        display: 'flex',
        alignItems: 'stretch',
        gap: 8,
        padding: 10,
        maxWidth: 'calc(100% - 32px)',
        background: 'var(--surface)',
        border: '1px solid var(--line)',
        borderRadius: 'var(--radius)',
        boxShadow: '0 12px 32px rgba(22,33,58,.16)',
      }}
      onMouseLeave={() => onPreview(null)}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          padding: '0 6px',
          fontSize: 'var(--text-sm)',
          color: 'var(--muted)',
          whiteSpace: 'nowrap',
        }}
      >
        Make it into
      </div>
      {intents.map((i) => (
        <button
          key={i.id}
          className="btn ghost"
          data-ui-id={`intent.card:${i.id}`}
          onMouseEnter={() => onPreview(i)}
          onFocus={() => onPreview(i)}
          onBlur={() => onPreview(null)}
          onClick={() => onPick(i)}
          style={{
            height: 'auto',
            display: 'grid',
            justifyItems: 'start',
            gap: 2,
            padding: '8px 12px',
            border: '1px solid var(--line)',
            borderRadius: 'var(--radius)',
            textAlign: 'left',
          }}
        >
          <strong style={{ fontSize: 'var(--text-md)' }}>{i.title}</strong>
          <span style={{ fontSize: 'var(--text-sm)', color: 'var(--muted)', whiteSpace: 'nowrap' }}>
            {i.blurb}
          </span>
        </button>
      ))}
      <button
        className="btn ghost icon"
        data-ui-id="intent.close"
        aria-label="Hide suggestions"
        title="Hide suggestions"
        onClick={onClose}
        style={{ alignSelf: 'center' }}
      >
        <Icon name="close" />
      </button>
    </section>
  );
}
