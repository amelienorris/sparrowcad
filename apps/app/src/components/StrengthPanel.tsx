import { MATERIALS, safetyWords, type FeaResult, type Material } from '@sparrowcad/core';
import { Icon } from './Icon';

export type LoadDirection = 'down' | 'up' | '+x' | '-x' | '+y' | '-y';

export const DIRECTIONS: Record<LoadDirection, { label: string; v: [number, number, number] }> = {
  down: { label: 'Down', v: [0, 0, -1] },
  up: { label: 'Up', v: [0, 0, 1] },
  '+x': { label: 'Along +X', v: [1, 0, 0] },
  '-x': { label: 'Along −X', v: [-1, 0, 0] },
  '+y': { label: 'Along +Y', v: [0, 1, 0] },
  '-y': { label: 'Along −Y', v: [0, -1, 0] },
};

export interface StrengthSetup {
  material: Material;
  fixed: string[];
  loaded: string[];
  force: number;
  direction: LoadDirection;
}

const field = {
  height: 34,
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius)',
  background: 'var(--surface)',
  padding: '0 8px',
  fontSize: 'var(--text-md)',
} as const;

const fmt = (n: number, d = 2) => (n >= 100 ? n.toFixed(0) : n.toPrecision(d + 1));

/**
 * Check strength: hold some faces, push on others, see where it hurts.
 * A quick look, not a certificate; the note says so once.
 */
export function StrengthPanel({
  setup,
  onChange,
  picking,
  onPick,
  onDonePicking,
  pickedCount,
  running,
  result,
  error,
  showColors,
  onShowColors,
  onRun,
  onClose,
}: {
  setup: StrengthSetup;
  onChange: (s: StrengthSetup) => void;
  /** Which face list is being picked, if any. */
  picking: 'fixed' | 'loaded' | null;
  onPick: (which: 'fixed' | 'loaded') => void;
  onDonePicking: () => void;
  /** Faces picked so far in the list being picked. */
  pickedCount: number;
  running: boolean;
  result: FeaResult | null;
  error: { message: string; hint: string } | null;
  showColors: boolean;
  onShowColors: (on: boolean) => void;
  onRun: () => void;
  onClose: () => void;
}) {
  const ready = setup.fixed.length > 0 && setup.loaded.length > 0 && setup.force > 0;
  const pickRow = (which: 'fixed' | 'loaded', label: string, empty: string) => {
    const on = picking === which;
    const n = on ? pickedCount : setup[which].length;
    return (
      <div style={{ display: 'grid', gap: 4 }}>
        <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>{label}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            data-ui-id={`strength.${which}.count`}
            style={{ flex: 1, fontSize: 'var(--text-sm)', color: n ? undefined : 'var(--muted)' }}
          >
            {n ? `${n} ${n === 1 ? 'face' : 'faces'}` : empty}
          </span>
          <button
            className={on ? 'btn cta' : 'btn'}
            data-ui-id={`strength.pick:${which}`}
            onClick={() => (on ? onDonePicking() : onPick(which))}
          >
            {on ? 'Done' : n ? 'Change' : 'Pick'}
          </button>
        </div>
      </div>
    );
  };
  return (
    <aside
      aria-label="Check strength"
      data-ui-id="strength"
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
        <strong style={{ fontSize: 'var(--text-lg)', flex: 1 }}>Check strength</strong>
        <button
          className="btn ghost icon"
          data-ui-id="strength.close"
          aria-label="Close"
          title="Close"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <label style={{ display: 'grid', gap: 4, fontSize: 'var(--text-sm)', fontWeight: 600 }}>
        Material
        <select
          data-ui-id="strength.material"
          value={setup.material.id}
          onChange={(e) =>
            onChange({ ...setup, material: MATERIALS.find((m) => m.id === e.target.value)! })
          }
          style={field}
        >
          {MATERIALS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      {pickRow('fixed', 'Held still', 'Pick where it is bolted or glued')}
      {pickRow('loaded', 'Pushed on', 'Pick where the force goes')}
      <div style={{ display: 'flex', gap: 8 }}>
        <label
          style={{ display: 'grid', gap: 4, fontSize: 'var(--text-sm)', fontWeight: 600, flex: 1 }}
        >
          Force (N)
          <input
            data-ui-id="strength.force"
            type="number"
            min={0}
            step={1}
            value={setup.force}
            onChange={(e) => onChange({ ...setup, force: Number(e.target.value) })}
            style={{ ...field, width: '100%' }}
          />
        </label>
        <label
          style={{ display: 'grid', gap: 4, fontSize: 'var(--text-sm)', fontWeight: 600, flex: 1 }}
        >
          Direction
          <select
            data-ui-id="strength.direction"
            value={setup.direction}
            onChange={(e) => onChange({ ...setup, direction: e.target.value as LoadDirection })}
            style={field}
          >
            {Object.entries(DIRECTIONS).map(([k, d]) => (
              <option key={k} value={k}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)', marginTop: -8 }}>
        10 N is about the weight of 1 kg.
      </span>
      <button
        className="btn cta"
        data-ui-id="strength.run"
        disabled={!ready || running || picking !== null}
        onClick={onRun}
      >
        {running ? <span className="spinner" aria-hidden /> : null}
        {running ? 'Checking…' : 'Check'}
      </button>
      {error && (
        <p role="alert" data-ui-id="strength.error" style={{ margin: 0, color: 'var(--redtext)' }}>
          {error.message} <span style={{ color: 'var(--muted)' }}>{error.hint}</span>
        </p>
      )}
      {result && !running && (
        <div data-ui-id="strength.result" style={{ display: 'grid', gap: 8 }}>
          <strong
            data-ui-id="strength.verdict"
            style={{ color: result.safety < 1 ? 'var(--redtext)' : undefined }}
          >
            {safetyWords(result.safety)}
          </strong>
          <dl
            style={{
              margin: 0,
              display: 'grid',
              gridTemplateColumns: 'auto 1fr',
              gap: '4px 12px',
              fontSize: 'var(--text-sm)',
            }}
          >
            <dt style={{ color: 'var(--muted)' }}>Highest stress</dt>
            <dd style={{ margin: 0 }} data-ui-id="strength.stress">
              {fmt(result.maxStress)} MPa of {setup.material.yield}
            </dd>
            <dt style={{ color: 'var(--muted)' }}>Bends by</dt>
            <dd style={{ margin: 0 }} data-ui-id="strength.deflection">
              {fmt(result.maxDisplacement)} mm
            </dd>
            <dt style={{ color: 'var(--muted)' }}>Safety factor</dt>
            <dd style={{ margin: 0 }} data-ui-id="strength.safety">
              {Number.isFinite(result.safety) ? fmt(result.safety) : '∞'}
            </dd>
          </dl>
          <label
            style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}
          >
            <input
              type="checkbox"
              data-ui-id="strength.colors"
              checked={showColors}
              onChange={(e) => onShowColors(e.target.checked)}
            />
            Colour the model by stress
          </label>
          {showColors && (
            <div data-ui-id="strength.legend" style={{ display: 'grid', gap: 2 }}>
              <span
                aria-hidden
                style={{
                  height: 8,
                  borderRadius: 4,
                  background:
                    'linear-gradient(90deg, rgb(59,107,219), rgb(51,191,153), rgb(242,204,64), rgb(219,61,51))',
                }}
              />
              <span
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 'var(--text-xs)',
                  color: 'var(--muted)',
                }}
              >
                <span>0</span>
                <span>{fmt(result.maxStress)} MPa</span>
              </span>
            </div>
          )}
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)' }}>
            A quick estimate from {result.cells.toLocaleString()} cubes of {fmt(result.cell, 1)} mm.
            Printed parts are weaker across layers.
          </span>
        </div>
      )}
    </aside>
  );
}
