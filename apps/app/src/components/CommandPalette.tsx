import { useEffect, useMemo, useRef, useState } from 'react';
import { search, type PaletteAction } from '../palette';

/** Ctrl/Cmd+K finder for every action in the workspace. */
export function CommandPalette({
  actions,
  onClose,
}: {
  actions: PaletteAction[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const results = useMemo(() => search(actions, query), [actions, query]);
  const current = results[Math.min(index, results.length - 1)];

  useEffect(() => input.current?.focus(), []);
  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const runAction = (a: PaletteAction | undefined) => {
    if (!a || a.disabledReason) return;
    onClose();
    a.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = (d: number) => {
      e.preventDefault();
      if (results.length)
        setIndex((i) => (Math.min(i, results.length - 1) + d + results.length) % results.length);
    };
    if (e.key === 'ArrowDown') step(1);
    else if (e.key === 'ArrowUp') step(-1);
    else if (e.key === 'Enter') {
      e.preventDefault();
      runAction(current);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  let lastGroup = '';
  return (
    <div
      data-ui-id="palette.backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50,
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'flex-start',
        paddingTop: '14vh',
        background: 'rgba(22,33,58,.28)',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        data-ui-id="palette"
        className="pop"
        onKeyDown={onKeyDown}
        style={{
          width: 'min(560px, calc(100vw - 32px))',
          background: 'var(--surface)',
          border: '1px solid var(--line)',
          borderRadius: 'var(--radius)',
          boxShadow: '0 24px 64px rgba(22,33,58,.28)',
          overflow: 'hidden',
        }}
      >
        <input
          ref={input}
          data-ui-id="palette.input"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={current ? `palette-${current.id}` : undefined}
          aria-label="Search actions"
          placeholder="What do you want to do?"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{
            width: '100%',
            height: 52,
            padding: '0 18px',
            border: 0,
            borderBottom: '1px solid var(--line)',
            background: 'transparent',
            fontSize: 15,
            outline: 'none',
          }}
        />
        <div
          ref={list}
          id="palette-list"
          role="listbox"
          aria-label="Actions"
          style={{ maxHeight: 360, overflowY: 'auto', padding: 6 }}
        >
          {results.length === 0 && (
            <p style={{ margin: 0, padding: '14px 12px', fontSize: 13, color: 'var(--muted)' }}>
              No matches. Try another word.
            </p>
          )}
          {results.map((a) => {
            const header = !query && a.group !== lastGroup ? a.group : null;
            lastGroup = a.group;
            const selected = a === current;
            return (
              <div key={a.id}>
                {header && (
                  <div
                    style={{
                      padding: '8px 12px 4px',
                      fontSize: 'var(--text-xs)',
                      fontWeight: 600,
                      color: 'var(--muted)',
                      textTransform: 'uppercase',
                      letterSpacing: '.04em',
                    }}
                  >
                    {header}
                  </div>
                )}
                <div
                  id={`palette-${a.id}`}
                  role="option"
                  aria-selected={selected}
                  aria-disabled={!!a.disabledReason}
                  data-ui-id={`palette.item.${a.id}`}
                  onMouseMove={() => setIndex(results.indexOf(a))}
                  onClick={() => runAction(a)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    padding: '9px 12px',
                    borderRadius: 'var(--radius)',
                    cursor: a.disabledReason ? 'default' : 'pointer',
                    background: selected ? 'var(--hover)' : 'transparent',
                    opacity: a.disabledReason ? 0.55 : 1,
                    fontSize: 13,
                  }}
                >
                  <span style={{ fontWeight: 500 }}>{a.title}</span>
                  {a.disabledReason && (
                    <span style={{ fontSize: 12, color: 'var(--muted)' }}>{a.disabledReason}</span>
                  )}
                  {query && (
                    <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)' }}>
                      {a.group}
                    </span>
                  )}
                  {a.shortcut && (
                    <kbd
                      style={{
                        marginLeft: 'auto',
                        fontFamily: 'inherit',
                        fontSize: 'var(--text-xs)',
                        color: 'var(--muted)',
                      }}
                    >
                      {a.shortcut}
                    </kbd>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
