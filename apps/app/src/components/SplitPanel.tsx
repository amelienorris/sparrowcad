import {
  PRINTER_PRESETS,
  cutStressWords,
  cutWords,
  fitsWhole,
  smallestJoint,
  type Printer,
  type SplitAdvice,
} from '@sparrowcad/core';
import { useState } from 'react';
import type { Printers } from '../split';
import { Icon } from './Icon';

const field = {
  height: 34,
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius)',
  background: 'var(--surface)',
  padding: '0 8px',
  fontSize: 'var(--text-md)',
  minWidth: 0,
} as const;

const mm = (n: number) => (n >= 100 ? n.toFixed(0) : n.toPrecision(3).replace(/\.?0+$/, ''));
const dims = (d: readonly number[]) => d.map(mm).join(' × ');

/**
 * Split for printing: pick a printer, see if the part fits, and if not pick
 * one of a few ways to cut it. Cuts keep out of stressed places when there
 * is a strength result; pegs line the pieces up when gluing.
 */
export function SplitPanel({
  printers,
  onPrinters,
  advice,
  running,
  error,
  chosen,
  onChoose,
  pegs,
  onPegs,
  hasStress,
  onCheckStrength,
  exporting,
  onExport,
  onClose,
}: {
  printers: Printers;
  onPrinters: (p: Printers) => void;
  advice: SplitAdvice | null;
  running: boolean;
  error: { message: string; hint: string } | null;
  chosen: number;
  onChoose: (i: number) => void;
  pegs: boolean;
  onPegs: (on: boolean) => void;
  /** Whether a strength result for this body is there to steer the cuts. */
  hasStress: boolean;
  onCheckStrength: () => void;
  exporting: boolean;
  onExport: () => void;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const active = printers.list.find((p) => p.id === printers.active) ?? printers.list[0]!;
  const others = advice
    ? printers.list.filter((p) => p !== active && fitsWhole(advice.size, p.bed))
    : [];
  const plan = advice?.plans[chosen] ?? null;

  const setPrinter = (id: string, patch: Partial<Printer>) =>
    onPrinters({
      ...printers,
      list: printers.list.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    });
  const addPrinter = () => {
    const id = `p${Date.now().toString(36)}`;
    onPrinters({
      list: [...printers.list, { ...PRINTER_PRESETS[0]!, id, name: 'New printer' }],
      active: id,
    });
  };
  const removePrinter = (id: string) => {
    const list = printers.list.filter((p) => p.id !== id);
    onPrinters({ list, active: printers.active === id ? list[0]!.id : printers.active });
  };

  return (
    <aside
      aria-label="Split for printing"
      data-ui-id="split"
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
        <strong style={{ fontSize: 'var(--text-lg)', flex: 1 }}>Split for printing</strong>
        <button
          className="btn ghost icon"
          data-ui-id="split.close"
          aria-label="Close"
          title="Close"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>

      <div style={{ display: 'grid', gap: 4 }}>
        <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>Printer</span>
        <div style={{ display: 'flex', gap: 8 }}>
          <select
            data-ui-id="split.printer"
            aria-label="Printer"
            value={active.id}
            onChange={(e) => onPrinters({ ...printers, active: e.target.value })}
            style={{ ...field, flex: 1 }}
          >
            {printers.list.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {dims(p.bed)} mm
              </option>
            ))}
          </select>
          <button
            className={editing ? 'btn cta' : 'btn'}
            data-ui-id="split.printers.edit"
            onClick={() => setEditing(!editing)}
          >
            {editing ? 'Done' : 'Edit'}
          </button>
        </div>
      </div>

      {editing && (
        <div data-ui-id="split.printers" style={{ display: 'grid', gap: 10 }}>
          {printers.list.map((p) => (
            <div key={p.id} style={{ display: 'grid', gap: 4 }}>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  data-ui-id={`split.printer.name:${p.id}`}
                  aria-label="Printer name"
                  value={p.name}
                  onChange={(e) => setPrinter(p.id, { name: e.target.value })}
                  style={{ ...field, flex: 1 }}
                />
                <button
                  className="btn ghost icon"
                  data-ui-id={`split.printer.remove:${p.id}`}
                  aria-label={`Remove ${p.name}`}
                  title="Remove"
                  disabled={printers.list.length === 1}
                  onClick={() => removePrinter(p.id)}
                >
                  <Icon name="trash" />
                </button>
              </div>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                {(['Width', 'Depth', 'Height'] as const).map((label, a) => (
                  <input
                    key={label}
                    data-ui-id={`split.printer.bed:${p.id}:${'xyz'[a]}`}
                    aria-label={`${label} (mm)`}
                    title={`${label} (mm)`}
                    type="number"
                    min={10}
                    step={1}
                    value={p.bed[a]}
                    onChange={(e) => {
                      const bed = [...p.bed] as Printer['bed'];
                      bed[a] = Math.max(1, Number(e.target.value) || 0);
                      setPrinter(p.id, { bed });
                    }}
                    style={{ ...field, width: 0, flex: 1 }}
                  />
                ))}
                <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)' }}>mm</span>
              </div>
            </div>
          ))}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="btn" data-ui-id="split.printers.add" onClick={addPrinter}>
              <Icon name="plus" /> Add printer
            </button>
            <select
              data-ui-id="split.printers.preset"
              aria-label="Use a common size"
              value=""
              onChange={(e) => {
                const preset = PRINTER_PRESETS.find((p) => p.id === e.target.value);
                if (preset) setPrinter(active.id, { bed: [...preset.bed] });
              }}
              style={{ ...field, flex: 1 }}
            >
              <option value="">Common sizes…</option>
              {PRINTER_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {advice && (
        <span data-ui-id="split.size" style={{ fontSize: 'var(--text-sm)', color: 'var(--muted)' }}>
          Part is {dims(advice.size)} mm.
        </span>
      )}

      {running && (
        <span style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 'var(--text-sm)' }}>
          <span className="spinner" aria-hidden /> Finding cuts…
        </span>
      )}

      {error && !running && (
        <p role="alert" data-ui-id="split.error" style={{ margin: 0, color: 'var(--redtext)' }}>
          {error.message} <span style={{ color: 'var(--muted)' }}>{error.hint}</span>
        </p>
      )}

      {advice?.whole && !running && (
        <strong data-ui-id="split.fits">
          Fits in one piece
          {advice.whole.onBed[2] !== 2 ? ', laid on its side.' : '.'}
        </strong>
      )}

      {advice && !advice.whole && !running && (
        <>
          <strong data-ui-id="split.toobig">Too big for {active.name}. Pick a split:</strong>
          {others.length > 0 && (
            <span data-ui-id="split.otherfits" style={{ fontSize: 'var(--text-sm)' }}>
              Fits whole on {others.map((p) => p.name).join(', ')}.
            </span>
          )}
          <div role="radiogroup" aria-label="Ways to split" style={{ display: 'grid', gap: 8 }}>
            {advice.plans.map((p, i) => {
              const stress = cutStressWords(p);
              const joint = smallestJoint(p);
              const on = i === chosen;
              return (
                <button
                  key={i}
                  role="radio"
                  aria-checked={on}
                  data-ui-id={`split.plan:${i}`}
                  onClick={() => onChoose(i)}
                  style={{
                    textAlign: 'left',
                    display: 'grid',
                    gap: 2,
                    padding: '10px 12px',
                    borderRadius: 'var(--radius)',
                    cursor: 'pointer',
                    background: on ? 'var(--bluetint)' : 'var(--surface)',
                    border: on ? '2px solid var(--brand)' : '1px solid var(--line)',
                    color: 'inherit',
                    font: 'inherit',
                  }}
                >
                  <strong>
                    {p.pieces} pieces{i === 0 ? ' · best' : ''}
                  </strong>
                  <span style={{ fontSize: 'var(--text-sm)' }}>
                    {cutWords(p)}
                    {p.onBed[2] !== 2 ? ', laid on its side' : ''}
                  </span>
                  {stress && (
                    <span
                      style={{
                        fontSize: 'var(--text-xs)',
                        color: stress.startsWith('A cut goes') ? 'var(--redtext)' : 'var(--muted)',
                      }}
                    >
                      {stress}
                    </span>
                  )}
                  {joint !== null && (
                    <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)' }}>
                      Smallest joint {mm(joint)} mm²
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {!hasStress && (
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)' }}>
              Cuts avoid thin spots and corners.{' '}
              <button
                className="btn ghost"
                data-ui-id="split.strength"
                onClick={onCheckStrength}
                style={{
                  padding: 0,
                  height: 'auto',
                  fontSize: 'inherit',
                  textDecoration: 'underline',
                }}
              >
                Check strength
              </button>{' '}
              to keep them out of stressed places too.
            </span>
          )}

          <label
            style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}
          >
            <input
              type="checkbox"
              data-ui-id="split.pegs"
              checked={pegs}
              onChange={(e) => onPegs(e.target.checked)}
            />
            Add pegs to line up the pieces
          </label>
          {pegs && plan && (
            <span
              data-ui-id="split.pegcount"
              style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)', marginTop: -8 }}
            >
              {plan.pegs.length
                ? `${plan.pegs.length} ${plan.pegs.length === 1 ? 'peg' : 'pegs'}, printed on the pieces.`
                : 'No joint is thick enough for a peg.'}
              {plan.pegs.length > 0 && plan.unpegged > 0
                ? ` ${plan.unpegged} thin ${plan.unpegged === 1 ? 'joint has' : 'joints have'} none.`
                : ''}
            </span>
          )}

          <button
            className="btn cta"
            data-ui-id="split.export"
            disabled={!plan || exporting}
            onClick={onExport}
          >
            {exporting ? <span className="spinner" aria-hidden /> : <Icon name="download" />}
            {exporting ? 'Cutting…' : 'Export pieces (3MF)'}
          </button>
        </>
      )}
    </aside>
  );
}
