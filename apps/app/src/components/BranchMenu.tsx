import { branchesOf, type SparrowDocument } from '@sparrowcad/core';
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';

/**
 * The branch switcher next to the document name: switch, make, merge and
 * delete branches of the part's history.
 */
export function BranchMenu({
  doc,
  onCreate,
  onSwitch,
  onMerge,
  onDelete,
}: {
  doc: SparrowDocument;
  onCreate: (name: string) => void;
  onSwitch: (id: string) => void;
  onMerge: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [naming, setNaming] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const b = branchesOf(doc);
  const active = b.list.find((x) => x.id === b.active)!;
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', down);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('keydown', key);
    };
  }, [open]);
  useEffect(() => {
    if (!open) setNaming(null);
  }, [open]);
  const taken = (n: string) =>
    b.list.some((x) => x.name.trim().toLowerCase() === n.trim().toLowerCase());

  return (
    <div ref={box} style={{ position: 'relative' }}>
      <button
        className="btn ghost"
        data-ui-id="header.branch"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Branches"
        onClick={() => setOpen((o) => !o)}
        style={{ height: 32, padding: '0 8px', gap: 6 }}
      >
        <Icon name="branch" /> {active.name}
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <div
          role="menu"
          className="pop"
          style={{
            position: 'absolute',
            left: 0,
            top: 40,
            zIndex: 10,
            width: 260,
            padding: 6,
            background: 'var(--surface)',
            border: '1px solid var(--line)',
            borderRadius: 'var(--radius)',
            boxShadow: '0 12px 32px rgba(22,33,58,.18)',
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          {b.list.map((x) => (
            <div key={x.id} style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <button
                role="menuitemradio"
                aria-checked={x.id === b.active}
                className="btn ghost"
                data-ui-id={`branch.switch:${x.name}`}
                style={{ flex: 1, justifyContent: 'flex-start', height: 32 }}
                onClick={() => {
                  setOpen(false);
                  if (x.id !== b.active) onSwitch(x.id);
                }}
              >
                <span style={{ width: 14 }} aria-hidden>
                  {x.id === b.active ? '✓' : ''}
                </span>
                {x.name}
              </button>
              {x.id !== b.active && (
                <>
                  <button
                    className="btn ghost"
                    data-ui-id={`branch.merge:${x.name}`}
                    title={`Bring ${x.name}'s changes into ${active.name}`}
                    style={{ height: 32, padding: '0 8px' }}
                    onClick={() => {
                      setOpen(false);
                      onMerge(x.id);
                    }}
                  >
                    Merge
                  </button>
                  <button
                    className="btn ghost icon"
                    data-ui-id={`branch.delete:${x.name}`}
                    aria-label={`Delete branch ${x.name}`}
                    title={`Delete ${x.name}`}
                    style={{ width: 32, height: 32 }}
                    onClick={() => onDelete(x.id)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </>
              )}
            </div>
          ))}
          <div style={{ height: 1, background: 'var(--line)', margin: '4px 0' }} />
          {naming === null ? (
            <button
              role="menuitem"
              className="btn ghost"
              data-ui-id="branch.new"
              style={{ justifyContent: 'flex-start', height: 32 }}
              onClick={() => setNaming('')}
            >
              <Icon name="plus" size={14} /> New branch from {active.name}
            </button>
          ) : (
            <form
              style={{ display: 'flex', gap: 4 }}
              onSubmit={(e) => {
                e.preventDefault();
                if (!naming.trim() || taken(naming)) return;
                setOpen(false);
                onCreate(naming.trim());
              }}
            >
              <input
                autoFocus
                aria-label="Branch name"
                data-ui-id="branch.name"
                placeholder="Name, like Taller"
                value={naming}
                onChange={(e) => setNaming(e.target.value)}
                style={{ flex: 1, minWidth: 0, height: 32 }}
              />
              <button
                className="btn cta"
                data-ui-id="branch.create"
                disabled={!naming.trim() || taken(naming)}
                title={taken(naming) ? 'That name is taken' : undefined}
                style={{ height: 32 }}
              >
                Make
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
