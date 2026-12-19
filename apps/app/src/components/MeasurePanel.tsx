import { Icon } from './Icon';
import type { MeasurePick, Reading } from '../measure';

export interface Pin {
  key: string;
  picks: MeasurePick[];
  reading: Reading | null;
}

const what = (p: MeasurePick) =>
  p.kind === 'face' ? 'Face' : p.kind === 'edge' ? 'Edge' : 'Corner';

/** The measure tool's card: what is picked, the readings, and pinned ones. */
export function MeasurePanel({
  picks,
  reading,
  pins,
  onPin,
  onUnpin,
  onClear,
  onClose,
}: {
  picks: readonly MeasurePick[];
  reading: Reading | null;
  pins: readonly Pin[];
  onPin: () => void;
  onUnpin: (key: string) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  return (
    <div role="dialog" aria-label="Measure" data-ui-id="measure" className="pop measure-panel">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <strong style={{ flex: 1 }}>Measure</strong>
        <button
          className="btn icon"
          data-ui-id="measure.close"
          aria-label="Close measure"
          title="Close (Esc)"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <p style={{ margin: 0, color: 'var(--muted)', fontSize: 'var(--text-sm)' }}>
        {picks.length === 0
          ? 'Click a face, edge or corner.'
          : picks.length === 1
            ? `${what(picks[0]!)} picked. Click another to measure between them.`
            : `${what(picks[0]!)} to ${what(picks[1]!).toLowerCase()}`}
      </p>
      {reading?.problem && (
        <p role="alert" style={{ margin: 0, color: 'var(--redtext)' }}>
          {reading.problem}
        </p>
      )}
      {reading && reading.rows.length > 0 && (
        <dl className="measure-rows" data-ui-id="measure.result">
          {reading.rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {picks.length > 0 && (
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            className="btn"
            data-ui-id="measure.pin"
            disabled={!reading?.line}
            onClick={onPin}
          >
            <Icon name="pin" /> Pin
          </button>
          <button className="btn ghost" data-ui-id="measure.clear" onClick={onClear}>
            Clear
          </button>
        </div>
      )}
      {pins.length > 0 && (
        <ul className="measure-pins" data-ui-id="measure.pins">
          {pins.map((p) => (
            <li key={p.key}>
              <span>
                {p.reading?.problem ?? p.reading?.rows.map(([k, v]) => `${k} ${v}`).join(' · ')}
              </span>
              <button
                className="btn icon"
                data-ui-id={`measure.unpin.${p.key}`}
                aria-label="Remove pinned measurement"
                onClick={() => onUnpin(p.key)}
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
