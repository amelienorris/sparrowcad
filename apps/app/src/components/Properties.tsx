import { useEffect, useRef, useState } from 'react';
import { PLANE_NAMES, type PlaneId } from '@sparrowcad/protocol';
import type { Feature, FeatureStatus } from '@sparrowcad/core';
import { Icon } from './Icon';

interface Props {
  feature: Feature | null;
  status: FeatureStatus | undefined;
  /** Returns false when the change was refused. */
  onChange: (params: Record<string, unknown>) => boolean;
  onRename: (name: string) => void;
  editing: boolean;
  onEditSketch: () => void;
  /** Edge picking for the selected fillet: how many are picked, or null when not picking. */
  picking: number | null;
  onPickEdges: (on: boolean) => void;
  onCancelPick: () => void;
}

export function Properties({
  feature,
  status,
  onChange,
  onRename,
  editing,
  onEditSketch,
  picking,
  onPickEdges,
  onCancelPick,
}: Props) {
  return (
    <aside
      aria-label="Properties"
      data-ui-id="properties"
      style={{
        width: 312,
        flex: 'none',
        background: 'var(--surface)',
        borderLeft: '1px solid var(--line)',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        overflowY: 'auto',
      }}
    >
      {!feature ? (
        <div style={{ padding: 16, color: 'var(--muted)', fontSize: 13 }}>
          <h2 className="eyebrow" style={{ marginBottom: 8 }}>
            Properties
          </h2>
          Select a feature to edit it.
        </div>
      ) : (
        <>
          <div
            style={{
              padding: 16,
              borderBottom: '1px solid var(--line)',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            <span className="eyebrow" style={{ fontSize: 11 }}>
              {{ sketch: 'Sketch', extrude: 'Extrude', fillet: 'Fillet' }[feature.type]}
            </span>
            <NameField key={feature.id} value={feature.name} onCommit={onRename} />
          </div>
          {status?.state === 'error' && (
            <div
              role="alert"
              data-ui-id="properties.error"
              style={{
                margin: 16,
                marginBottom: 0,
                padding: 12,
                borderRadius: 12,
                background: 'var(--redtint)',
                color: 'var(--redtext)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                fontSize: 13,
              }}
            >
              <span style={{ display: 'flex', gap: 8, fontWeight: 600 }}>
                <Icon name="alert" />
                {status.message}
              </span>
              {status.hint && <span>{status.hint}</span>}
              {status.fix && (
                <button
                  type="button"
                  className="btn"
                  data-ui-id="properties.fix"
                  style={{ alignSelf: 'flex-start', height: 32 }}
                  onClick={() => onChange(status.fix!.params)}
                >
                  {status.fix.label}
                </button>
              )}
            </div>
          )}
          <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 16 }}>
            {feature.type === 'sketch' && (
              <>
                <Select
                  label="Plane"
                  value={feature.plane}
                  options={(Object.keys(PLANE_NAMES) as PlaneId[]).map((p) => [p, PLANE_NAMES[p]])}
                  onChange={(plane) => onChange({ plane })}
                />
                {!editing && (
                  <button
                    type="button"
                    className="btn cta"
                    data-ui-id="properties.editSketch"
                    onClick={onEditSketch}
                    style={{ alignSelf: 'flex-start' }}
                  >
                    <Icon name="sketch" /> Edit sketch
                  </button>
                )}
                {editing && <SketchHelp />}
              </>
            )}
            {feature.type === 'extrude' && (
              <>
                <NumberField
                  label="Depth"
                  unit="mm"
                  value={feature.depth}
                  min={0.1}
                  max={500}
                  slider
                  onCommit={(depth) => onChange({ depth })}
                />
                <Select
                  label="Direction"
                  value={feature.direction}
                  options={[
                    ['one', 'One direction'],
                    ['symmetric', 'Both ways'],
                    ['reverse', 'Reversed'],
                  ]}
                  onChange={(direction) => onChange({ direction })}
                />
              </>
            )}
            {feature.type === 'fillet' && (
              <>
                <NumberField
                  label="Radius"
                  unit="mm"
                  value={feature.radius}
                  min={0.1}
                  max={50}
                  step={0.1}
                  slider
                  onCommit={(radius) => onChange({ radius })}
                />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                  <span style={{ fontWeight: 500 }}>Edges</span>
                  {picking === null ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span data-ui-id="properties.edges" style={{ flex: 1 }}>
                        {feature.edges.kind === 'all'
                          ? 'All edges'
                          : `${feature.edges.names.length} picked`}
                      </span>
                      {feature.edges.kind === 'names' && (
                        <button
                          type="button"
                          className="btn"
                          data-ui-id="properties.allEdges"
                          onClick={() => onChange({ edges: { kind: 'all' } })}
                        >
                          Use all
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn cta"
                        data-ui-id="properties.pickEdges"
                        onClick={() => onPickEdges(true)}
                      >
                        Pick edges
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span data-ui-id="properties.edges" style={{ flex: 1 }}>
                        {picking === 0 ? 'Click edges in the view' : `${picking} picked`}
                      </span>
                      <button
                        type="button"
                        className="btn"
                        data-ui-id="properties.cancelPick"
                        onClick={onCancelPick}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn cta"
                        data-ui-id="properties.donePick"
                        disabled={picking === 0}
                        onClick={() => onPickEdges(false)}
                      >
                        Done
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </>
      )}
    </aside>
  );
}

/** Short reference while sketching. */
function SketchHelp() {
  const rows: [string, string][] = [
    ['Click', 'Place points'],
    ['Esc', 'Stop the current shape'],
    ['Drag', 'Move a point'],
    ['Shift + click', 'Select more'],
    ['Double-click', 'Change a dimension'],
    ['Wheel', 'Zoom'],
    ['Right drag', 'Pan'],
  ];
  return (
    <div
      style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 12px', fontSize: 12 }}
    >
      {rows.map(([k, d]) => (
        <span key={k} style={{ display: 'contents' }}>
          <span style={{ color: 'var(--muted)' }}>{k}</span>
          <span>{d}</span>
        </span>
      ))}
      <span
        style={{
          gridColumn: '1 / -1',
          marginTop: 6,
          display: 'flex',
          gap: 10,
          color: 'var(--muted)',
        }}
      >
        <Legend color="var(--sel)" text="Free" />
        <Legend color="var(--ink)" text="Fixed" />
        <Legend color="var(--red)" text="Conflict" />
      </span>
    </div>
  );
}

function Legend({ color, text }: { color: string; text: string }) {
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
      <span style={{ width: 10, height: 3, borderRadius: 2, background: color }} />
      {text}
    </span>
  );
}

function NameField({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => (draft.trim() && draft !== value ? onCommit(draft) : setDraft(value));
  return (
    <input
      aria-label="Feature name"
      data-ui-id="properties.name"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') (setDraft(value), e.currentTarget.blur());
      }}
      style={{
        margin: 0,
        padding: '2px 4px',
        marginLeft: -4,
        border: '1px solid transparent',
        borderRadius: 6,
        background: 'transparent',
        fontFamily: 'var(--font-display)',
        fontSize: 20,
        fontWeight: 600,
      }}
    />
  );
}

/**
 * A number with units. Typing commits on Enter or blur; the slider commits
 * when released, so each change is one undo step.
 */
function NumberField({
  label,
  unit,
  value,
  min,
  max,
  step = 1,
  slider,
  onCommit,
}: {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  slider?: boolean;
  /** Returns false when the value was refused; the field then shows the last good value. */
  onCommit: (v: number) => boolean;
}) {
  const [draft, setDraft] = useState(String(value));
  // True only after the person moves the slider. Focus alone (or a Tab keyup)
  // must not commit: the browser snaps the thumb to the step grid, which would
  // quietly change the value and add an undo step.
  const sliderMoved = useRef(false);
  useEffect(() => setDraft(String(value)), [value]);
  const commit = (raw: string) => {
    const n = Number(raw);
    if (Number.isFinite(n) && n !== value && onCommit(n)) return;
    setDraft(String(value));
  };
  const commitSlider = (raw: string) => {
    if (!sliderMoved.current) return;
    sliderMoved.current = false;
    commit(raw);
  };
  const id = `field-${label.toLowerCase()}`;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <label
        htmlFor={id}
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: 13,
          fontWeight: 500,
        }}
      >
        {label}
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input
            id={id}
            data-ui-id={`properties.${label.toLowerCase()}`}
            inputMode="decimal"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={(e) => commit(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            style={{
              width: 72,
              height: 32,
              padding: '0 8px',
              textAlign: 'right',
              border: '1px solid var(--line)',
              borderRadius: 8,
              background: 'var(--surface)',
              fontWeight: 600,
            }}
          />
          <span style={{ color: 'var(--muted)', fontWeight: 400 }}>{unit}</span>
        </span>
      </label>
      {slider && (
        <input
          type="range"
          aria-label={`${label} slider`}
          min={min}
          max={max}
          step={step}
          value={Number(draft) || 0}
          onChange={(e) => {
            sliderMoved.current = true;
            setDraft(e.target.value);
          }}
          onPointerUp={(e) => commitSlider(e.currentTarget.value)}
          onKeyUp={(e) => commitSlider(e.currentTarget.value)}
          onBlur={(e) => commitSlider(e.currentTarget.value)}
          style={{ accentColor: 'var(--brand)', width: '100%' }}
        />
      )}
    </div>
  );
}

function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <label
      style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 500 }}
    >
      {label}
      <select
        data-ui-id={`properties.${label.toLowerCase()}`}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        style={{
          height: 36,
          border: '1px solid var(--line)',
          borderRadius: 8,
          padding: '0 10px',
          fontWeight: 400,
          background: 'var(--surface)',
        }}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
