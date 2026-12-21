import { useEffect, useState } from 'react';

/**
 * A one-line tip pinned under a control, found by its data-ui-id, with a pulse
 * ring on the control. Used to walk a brand-new learner through a first part.
 */
export function CoachMark({
  target,
  text,
  last,
  onDismiss,
}: {
  target: string;
  text: string;
  /** The closing tip: nothing is left to hide. */
  last?: boolean;
  onDismiss: () => void;
}) {
  const [box, setBox] = useState<DOMRect | null>(null);
  useEffect(() => {
    let frame = 0;
    let last = '';
    // Controls move with layout (panels, wrapping, sketch mode), so follow them.
    const tick = () => {
      const el = document.querySelector(`[data-ui-id="${CSS.escape(target)}"]`);
      const r = el?.getBoundingClientRect() ?? null;
      const key = r ? `${r.x},${r.y},${r.width},${r.height}` : '';
      if (key !== last) {
        last = key;
        setBox(r && r.width ? r : null);
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [target]);
  if (!box) return null;
  const left = Math.min(Math.max(box.left + box.width / 2, 140), window.innerWidth - 140);
  // Under the control, or over it when the window ends there.
  const above = box.bottom + 72 > window.innerHeight;
  return (
    <>
      <span
        className="coach-ring"
        aria-hidden
        style={{
          position: 'fixed',
          left: box.left - 4,
          top: box.top - 4,
          width: box.width + 8,
          height: box.height + 8,
        }}
      />
      <div
        role="note"
        data-ui-id="coach"
        className="pop"
        style={{
          position: 'fixed',
          zIndex: 30,
          ...(above ? { bottom: window.innerHeight - box.top + 12 } : { top: box.bottom + 12 }),
          left: left - 130,
          width: 260,
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-2)',
          padding: 'var(--space-2) var(--space-2) var(--space-2) var(--space-3)',
          borderRadius: 'var(--radius)',
          background: 'var(--ink)',
          color: 'var(--surface)',
          fontSize: 'var(--text-md)',
          boxShadow: '0 12px 32px rgba(22,33,58,.25)',
        }}
      >
        <span style={{ flex: 1 }}>{text}</span>
        <button
          className="btn ghost"
          data-ui-id="coach.dismiss"
          onClick={onDismiss}
          style={{
            height: 26,
            padding: '0 var(--space-2)',
            color: 'inherit',
            fontSize: 'var(--text-sm)',
          }}
        >
          {last ? 'Got it' : 'Hide tips'}
        </button>
      </div>
    </>
  );
}
