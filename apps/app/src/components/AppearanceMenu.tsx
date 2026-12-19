import { useEffect, useRef, useState } from 'react';
import type { Prefs } from '../prefs';
import { ACCENTS, FONTS, type FontChoice } from '../themes';
import { Icon } from './Icon';

type Patch = Partial<Prefs>;

/** Header popover with every appearance choice. Changes apply at once and stay on this device. */
export function AppearanceMenu({ prefs, onPrefs }: { prefs: Prefs; onPrefs: (p: Patch) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const dark = prefs.theme === 'dark';

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      ref.current?.querySelector<HTMLButtonElement>('[data-ui-id="header.appearance"]')?.focus();
    };
    ref.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        className="btn ghost icon"
        data-ui-id="header.appearance"
        aria-label="Appearance"
        title="Appearance"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="palette" />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Appearance"
          data-ui-id="appearance"
          className="pop"
          style={{
            position: 'absolute',
            right: 0,
            top: 42,
            zIndex: 10,
            width: 280,
            padding: 'var(--space-3)',
            display: 'grid',
            gap: 'var(--space-3)',
            background: 'var(--surface)',
            border: '1px solid var(--line)',
            borderRadius: 'var(--radius)',
            boxShadow: '0 12px 32px rgba(0,0,0,.24)',
            fontSize: 'var(--text-sm)',
          }}
        >
          <Choice
            label="Mode"
            id="mode"
            value={prefs.theme}
            options={[
              ['light', 'Light'],
              ['dark', 'Dark'],
            ]}
            onPick={(theme) => onPrefs({ theme })}
          />
          <Choice
            label="Dark style"
            id="dark"
            value={prefs.darkStyle}
            disabled={!dark}
            options={[
              ['warm', 'Warm graphite'],
              ['graphite', 'Graphite'],
            ]}
            onPick={(darkStyle) => onPrefs({ darkStyle })}
          />
          <Choice
            label="3D view"
            id="viewport"
            value={prefs.viewportStyle}
            disabled={!dark}
            options={[
              ['match', 'Match'],
              ['light', 'Light'],
            ]}
            onPick={(viewportStyle) => onPrefs({ viewportStyle })}
          />
          <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
            <legend style={legend}>Accent</legend>
            <div role="radiogroup" aria-label="Accent" style={{ display: 'flex', gap: 6 }}>
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  role="radio"
                  aria-checked={prefs.accent === a.id}
                  aria-label={a.name}
                  title={a.name}
                  data-ui-id={`appearance.accent.${a.id}`}
                  onClick={() => onPrefs({ accent: a.id })}
                  style={{
                    width: 32,
                    height: 32,
                    padding: 0,
                    borderRadius: 999,
                    cursor: 'pointer',
                    background: a.brand,
                    border: '2px solid var(--surface)',
                    boxShadow:
                      prefs.accent === a.id ? `0 0 0 2px ${a.brand}` : '0 0 0 1px var(--line)',
                  }}
                />
              ))}
            </div>
          </fieldset>
          <Choice
            label="Font"
            id="font"
            value={prefs.font}
            options={Object.entries(FONTS).map(([k, f]) => [k, f.short]) as [FontChoice, string][]}
            titles={{ jakarta: FONTS.jakarta.name, atkinson: FONTS.atkinson.name }}
            onPick={(font) => onPrefs({ font })}
          />
        </div>
      )}
    </div>
  );
}

const legend = {
  padding: 0,
  marginBottom: 6,
  fontSize: 'var(--text-xs)',
  fontWeight: 600,
  color: 'var(--muted)',
} as const;

function Choice<T extends string>({
  label,
  id,
  value,
  options,
  onPick,
  disabled,
  titles,
}: {
  label: string;
  id: string;
  value: T;
  options: [T, string][];
  onPick: (v: T) => void;
  disabled?: boolean;
  titles?: Partial<Record<T, string>>;
}) {
  return (
    <fieldset
      style={{ border: 0, margin: 0, padding: 0, opacity: disabled ? 0.6 : 1 }}
      disabled={disabled}
    >
      <legend style={legend}>
        {label}
        {disabled && <span style={{ fontWeight: 400 }}> · dark mode only</span>}
      </legend>
      <div
        role="radiogroup"
        aria-label={label}
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
          gap: 2,
          padding: 2,
          background: 'var(--soft)',
          borderRadius: 'var(--radius)',
        }}
      >
        {options.map(([v, name]) => (
          <button
            key={v}
            role="radio"
            aria-checked={value === v}
            data-ui-id={`appearance.${id}.${v}`}
            className="btn ghost"
            title={titles?.[v]}
            onClick={() => onPick(v)}
            style={{
              justifyContent: 'center',
              whiteSpace: 'nowrap',
              minWidth: 0,
              background: value === v ? 'var(--surface)' : undefined,
              color: value === v ? 'var(--ink)' : 'var(--muted)',
              fontWeight: value === v ? 600 : 500,
              boxShadow: value === v ? '0 0 0 1px var(--line)' : undefined,
            }}
          >
            {name}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
