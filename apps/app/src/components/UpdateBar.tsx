import { applyUpdate, useUpdateReady } from '../pwa/register';

/** Offers the newer version of the browser app once it has downloaded. */
export function UpdateBar() {
  const ready = useUpdateReady();
  if (!ready) return null;
  return (
    <div
      role="status"
      data-ui-id="update"
      className="pop"
      style={{
        position: 'absolute',
        top: 64,
        left: 0,
        right: 0,
        width: 'max-content',
        margin: '0 auto',
        zIndex: 30,
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '8px 8px 8px 14px',
        borderRadius: 'var(--radius)',
        background: 'var(--surface)',
        border: '1px solid var(--line)',
        boxShadow: '0 12px 32px rgba(22,33,58,.18)',
        fontSize: 'var(--text-md)',
      }}
    >
      New version ready
      <button className="btn cta" data-ui-id="update.reload" onClick={applyUpdate}>
        Reload
      </button>
    </div>
  );
}
