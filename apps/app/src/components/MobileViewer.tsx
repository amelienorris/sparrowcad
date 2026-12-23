import { useState, type ReactNode } from 'react';
import {
  switchVariant,
  type Command,
  type FeatureStatus,
  type Id,
  type SparrowDocument,
} from '@sparrowcad/core';
import type { MeasureResult } from '@sparrowcad/protocol';
import { Icon } from './Icon';
import { describeFeature } from './FeatureTree';

const PLA_DENSITY = 1.24; // g/cm³
const mm = (n: number) => String(Math.round(n * 10) / 10);

/**
 * Phones: look, don't edit. The model fills the screen (drag to turn, pinch
 * to zoom); a sheet underneath has its size, its variants, the feature list
 * and exports. The full editor is one tap away for a tablet held sideways.
 */
export function MobileViewer({
  doc,
  logo,
  viewport,
  measure,
  status,
  building,
  exporting,
  onOpen,
  onExport,
  onRun,
  onFit,
  onEditor,
  message,
  account,
}: {
  doc: SparrowDocument;
  logo: ReactNode;
  /** The 3D view, already set up. */
  viewport: ReactNode;
  measure: MeasureResult | null;
  status: ReadonlyMap<Id, FeatureStatus> | null;
  building: boolean;
  exporting: boolean;
  onOpen: () => void;
  onExport: (format: 'stl' | '3mf' | 'step') => void;
  onRun: (commands: Command[], label: string) => boolean;
  onFit: () => void;
  onEditor: () => void;
  /** The latest notice or error, shown over the model. */
  message: { text: string; bad: boolean } | null;
  /** On the hosted copy: opens saved builds, and says if this one is saved there. */
  account: { onBuilds: () => void; status: string | null } | null;
}) {
  const [open, setOpen] = useState(false);
  const part = doc.part;
  const size = measure && measure.bbox.max.map((x, i) => x - measure.bbox.min[i]!);
  const features = part.features.filter((f) => f.type !== 'sketch');
  return (
    <div
      data-ui-id="mobile"
      style={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column' }}
    >
      <header
        style={{
          height: 52,
          flex: 'none',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 8px 0 12px',
          background: 'var(--surface)',
          borderBottom: '1px solid var(--line)',
        }}
      >
        {logo}
        <strong
          data-ui-id="mobile.name"
          style={{
            flex: 1,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: 'var(--text-lg)',
            lineHeight: 1.2,
          }}
        >
          {doc.name}
          {account?.status && (
            <small
              data-ui-id="mobile.saved"
              style={{
                display: 'block',
                fontSize: 'var(--text-xs)',
                fontWeight: 400,
                color: 'var(--muted)',
              }}
            >
              {account.status}
            </small>
          )}
        </strong>
        <button
          className="btn ghost"
          data-ui-id="mobile.open"
          onClick={onOpen}
          style={{ height: 44 }}
        >
          <Icon name="open" size={22} />
          Open
        </button>
        {account && (
          <button
            className="btn ghost icon"
            data-ui-id="mobile.account"
            aria-label="Account and saved builds"
            aria-haspopup="dialog"
            onClick={account.onBuilds}
            style={{ width: 44, height: 44 }}
          >
            <Icon name="account" size={24} />
          </button>
        )}
      </header>
      <main style={{ flex: 1, minHeight: 0, position: 'relative' }}>
        {viewport}
        <button
          className="btn icon"
          data-ui-id="mobile.fit"
          aria-label="Fit to screen"
          title="Fit to screen"
          onClick={onFit}
          style={{
            position: 'absolute',
            top: 12,
            right: 12,
            zIndex: 2,
            background: 'var(--surface)',
          }}
        >
          <Icon name="fit" />
        </button>
        {message && (
          <div
            role={message.bad ? 'alert' : 'status'}
            data-ui-id="mobile.message"
            style={{
              position: 'absolute',
              left: 12,
              right: 64,
              top: 12,
              zIndex: 2,
              padding: '8px 12px',
              borderRadius: 'var(--radius)',
              background: 'var(--surface)',
              border: '1px solid var(--line)',
              color: message.bad ? 'var(--redtext)' : undefined,
              fontSize: 'var(--text-sm)',
            }}
          >
            {message.text}
          </div>
        )}
        {!measure && !building && (
          <div
            style={{
              position: 'absolute',
              inset: '40% 24px auto',
              display: 'grid',
              justifyItems: 'center',
              gap: 12,
              textAlign: 'center',
              color: 'var(--muted)',
            }}
          >
            {account
              ? 'Open a saved build or a .spcad file.'
              : 'Open a .spcad file to look at it here.'}
            {account && (
              <button
                className="btn cta"
                data-ui-id="mobile.builds"
                onClick={account.onBuilds}
                style={{ height: 44 }}
              >
                Your builds
              </button>
            )}
          </div>
        )}
      </main>
      <section
        data-ui-id="mobile.sheet"
        data-open={open}
        aria-label="Part details"
        style={{
          flex: 'none',
          maxHeight: open ? '60%' : undefined,
          overflow: 'auto',
          background: 'var(--surface)',
          borderTop: '1px solid var(--line)',
          borderRadius: 'var(--radius-lg) var(--radius-lg) 0 0',
          boxShadow: '0 -8px 24px rgba(22,33,58,.10)',
          padding: '6px 16px calc(12px + env(safe-area-inset-bottom))',
          display: 'grid',
          gap: 12,
        }}
      >
        <button
          className="btn ghost"
          data-ui-id="mobile.details"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          style={{ display: 'grid', gap: 2, justifyItems: 'start', height: 'auto', padding: 6 }}
        >
          <span
            aria-hidden
            style={{
              justifySelf: 'center',
              width: 36,
              height: 4,
              borderRadius: 2,
              background: 'var(--line)',
              marginBottom: 4,
            }}
          />
          <span data-ui-id="mobile.size" style={{ fontSize: 'var(--text-md)', fontWeight: 600 }}>
            {building ? 'Building…' : size ? `${size.map(mm).join(' × ')} mm` : 'No solid yet'}
          </span>
          {measure && (
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--muted)' }}>
              {(measure.volume / 1000).toFixed(2)} cm³ ·{' '}
              {((measure.volume / 1000) * PLA_DENSITY).toFixed(1)} g PLA · {features.length}{' '}
              {features.length === 1 ? 'feature' : 'features'}
            </span>
          )}
        </button>
        {open && (
          <>
            {!!part.variants?.length && (
              <label style={{ display: 'grid', gap: 4, fontSize: 'var(--text-sm)' }}>
                Variant
                <select
                  data-ui-id="mobile.variant"
                  value={part.variant ?? ''}
                  onChange={(e) =>
                    e.target.value &&
                    onRun(switchVariant(part, e.target.value), `Switch to ${e.target.value}`)
                  }
                  style={{
                    height: 40,
                    borderRadius: 'var(--radius)',
                    border: '1px solid var(--line)',
                    background: 'var(--surface)',
                    padding: '0 10px',
                    fontSize: 'var(--text-md)',
                  }}
                >
                  {!part.variant && <option value="">Pick one</option>}
                  {part.variants.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {features.length > 0 && (
              <ol
                data-ui-id="mobile.features"
                style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 6 }}
              >
                {features.map((f) => {
                  const st = status?.get(f.id)?.state ?? 'ok';
                  return (
                    <li
                      key={f.id}
                      data-ui-id={`mobile.feature:${f.name}`}
                      data-state={st}
                      style={{ display: 'grid', fontSize: 'var(--text-sm)' }}
                    >
                      <span style={{ fontWeight: 600 }}>
                        {f.name}
                        {st === 'error' && (
                          <span style={{ color: 'var(--redtext)', fontWeight: 400 }}> · fails</span>
                        )}
                        {st === 'suppressed' && (
                          <span style={{ color: 'var(--muted)', fontWeight: 400 }}> · off</span>
                        )}
                      </span>
                      <span style={{ color: 'var(--muted)' }}>{describeFeature(f)}</span>
                    </li>
                  );
                })}
              </ol>
            )}
            {measure && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {(['3mf', 'stl', 'step'] as const).map((f) => (
                  <button
                    key={f}
                    className={f === '3mf' ? 'btn cta' : 'btn'}
                    data-ui-id={`mobile.export:${f}`}
                    disabled={exporting}
                    onClick={() => onExport(f)}
                    style={{ height: 40 }}
                  >
                    <Icon name="download" />
                    {f.toUpperCase()}
                  </button>
                ))}
              </div>
            )}
            <button
              className="btn ghost"
              data-ui-id="mobile.editor"
              onClick={onEditor}
              style={{ justifySelf: 'start', color: 'var(--muted)' }}
            >
              Open the full editor
            </button>
          </>
        )}
      </section>
    </div>
  );
}
