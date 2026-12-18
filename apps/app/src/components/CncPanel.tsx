import type { CamResult, CamSettings } from '@sparrowcad/core';
import { Icon } from './Icon';

const field = {
  height: 34,
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius)',
  background: 'var(--surface)',
  padding: '0 8px',
  fontSize: 'var(--text-md)',
  width: '100%',
} as const;

const label = {
  display: 'grid',
  gap: 4,
  fontSize: 'var(--text-sm)',
  fontWeight: 600,
  flex: 1,
  minWidth: 0,
} as const;

const minutes = (m: number) =>
  m < 1
    ? 'under a minute'
    : m < 90
      ? `about ${Math.round(m)} min`
      : `about ${(m / 60).toFixed(1)} h`;

/**
 * CNC toolpaths: tool and feeds in, a preview and G-code out. Paths remake
 * themselves as the numbers change, so there is no run button.
 */
export function CncPanel({
  settings,
  onChange,
  running,
  result,
  error,
  onSave,
  onClose,
}: {
  settings: CamSettings;
  onChange: (s: CamSettings) => void;
  running: boolean;
  result: CamResult | null;
  error: { message: string; hint: string } | null;
  onSave: () => void;
  onClose: () => void;
}) {
  const num = (
    id: string,
    text: string,
    key: keyof CamSettings,
    opts: { step: number; min?: number; max?: number; scale?: number } = { step: 0.1 },
  ) => {
    const scale = opts.scale ?? 1;
    return (
      <label style={label}>
        {text}
        <input
          data-ui-id={`cnc.${id}`}
          type="number"
          min={opts.min ?? 0}
          max={opts.max}
          step={opts.step}
          value={Math.round((settings[key] as number) * scale * 1000) / 1000}
          onChange={(e) => onChange({ ...settings, [key]: Number(e.target.value) / scale })}
          style={field}
        />
      </label>
    );
  };
  return (
    <aside
      aria-label="CNC toolpaths"
      data-ui-id="cnc"
      className="pop"
      style={{
        position: 'absolute',
        top: 52,
        right: 0,
        bottom: 0,
        width: 320,
        maxWidth: '100%',
        zIndex: 22,
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        padding: 16,
        overflow: 'auto',
        background: 'var(--surface)',
        borderLeft: '1px solid var(--line)',
        boxShadow: '-12px 0 32px rgba(22,33,58,.10)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center' }}>
        <strong style={{ fontSize: 'var(--text-lg)', flex: 1 }}>CNC toolpaths</strong>
        <button
          className="btn ghost icon"
          data-ui-id="cnc.close"
          aria-label="Close"
          title="Close"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        {num('tool', 'Tool (mm)', 'tool', { step: 0.1, min: 0.1 })}
        {num('stepdown', 'Depth per pass', 'stepdown', { step: 0.1, min: 0.1 })}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        {num('stepover', 'Stepover (%)', 'stepover', { step: 5, min: 5, max: 50, scale: 100 })}
        {num('spindle', 'Spindle (rpm)', 'spindle', { step: 1000, min: 0 })}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        {num('feed', 'Feed (mm/min)', 'feed', { step: 50, min: 1 })}
        {num('plunge', 'Plunge (mm/min)', 'plunge', { step: 10, min: 1 })}
      </div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}>
        <input
          type="checkbox"
          data-ui-id="cnc.cutout"
          checked={settings.cutOut}
          onChange={(e) => onChange({ ...settings, cutOut: e.target.checked })}
        />
        Cut it out of a sheet
      </label>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}>
        <input
          type="checkbox"
          data-ui-id="cnc.climb"
          checked={settings.climb}
          onChange={(e) => onChange({ ...settings, climb: e.target.checked })}
        />
        Climb milling
      </label>
      {error && (
        <p role="alert" data-ui-id="cnc.error" style={{ margin: 0, color: 'var(--redtext)' }}>
          {error.message} <span style={{ color: 'var(--muted)' }}>{error.hint}</span>
        </p>
      )}
      {running && !result && (
        <span style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 'var(--text-sm)' }}>
          <span className="spinner" aria-hidden /> Working out paths…
        </span>
      )}
      {result && !error && (
        <div
          data-ui-id="cnc.result"
          aria-busy={running}
          style={{ display: 'grid', gap: 8, opacity: running ? 0.6 : 1 }}
        >
          <strong data-ui-id="cnc.summary">
            {result.levels} {result.levels === 1 ? 'pass' : 'passes'}, {minutes(result.minutes)}
          </strong>
          {result.missed >= 1 && (
            <p data-ui-id="cnc.missed" style={{ margin: 0, color: 'var(--redtext)' }}>
              About {Math.round(result.missed)} mm² is too narrow for this tool.{' '}
              <span style={{ color: 'var(--muted)' }}>Try a smaller one.</span>
            </p>
          )}
          <p
            data-ui-id="cnc.zero"
            style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--muted)' }}
          >
            Zero X and Y on the front-left corner of the part, Z on its top.
            {settings.cutOut ? ' Hold the part down: the last pass cuts it free.' : ''}
          </p>
          <button className="btn cta" data-ui-id="cnc.save" disabled={running} onClick={onSave}>
            <Icon name="download" /> Save G-code
          </button>
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)' }}>
            Walls within about {result.cell.toFixed(2)} mm. Check the paths before you cut.
          </span>
        </div>
      )}
    </aside>
  );
}
