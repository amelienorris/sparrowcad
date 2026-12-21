import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { PLANE_FRAMES, PLANE_NAMES, type PlaneId } from '@sparrowcad/protocol';
import {
  findSize,
  holeSizeParams,
  nearestSize,
  sizesIn,
  threadSizeParams,
  type SizeSystem,
  type DatumAxis,
  suggestFillet,
  suggestShell,
  type Feature,
  type FeatureStatus,
  type FlatPattern,
  type HoleFeature,
  type PatternFeature,
  type Repair,
} from '@sparrowcad/core';
import type { MeasureResult } from '@sparrowcad/protocol';
import { Icon } from './Icon';
import { sliderRange } from '../sliderRange';

const fmtMm = (n: number) => String(Math.round(n * 100) / 100);

interface Props {
  feature: Feature | null;
  status: FeatureStatus | undefined;
  /** Returns false when the change was refused. */
  onChange: (params: Record<string, unknown>) => boolean;
  /** Shows a change without committing it; null ends the preview. */
  onPreview: (params: Record<string, unknown> | null) => void;
  /** Size of the current body, for slider ranges. */
  measure: MeasureResult | null;
  onRename: (name: string) => void;
  editing: boolean;
  onEditSketch: () => void;
  /** Edge picking for the selected fillet or chamfer: how many are picked, or null when not picking. */
  picking: number | null;
  onPickEdges: (on: boolean) => void;
  onCancelPick: () => void;
  /** Closes the settings: the feature is finished. */
  onDone: () => void;
  /** Lines a revolve can turn round, from its sketch. */
  axisLines: { id: string; label: string }[];
  /** The part's axes that lie in a revolve's sketch plane. */
  datumAxes: DatumAxis[];
  /** Names of the features the selected pattern repeats. */
  patternSeeds: string[];
  /** Sketches above the selected feature, in tree order, for a loft or sweep to use. */
  sketchNames: { id: string; name: string }[];
  /** Ties a setting to an expression over the part's variables; null unties it. */
  onBind: (key: string, expr: string | null) => boolean;
  /** Checked repairs for this feature's error: 'loading' while they are tried. */
  repairs?: Repair[] | 'loading';
  onFindRepairs?: () => void;
  onRepair?: (r: Repair) => void;
  /** The selected sheet's flat pattern, when it builds. */
  flat?: FlatPattern | null;
  onExportFlat?: () => void;
  /** Shown when no feature is selected: the part's own properties. */
  partPanel?: ReactNode;
  /** Comments on the selected feature, shown under its settings. */
  comments?: ReactNode;
}

/** Lets number fields take expressions such as "width / 2". */
const BindContext = createContext<{
  bindings: Record<string, string>;
  onBind: (key: string, expr: string | null) => boolean;
} | null>(null);

export function Properties({
  feature,
  status,
  onChange,
  onPreview,
  measure,
  onRename,
  editing,
  onEditSketch,
  picking,
  onPickEdges,
  onCancelPick,
  onDone,
  axisLines,
  datumAxes,
  patternSeeds,
  sketchNames,
  onBind,
  repairs,
  onFindRepairs,
  onRepair,
  flat,
  onExportFlat,
  partPanel,
  comments,
}: Props) {
  return (
    <BindContext.Provider value={feature ? { bindings: feature.bindings ?? {}, onBind } : null}>
      <aside
        aria-label="Properties"
        data-ui-id="properties"
        tabIndex={-1}
        style={{
          outline: 'none',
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
          <div
            style={{ padding: 'var(--space-4)', color: 'var(--muted)', fontSize: 'var(--text-md)' }}
          >
            <h2 className="eyebrow" style={{ marginBottom: 'var(--space-2)' }}>
              Properties
            </h2>
            Select a feature to edit it.
            {partPanel && (
              <div style={{ marginTop: 'var(--space-4)', color: 'var(--ink)' }}>
                <h2 className="eyebrow" style={{ marginBottom: 'var(--space-2)' }}>
                  Part
                </h2>
                {partPanel}
              </div>
            )}
          </div>
        ) : (
          <>
            <div
              style={{
                padding: 'var(--space-4)',
                borderBottom: '1px solid var(--line)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--space-1)',
              }}
            >
              <span className="eyebrow" style={{ fontSize: 'var(--text-xs)' }}>
                {
                  {
                    sketch: 'Sketch',
                    extrude: 'Extrude',
                    revolve: 'Revolve',
                    deleteBody: 'Delete body',
                    mirrorPart: 'Mirror part',
                    offset: 'Offset face',
                    align: 'Align face',
                    loft: 'Loft',
                    sweep: 'Sweep',
                    import: 'Import',
                    sheet: 'Sheet metal',
                    cut: 'Cut',
                    fillet: 'Fillet',
                    chamfer: 'Chamfer',
                    shell: 'Shell',
                    draft: 'Draft',
                    thread: 'Thread',
                    bulge: 'Bulge',
                    hole: 'Hole',
                    pattern: 'Pattern',
                    mirror: 'Mirror',
                  }[feature.type]
                }
              </span>
              <NameField key={feature.id} value={feature.name} onCommit={onRename} />
            </div>
            {status?.state === 'ok' && status.note && (
              <div
                role="status"
                data-ui-id="properties.note"
                style={{
                  margin: 'var(--space-4)',
                  marginBottom: 0,
                  padding: 'var(--space-3)',
                  borderRadius: 'var(--radius)',
                  background: 'var(--soft)',
                  fontSize: 'var(--text-md)',
                }}
              >
                {status.note}
              </div>
            )}
            {status?.state === 'skipped' && (
              <div
                role="status"
                data-ui-id="properties.waiting"
                style={{
                  margin: 'var(--space-4)',
                  marginBottom: 0,
                  padding: 'var(--space-3)',
                  borderRadius: 'var(--radius)',
                  background: 'var(--soft)',
                  fontSize: 'var(--text-md)',
                }}
              >
                {status.message}
              </div>
            )}
            {status?.state === 'error' && (
              <div
                role="alert"
                data-ui-id="properties.error"
                style={{
                  margin: 'var(--space-4)',
                  marginBottom: 0,
                  padding: 'var(--space-3)',
                  borderRadius: 'var(--radius)',
                  background: 'var(--redtint)',
                  color: 'var(--redtext)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--space-2)',
                  fontSize: 'var(--text-md)',
                }}
              >
                <span style={{ display: 'flex', gap: 'var(--space-2)', fontWeight: 600 }}>
                  <Icon name="alert" />
                  {status.message}
                </span>
                {status.hint && <span>{status.hint}</span>}
                {repairs === undefined ? (
                  onFindRepairs && (
                    <button
                      type="button"
                      className="btn"
                      data-ui-id="properties.fixit"
                      style={{ alignSelf: 'flex-start', height: 32 }}
                      onClick={onFindRepairs}
                    >
                      Fix it for me
                    </button>
                  )
                ) : repairs === 'loading' ? (
                  <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="spinner" aria-hidden /> Trying fixes…
                  </span>
                ) : repairs.length ? (
                  <div
                    data-ui-id="properties.repairs"
                    style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}
                  >
                    {repairs.map((r, i) => (
                      <button
                        key={r.label}
                        type="button"
                        className={i === 0 ? 'btn cta' : 'btn'}
                        data-ui-id={`properties.repair:${i}`}
                        title={
                          r.clean
                            ? 'The whole part builds after this'
                            : 'A later feature still needs fixing'
                        }
                        style={{ height: 32 }}
                        onClick={() => onRepair?.(r)}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span>No quick fix found. Try the hint above.</span>
                )}
              </div>
            )}
            <div
              style={{
                padding: 'var(--space-4)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--space-4)',
              }}
            >
              {feature.type === 'sketch' && (
                <>
                  <Select
                    label="Plane"
                    value={feature.plane}
                    options={(Object.keys(PLANE_NAMES) as PlaneId[]).map((p) => [
                      p,
                      PLANE_NAMES[p],
                    ])}
                    onChange={(plane) => onChange({ plane })}
                  />
                  <NumberField
                    label="Offset"
                    bind="offset"
                    unit="mm"
                    value={feature.offset ?? 0}
                    min={-1000}
                    max={1000}
                    step={0.5}
                    onPreview={(offset) => onPreview(offset === null ? null : { offset })}
                    onCommit={(offset) => onChange({ offset })}
                  />
                  {measure && partTop(measure, feature.plane) !== (feature.offset ?? 0) && (
                    <button
                      type="button"
                      className="btn"
                      data-ui-id="properties.offsetToPart"
                      onClick={() => onChange({ offset: partTop(measure, feature.plane) })}
                      style={{ alignSelf: 'flex-start' }}
                    >
                      Move onto the part
                    </button>
                  )}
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
              {(feature.type === 'extrude' || feature.type === 'cut') && (
                <>
                  <NumberField
                    label="Depth"
                    bind="depth"
                    unit="mm"
                    value={feature.depth}
                    min={0.5}
                    max={niceCeil(Math.max(20, feature.depth * 3))}
                    step={0.5}
                    slider
                    onPreview={(depth) => onPreview(depth === null ? null : { depth })}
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
                  {feature.gap !== undefined && (
                    <Check
                      label={`${feature.gap} mm gap`}
                      uiId="gap"
                      checked
                      onChange={() => onChange({ gap: undefined })}
                    />
                  )}
                  {feature.type === 'extrude' ? (
                    <Check
                      label="Merge"
                      uiId="merge"
                      checked={feature.merge !== false}
                      onChange={(merge) => onChange({ merge })}
                    />
                  ) : (
                    <Check
                      label="Keep piece"
                      uiId="keep"
                      checked={!!feature.keep}
                      onChange={(keep) => onChange({ keep })}
                    />
                  )}
                </>
              )}
              {feature.type === 'revolve' && (
                <>
                  <NumberField
                    label="Angle"
                    bind="angle"
                    unit="°"
                    value={feature.angle}
                    min={1}
                    max={360}
                    step={1}
                    slider
                    onPreview={(angle) => onPreview(angle === null ? null : { angle })}
                    onCommit={(angle) => onChange({ angle })}
                  />
                  <Select
                    label="Axis"
                    value={
                      feature.axis.kind === 'line'
                        ? `line:${feature.axis.line}`
                        : feature.axis.kind === 'datum'
                          ? `datum:${feature.axis.axis}`
                          : feature.axis.kind
                    }
                    options={[
                      ['vertical', 'Vertical axis'],
                      ['horizontal', 'Horizontal axis'],
                      ...datumAxes.map((a): [string, string] => [`datum:${a}`, `${a} axis`]),
                      ...axisLines.map((l): [string, string] => [`line:${l.id}`, l.label]),
                    ]}
                    onChange={(v) =>
                      onChange({
                        axis: v.startsWith('line:')
                          ? { kind: 'line', line: v.slice(5) }
                          : v.startsWith('datum:')
                            ? { kind: 'datum', axis: v.slice(6) as DatumAxis }
                            : { kind: v as 'vertical' | 'horizontal' },
                      })
                    }
                  />
                  <Check
                    label="Merge"
                    uiId="merge"
                    checked={feature.merge !== false}
                    onChange={(merge) => onChange({ merge })}
                  />
                </>
              )}
              {feature.type === 'loft' && (
                <>
                  <fieldset
                    data-ui-id="properties.sketches"
                    style={{
                      border: 0,
                      padding: 0,
                      margin: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <legend
                      style={{ fontSize: 'var(--text-md)', fontWeight: 500, marginBottom: 8 }}
                    >
                      Through, in tree order
                    </legend>
                    {sketchNames.map((s) => (
                      <Check
                        key={s.id}
                        label={s.name}
                        uiId={`sketch:${s.name}`}
                        checked={feature.sketches.includes(s.id)}
                        onChange={(on) =>
                          onChange({
                            sketches: sketchNames
                              .map((x) => x.id)
                              .filter((id) => (id === s.id ? on : feature.sketches.includes(id))),
                          })
                        }
                      />
                    ))}
                  </fieldset>
                  <Check
                    label="Ruled (straight between sketches)"
                    uiId="ruled"
                    checked={feature.ruled}
                    onChange={(ruled) => onChange({ ruled })}
                  />
                </>
              )}
              {feature.type === 'sweep' && (
                <>
                  <Select
                    label="Outline"
                    value={feature.sketch}
                    options={sketchNames.map((s) => [s.id, s.name])}
                    onChange={(sketch) => onChange({ sketch })}
                  />
                  <Select
                    label="Path"
                    value={feature.path}
                    options={sketchNames.map((s) => [s.id, s.name])}
                    onChange={(path) => onChange({ path })}
                  />
                </>
              )}
              {feature.type === 'sheet' && (
                <>
                  <Select
                    label="Side view"
                    uiId="sketch"
                    value={feature.sketch}
                    options={sketchNames.map((s) => [s.id, s.name])}
                    onChange={(sketch) => onChange({ sketch })}
                  />
                  <NumberField
                    label="Thickness"
                    bind="thickness"
                    unit="mm"
                    value={feature.thickness}
                    min={0.2}
                    max={Math.max(feature.thickness, 6)}
                    step={0.1}
                    slider
                    onPreview={(thickness) => onPreview(thickness === null ? null : { thickness })}
                    onCommit={(thickness) => onChange({ thickness })}
                  />
                  <NumberField
                    label="Bend radius"
                    uiId="radius"
                    bind="radius"
                    unit="mm"
                    value={feature.radius}
                    min={0}
                    max={Math.max(feature.radius, 10)}
                    step={0.1}
                    onPreview={(radius) => onPreview(radius === null ? null : { radius })}
                    onCommit={(radius) => onChange({ radius })}
                  />
                  <NumberField
                    label="Width"
                    bind="width"
                    unit="mm"
                    value={feature.width}
                    min={1}
                    max={Math.max(feature.width * 2, 100)}
                    step={1}
                    slider
                    onPreview={(width) => onPreview(width === null ? null : { width })}
                    onCommit={(width) => onChange({ width })}
                  />
                  <NumberField
                    label="K-factor"
                    uiId="kfactor"
                    unit=""
                    value={feature.kFactor}
                    min={0}
                    max={1}
                    step={0.01}
                    onPreview={(kFactor) => onPreview(kFactor === null ? null : { kFactor })}
                    onCommit={(kFactor) => onChange({ kFactor })}
                  />
                  <Check
                    label="Thickness on the other side"
                    uiId="flip"
                    checked={feature.flip}
                    onChange={(flip) => onChange({ flip })}
                  />
                  {flat && (
                    <div
                      data-ui-id="properties.flat"
                      style={{ display: 'grid', gap: 6, fontSize: 'var(--text-md)' }}
                    >
                      <span>
                        Flat: {fmtMm(flat.length)} × {fmtMm(feature.width)} mm, {flat.bends.length}{' '}
                        {flat.bends.length === 1 ? 'bend' : 'bends'}
                      </span>
                      <button
                        className="btn"
                        data-ui-id="properties.exportflat"
                        style={{ justifySelf: 'start' }}
                        onClick={onExportFlat}
                      >
                        Export flat pattern (DXF)
                      </button>
                    </div>
                  )}
                </>
              )}
              {feature.type === 'mirror' && (
                <>
                  <span data-ui-id="properties.repeats" style={{ fontSize: 'var(--text-md)' }}>
                    Mirrors {patternSeeds.join(', ') || 'nothing'}
                  </span>
                  <Select
                    label="Across"
                    value={feature.across}
                    options={[
                      ['vertical', 'Vertical axis'],
                      ['horizontal', 'Horizontal axis'],
                    ]}
                    onChange={(across) => onChange({ across })}
                  />
                </>
              )}
              {feature.type === 'pattern' && (
                <PatternFields
                  pattern={feature}
                  seedNames={patternSeeds}
                  onChange={onChange}
                  onPreview={onPreview}
                />
              )}
              {feature.type === 'hole' && feature.at && (
                <>
                  <Select
                    label="Drill square to"
                    uiId="drill"
                    value={feature.at.plane}
                    options={(Object.keys(PLANE_NAMES) as PlaneId[]).map((p) => [
                      p,
                      PLANE_NAMES[p],
                    ])}
                    onChange={(plane) => feature.at && onChange({ at: { ...feature.at, plane } })}
                  />
                  <FacePick
                    label="Points"
                    noun="points"
                    count={feature.at.points.length}
                    picking={picking}
                    onPick={onPickEdges}
                    onCancel={onCancelPick}
                  />
                </>
              )}
              {feature.type === 'hole' && (
                <HoleFields hole={feature} onChange={onChange} onPreview={onPreview} />
              )}
              {feature.type === 'align' && (
                <>
                  <Select
                    label="Make it"
                    uiId="align-to"
                    value={feature.to}
                    options={[
                      ['parallel', 'Parallel'],
                      ['perpendicular', 'Perpendicular'],
                      ['concentric', 'Concentric'],
                    ]}
                    onChange={(to) =>
                      onChange(
                        // Planes suit flat faces and axes round ones: keep the reference only if it fits.
                        feature.reference === 'face' ||
                          (to === 'concentric') === (feature.reference.length === 1)
                          ? { to }
                          : { to, reference: 'face' },
                      )
                    }
                  />
                  <Select
                    label="To"
                    uiId="align-reference"
                    value={feature.reference}
                    options={[
                      ['face', 'A picked face'],
                      ...(feature.to === 'concentric'
                        ? (['X', 'Y', 'Z'] as const).map(
                            (a) => [a, `${a} axis`] as [string, string],
                          )
                        : (Object.keys(PLANE_NAMES) as PlaneId[]).map(
                            (p) => [p, PLANE_NAMES[p]] as [string, string],
                          )),
                    ]}
                    onChange={(reference) =>
                      onChange({ reference: reference as typeof feature.reference })
                    }
                  />
                  <FacePick
                    label={
                      feature.reference === 'face' ? 'Face to move, then reference' : 'Face to move'
                    }
                    count={feature.faces.length}
                    picking={picking}
                    onPick={onPickEdges}
                    onCancel={onCancelPick}
                  />
                </>
              )}
              {feature.type === 'mirrorPart' && (
                <Select
                  label="Across"
                  uiId="across"
                  value={feature.plane}
                  options={(Object.keys(PLANE_NAMES) as PlaneId[]).map((p) => [p, PLANE_NAMES[p]])}
                  onChange={(plane) => onChange({ plane })}
                />
              )}
              {feature.type === 'shell' && (
                <>
                  <NumberField
                    label="Thickness"
                    bind="thickness"
                    unit="mm"
                    value={feature.thickness}
                    min={0.1}
                    max={Math.max(feature.thickness, measure ? suggestShell(measure) * 2 : 10)}
                    step={0.1}
                    slider
                    onPreview={(thickness) => onPreview(thickness === null ? null : { thickness })}
                    onCommit={(thickness) => onChange({ thickness })}
                  />
                  <FacePick
                    label="Open faces"
                    count={feature.faces.length}
                    picking={picking}
                    onPick={onPickEdges}
                    onCancel={onCancelPick}
                  />
                </>
              )}
              {feature.type === 'import' && (
                <>
                  <Select
                    label="Up"
                    value={feature.up}
                    options={[
                      ['Z', 'Z (as saved)'],
                      ['Y', 'Y'],
                      ['X', 'X'],
                    ]}
                    onChange={(up) => onChange({ up })}
                  />
                  <span style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)' }}>
                    {feature.file}
                  </span>
                </>
              )}
              {feature.type === 'offset' && (
                <>
                  <NumberField
                    label="Distance"
                    bind="distance"
                    unit="mm"
                    value={feature.distance}
                    min={-20}
                    max={20}
                    step={0.1}
                    slider
                    onPreview={(distance) => onPreview(distance === null ? null : { distance })}
                    onCommit={(distance) => onChange({ distance })}
                  />
                  <FacePick
                    label="Faces"
                    count={feature.faces.length}
                    picking={picking}
                    onPick={onPickEdges}
                    onCancel={onCancelPick}
                  />
                </>
              )}
              {feature.type === 'bulge' && (
                <>
                  <NumberField
                    label="Height"
                    bind="height"
                    unit="mm"
                    value={feature.height}
                    min={-50}
                    max={50}
                    step={0.5}
                    slider
                    onPreview={(height) => onPreview(height === null ? null : { height })}
                    onCommit={(height) => onChange({ height })}
                  />
                  <FacePick
                    label="Flat faces"
                    count={feature.faces.length}
                    picking={picking}
                    onPick={onPickEdges}
                    onCancel={onCancelPick}
                  />
                </>
              )}
              {feature.type === 'thread' && (
                <>
                  <SizeField
                    key={feature.id}
                    size={feature.size}
                    onSize={(id) => onChange(threadSizeParams(id))}
                  />
                  <NumberField
                    label="Pitch"
                    bind="pitch"
                    unit="mm"
                    value={feature.pitch}
                    min={0.2}
                    max={6}
                    step={0.05}
                    onPreview={(pitch) => onPreview(pitch === null ? null : { pitch })}
                    onCommit={(pitch) => onChange({ pitch, size: undefined })}
                  />
                  <Check
                    label="Lead-in"
                    uiId="leadIn"
                    checked={!!feature.leadIn}
                    onChange={(leadIn) => onChange({ leadIn })}
                  />
                  <FacePick
                    label="Round faces"
                    count={feature.faces.length}
                    picking={picking}
                    onPick={onPickEdges}
                    onCancel={onCancelPick}
                  />
                </>
              )}
              {feature.type === 'draft' && (
                <>
                  <NumberField
                    label="Angle"
                    bind="angle"
                    unit="°"
                    value={feature.angle}
                    min={-30}
                    max={30}
                    step={0.5}
                    slider
                    onPreview={(angle) => onPreview(angle === null ? null : { angle })}
                    onCommit={(angle) => onChange({ angle })}
                  />
                  <Select
                    label="Pull from"
                    uiId="pull"
                    value={feature.plane}
                    options={(Object.keys(PLANE_NAMES) as PlaneId[]).map((p) => [
                      p,
                      PLANE_NAMES[p],
                    ])}
                    onChange={(plane) => onChange({ plane })}
                  />
                  <NumberField
                    label="Offset"
                    bind="offset"
                    unit="mm"
                    value={feature.offset}
                    min={-1000}
                    max={1000}
                    step={0.5}
                    onPreview={(offset) => onPreview(offset === null ? null : { offset })}
                    onCommit={(offset) => onChange({ offset })}
                  />
                  <FacePick
                    label="Faces to tilt"
                    count={feature.faces.length}
                    picking={picking}
                    onPick={onPickEdges}
                    onCancel={onCancelPick}
                  />
                </>
              )}
              {(feature.type === 'fillet' || feature.type === 'chamfer') && (
                <>
                  {feature.type === 'fillet' ? (
                    <NumberField
                      label="Radius"
                      bind="radius"
                      unit="mm"
                      value={feature.radius}
                      min={0.1}
                      max={Math.max(feature.radius, measure ? suggestFillet(measure) : 10)}
                      step={0.1}
                      slider
                      onPreview={(radius) => onPreview(radius === null ? null : { radius })}
                      onCommit={(radius) => onChange({ radius })}
                    />
                  ) : (
                    <NumberField
                      label="Distance"
                      bind="distance"
                      unit="mm"
                      value={feature.distance}
                      min={0.1}
                      max={Math.max(feature.distance, measure ? suggestFillet(measure) : 10)}
                      step={0.1}
                      slider
                      onPreview={(distance) => onPreview(distance === null ? null : { distance })}
                      onCommit={(distance) => onChange({ distance })}
                    />
                  )}
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      fontSize: 'var(--text-md)',
                    }}
                  >
                    <span style={{ fontWeight: 500 }}>Edges</span>
                    {picking === null ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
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
                          className="btn"
                          data-ui-id="properties.pickEdges"
                          onClick={() => onPickEdges(true)}
                        >
                          Pick edges
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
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
            {!editing && picking === null && (
              <div
                style={{
                  // Right under the settings, and still in reach when they scroll.
                  position: 'sticky',
                  bottom: 0,
                  zIndex: 1,
                  padding: 'var(--space-3) var(--space-4)',
                  background: 'var(--surface)',
                  borderTop: '1px solid var(--line)',
                }}
              >
                <button
                  type="button"
                  className={feature.type === 'sketch' ? 'btn' : 'btn cta'}
                  data-ui-id="properties.done"
                  title="Done (Enter)"
                  // A field being typed in saves on the click, not on the press:
                  // saving can move this button out from under the pointer.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (document.activeElement instanceof HTMLElement)
                      document.activeElement.blur();
                    onDone();
                  }}
                  style={{ width: '100%', justifyContent: 'center' }}
                >
                  Done
                </button>
              </div>
            )}
            {!editing && comments}
          </>
        )}
      </aside>
    </BindContext.Provider>
  );
}

/** How far along a plane's normal the part reaches: where a sketch sits on its top face. */
function partTop(m: MeasureResult, plane: PlaneId): number {
  const n = PLANE_FRAMES[plane].normal;
  const top = [0, 1, 2].reduce(
    (a, i) => a + Math.max(m.bbox.min[i]! * n[i]!, m.bbox.max[i]! * n[i]!),
    0,
  );
  return Math.round(top * 1000) / 1000;
}

/** Short reference while sketching. */
function SketchHelp() {
  const rows: [string, string][] = [
    ['Click', 'Place points'],
    ['Esc', 'Stop the current shape'],
    ['Enter', 'Finish the sketch'],
    ['Drag', 'Move a point'],
    ['Shift + click', 'Select more'],
    ['Double-click', 'Change a dimension'],
    ['D', 'Dimension, or driven on a dimension'],
    ['Q', 'Construction'],
    ['Wheel', 'Zoom'],
    ['Right drag', 'Pan'],
  ];
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'auto 1fr',
        gap: '6px 12px',
        fontSize: 'var(--text-sm)',
      }}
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
    <span style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-1)' }}>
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
        borderRadius: 'var(--radius)',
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
/** Rounds up to 1, 2 or 5 times a power of ten, for slider ends. */
function niceCeil(n: number): number {
  const p = 10 ** Math.floor(Math.log10(n));
  return ([1, 2, 5, 10].find((m) => m * p >= n) ?? 10) * p;
}

export function NumberField({
  label,
  uiId,
  unit,
  value,
  min,
  max,
  step = 1,
  slider,
  bind,
  onPreview,
  onCommit,
}: {
  label: string;
  /** data-ui-id suffix, when the label is not one word. */
  uiId?: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  slider?: boolean;
  /** The setting's key, when it can take an expression instead of a number. */
  bind?: string;
  /** Live value while dragging or stepping with arrow keys; null when it ends. */
  onPreview?: (v: number | null) => void;
  /** Returns false when the value was refused; the field then shows the last good value. */
  onCommit: (v: number) => boolean;
}) {
  const ctx = useContext(BindContext);
  const expr = bind ? ctx?.bindings[bind] : undefined;
  const shown = expr ?? String(value);
  const [draft, setDraft] = useState(shown);
  // The range is fixed while the slider moves, so the thumb never jumps under the pointer.
  const range = useRef(max);
  // True only after the person moves the slider. Focus alone (or a Tab keyup)
  // must not commit: the browser snaps the thumb to the step grid, which would
  // quietly change the value and add an undo step.
  const sliderMoved = useRef(false);
  // The value the slider last committed: it keeps its track instead of jumping back.
  const setBySlider = useRef<number | null>(null);
  if (!sliderMoved.current)
    range.current = sliderRange(range.current, max, value, setBySlider.current);
  useEffect(() => setDraft(shown), [shown]);
  const commit = (raw: string) => {
    onPreview?.(null);
    const text = raw.trim();
    if (text === expr) return;
    const n = Number(text);
    // A plain number replaces an expression; anything else becomes one.
    if (text !== '' && Number.isFinite(n)) {
      if ((n !== value || expr !== undefined) && onCommit(n)) return;
    } else if (text && bind && ctx?.onBind(bind, text)) return;
    setDraft(shown);
  };
  const decimals = (String(step).split('.')[1] ?? '').length;
  const nudge = (dir: 1 | -1, big: boolean) => {
    const base = Number(draft);
    const from = Number.isFinite(base) ? base : value;
    const next = Math.max(min, from + dir * step * (big ? 10 : 1));
    const text = String(Number(next.toFixed(decimals)));
    setDraft(text);
    onPreview?.(Number(text));
  };
  const commitSlider = (raw: string) => {
    if (!sliderMoved.current) return;
    sliderMoved.current = false;
    setBySlider.current = Number(raw);
    commit(raw);
  };
  const key = uiId ?? label.toLowerCase();
  const id = `field-${key}`;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
      <label
        htmlFor={id}
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontSize: 'var(--text-md)',
          fontWeight: 500,
        }}
      >
        {label}
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input
            id={id}
            data-ui-id={`properties.${key}`}
            data-bound={expr !== undefined || undefined}
            inputMode={bind ? 'text' : 'decimal'}
            title={expr !== undefined ? `= ${Number(value.toFixed(4))} ${unit}` : undefined}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={(e) => commit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              else if (e.key === 'Escape') {
                onPreview?.(null);
                setDraft(shown);
              } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                nudge(e.key === 'ArrowUp' ? 1 : -1, e.shiftKey);
              }
            }}
            style={{
              width: expr !== undefined || !Number.isFinite(Number(draft)) ? 128 : 72,
              height: 32,
              padding: '0 var(--space-2)',
              textAlign: 'right',
              border: `1px solid ${expr !== undefined ? 'var(--brand)' : 'var(--line)'}`,
              borderRadius: 'var(--radius)',
              background: expr !== undefined ? 'var(--minttint)' : 'var(--surface)',
              color: expr !== undefined ? 'var(--brand-strong)' : undefined,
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
          max={range.current}
          step={step}
          value={Number.isFinite(Number(draft)) ? Number(draft) : value}
          onChange={(e) => {
            sliderMoved.current = true;
            setDraft(e.target.value);
            onPreview?.(Number(e.target.value));
          }}
          onPointerUp={(e) => commitSlider(e.currentTarget.value)}
          onKeyUp={(e) => commitSlider(e.currentTarget.value)}
          onBlur={(e) => commitSlider(e.currentTarget.value)}
          className="slider"
          style={{
            width: '100%',
            ['--fill' as string]: `${(((Number(draft) || 0) - min) / (range.current - min)) * 100}%`,
          }}
        />
      )}
    </div>
  );
}

function PatternFields({
  pattern: f,
  seedNames,
  onChange,
  onPreview,
}: {
  pattern: PatternFeature;
  seedNames: string[];
  onChange: Props['onChange'];
  onPreview: Props['onPreview'];
}) {
  const live = (key: string) => ({
    onPreview: (v: number | null) => onPreview(v === null ? null : { [key]: v }),
    onCommit: (v: number) => onChange({ [key]: v }),
  });
  const ways: [string, string][] = [
    ['0', 'Right'],
    ['90', 'Up'],
    ['180', 'Left'],
    ['270', 'Down'],
  ];
  const dir = String(f.direction);
  return (
    <>
      <span data-ui-id="properties.repeats" style={{ fontSize: 'var(--text-md)' }}>
        Repeats {seedNames.join(', ') || 'nothing'}
      </span>
      <Select
        label="Type"
        value={f.kind}
        options={[
          ['linear', 'In a row'],
          ['circular', 'In a circle'],
        ]}
        onChange={(kind) => onChange({ kind })}
      />
      {f.kind === 'circular' && (
        <Select
          label="Round"
          value={f.axis ?? 'origin'}
          options={[
            ['origin', 'The sketch origin'],
            ['X', 'X axis'],
            ['Y', 'Y axis'],
            ['Z', 'Z axis'],
          ]}
          onChange={(v) => onChange({ axis: v === 'origin' ? undefined : v })}
        />
      )}
      <NumberField
        label="Count"
        bind="count"
        unit="in all"
        value={f.count}
        min={2}
        max={Math.max(12, f.count)}
        step={1}
        slider
        {...live('count')}
      />
      {f.kind === 'linear' ? (
        <>
          <NumberField
            label="Spacing"
            bind="spacing"
            unit="mm"
            value={f.spacing}
            min={0.5}
            max={niceCeil(Math.max(50, f.spacing * 2))}
            step={0.5}
            slider
            {...live('spacing')}
          />
          <Select
            label="Direction"
            value={dir}
            options={ways.some(([v]) => v === dir) ? ways : [...ways, [dir, `${dir}°`]]}
            onChange={(v) => onChange({ direction: Number(v) })}
          />
        </>
      ) : (
        <NumberField
          label="Angle"
          bind="angle"
          unit="°"
          value={f.angle}
          min={1}
          max={360}
          step={1}
          slider
          {...live('angle')}
        />
      )}
    </>
  );
}

function HoleFields({
  hole: f,
  onChange,
  onPreview,
}: {
  hole: HoleFeature;
  onChange: Props['onChange'];
  onPreview: Props['onPreview'];
}) {
  const live = (key: string, make: (v: number) => unknown) => ({
    onPreview: (v: number | null) => onPreview(v === null ? null : { [key]: make(v) }),
    onCommit: (v: number) => onChange({ [key]: make(v) }),
  });
  const head = f.kind === 'counterbore' ? f.counterbore : f.countersink;
  return (
    <>
      <Select
        label="Type"
        value={f.kind}
        options={[
          ['simple', 'Simple'],
          ['counterbore', 'Counterbore'],
          ['countersink', 'Countersink'],
        ]}
        onChange={(kind) => onChange({ kind })}
      />
      <SizeField
        key={f.id}
        size={f.size}
        onSize={(id) => onChange(holeSizeParams(id, f.fit ?? 'clearance'))}
      />
      {f.size && (
        <Select
          label="Fit"
          value={f.fit ?? 'clearance'}
          options={[
            ['clearance', 'Screw passes through'],
            ['tap', 'Tap a thread'],
          ]}
          onChange={(fit) => onChange(holeSizeParams(f.size!, fit))}
        />
      )}
      <NumberField
        label="Diameter"
        bind="diameter"
        unit="mm"
        value={f.diameter}
        min={0.5}
        max={niceCeil(Math.max(20, f.diameter * 3))}
        step={0.1}
        slider
        onPreview={(v) => onPreview(v === null ? null : { diameter: v })}
        onCommit={(v) => onChange({ diameter: v, size: undefined, fit: undefined })}
      />
      <Check
        label="Through all"
        uiId="through"
        checked={f.through}
        onChange={(through) => onChange({ through })}
      />
      {!f.through && (
        <NumberField
          label="Depth"
          bind="depth"
          unit="mm"
          value={f.depth}
          min={0.5}
          max={niceCeil(Math.max(20, f.depth * 3))}
          step={0.5}
          slider
          {...live('depth', (v) => v)}
        />
      )}
      {f.kind !== 'simple' && (
        <NumberField
          label="Head width"
          bind={`${f.kind}.diameter`}
          uiId="headDiameter"
          unit="mm"
          value={head.diameter}
          min={0.5}
          max={niceCeil(Math.max(20, head.diameter * 2))}
          step={0.1}
          slider
          {...live(f.kind, (diameter) => ({ ...head, diameter }))}
        />
      )}
      {f.kind === 'counterbore' && (
        <NumberField
          label="Head depth"
          bind="counterbore.depth"
          uiId="headDepth"
          unit="mm"
          value={f.counterbore.depth}
          min={0.5}
          max={niceCeil(Math.max(10, f.counterbore.depth * 2))}
          step={0.5}
          slider
          {...live('counterbore', (depth) => ({ ...f.counterbore, depth }))}
        />
      )}
      {f.kind === 'countersink' && (
        <Select
          label="Angle"
          value={String(f.countersink.angle)}
          options={[
            ['82', '82°'],
            ['90', '90°'],
            ['100', '100°'],
            ['120', '120°'],
            ...(['82', '90', '100', '120'].includes(String(f.countersink.angle))
              ? []
              : [[String(f.countersink.angle), `${f.countersink.angle}°`] as [string, string]]),
          ]}
          onChange={(a) => onChange({ countersink: { ...f.countersink, angle: Number(a) } })}
        />
      )}
      <Check
        label="Drill from the back"
        uiId="flip"
        checked={f.flip}
        onChange={(flip) => onChange({ flip })}
      />
    </>
  );
}

export function Check({
  label,
  uiId,
  checked,
  onChange,
}: {
  label: string;
  uiId: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--space-2)',
        fontSize: 'var(--text-md)',
        fontWeight: 500,
      }}
    >
      <input
        type="checkbox"
        data-ui-id={`properties.${uiId}`}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        style={{ accentColor: 'var(--brand)', width: 16, height: 16, margin: 0 }}
      />
      {label}
    </label>
  );
}

/**
 * A standard screw size, metric or inch. Switching units jumps to the
 * nearest size in the other system; Custom leaves the numbers as typed.
 */
function SizeField({ size, onSize }: { size?: string; onSize: (id: string) => void }) {
  const current = findSize(size);
  const [system, setSystem] = useState<SizeSystem>(current?.system ?? 'metric');
  const shown = current?.system ?? system;
  return (
    <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'flex-end' }}>
      <div style={{ flex: 1 }}>
        <Select
          label="Size"
          value={current?.id ?? ''}
          options={[['', 'Custom'], ...sizesIn(shown).map((s): [string, string] => [s.id, s.id])]}
          onChange={(id) => id && onSize(id)}
        />
      </div>
      <Select
        label="Units"
        value={shown}
        options={[
          ['metric', 'Metric'],
          ['inch', 'Inch'],
        ]}
        onChange={(to) => {
          setSystem(to);
          if (current) onSize(nearestSize(current.id, to));
        }}
      />
    </div>
  );
}

export function Select<T extends string>({
  label,
  uiId,
  value,
  options,
  onChange,
}: {
  label: string;
  /** data-ui-id suffix, when the label is not one word. */
  uiId?: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <label
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        fontSize: 'var(--text-md)',
        fontWeight: 500,
      }}
    >
      {label}
      <select
        data-ui-id={`properties.${uiId ?? label.toLowerCase()}`}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        style={{
          height: 36,
          border: '1px solid var(--line)',
          borderRadius: 'var(--radius)',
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

/** How many faces are picked, and the buttons to pick them in the view. */
function FacePick({
  label,
  noun = 'faces',
  count,
  picking,
  onPick,
  onCancel,
}: {
  label: string;
  /** What is picked: faces, or points for holes. */
  noun?: 'faces' | 'points';
  count: number;
  picking: number | null;
  onPick: (on: boolean) => void;
  onCancel: () => void;
}) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        fontSize: 'var(--text-md)',
      }}
    >
      <span style={{ fontWeight: 500 }}>{label}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
        <span data-ui-id="properties.faces" style={{ flex: 1 }}>
          {picking === null
            ? `${count} picked`
            : picking === 0
              ? `Click ${noun} in the view`
              : `${picking} picked`}
        </span>
        {picking === null ? (
          <button
            type="button"
            className={count ? 'btn' : 'btn cta'}
            data-ui-id="properties.pickFaces"
            onClick={() => onPick(true)}
          >
            Pick {noun}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn"
              data-ui-id="properties.cancelPick"
              onClick={onCancel}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn cta"
              data-ui-id="properties.donePick"
              disabled={picking === 0}
              onClick={() => onPick(false)}
            >
              Done
            </button>
          </>
        )}
      </div>
    </div>
  );
}
