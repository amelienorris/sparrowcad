import {
  SHEETS,
  drawingShape,
  drawingViews,
  threadCallouts,
  layoutDrawing,
  partsList,
  scaleLabel,
  sheetToDxf,
  sheetToPdf,
  sheetToSvg,
  variantDocument,
  variantNames,
  zipFiles,
  type DrawingSettings,
  type Rebuilder,
  type SectionSpec,
  type SheetSize,
  type ThreadCallout,
  type SparrowDocument,
  type ViewLines,
  type ViewName,
} from '@sparrowcad/core';
import type { GeometryClient } from '@sparrowcad/protocol';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EXPORT_TYPES, safeName, saveFile } from '../files';
import { getSolver } from '../solver';
import { Icon } from './Icon';

type Format = 'pdf' | 'dxf' | 'svg';
const MIME: Record<Format, string> = {
  pdf: 'application/pdf',
  dxf: 'image/vnd.dxf',
  svg: 'image/svg+xml',
};
const SIZES = Object.keys(SHEETS) as SheetSize[];
const defaultSize = (): SheetSize =>
  /^en-(US|CA)$/.test(globalThis.navigator?.language ?? '') ? 'Letter' : 'A4';
const today = () => new Date().toISOString().slice(0, 10);

/** The sheet's title: the part, and the variant when one is drawn. */
const titleOf = (doc: SparrowDocument, variant: string | null) =>
  variant ? `${doc.name} ${variant}` : doc.name;

type SectionAsk = { view: SectionSpec['view']; at?: number } | null;

interface Drawn {
  views: Record<ViewName, ViewLines>;
  section?: SectionSpec;
  /** How far the part reaches across the section plane, mm. */
  span?: [number, number];
  callouts: ThreadCallout[];
}

/** The four views of the document, as one variant of it, with any section and thread callouts. */
async function drawVariant(
  doc: SparrowDocument,
  variant: string | null,
  rebuilder: Rebuilder,
  geometry: GeometryClient,
  section: SectionAsk,
): Promise<Drawn | null> {
  const d = variant ? variantDocument(doc, variant, await getSolver()) : doc;
  const made = await drawingShape(d, rebuilder, geometry);
  if (!made) return null;
  try {
    const r = await drawingViews(geometry, made.shape, section ?? undefined);
    return { ...r, callouts: made.mesh ? threadCallouts(d.part, made.mesh) : [] };
  } finally {
    if (made.release.length) void geometry.request({ op: 'release', shapes: made.release });
  }
}

/**
 * A 2D drawing of the part or assembly: front, top, right and iso views with
 * overall sizes, and a parts list for assemblies. Exports PDF, DXF and SVG.
 */
export function DrawingView({
  doc,
  rebuilder,
  geometry,
  onClose,
  onError,
  onExported,
  onSettings,
}: {
  doc: SparrowDocument;
  rebuilder: Rebuilder;
  geometry: GeometryClient;
  onClose: () => void;
  onError: (message: string) => void;
  onExported?: () => void;
  /** Saves the setup with the document. Called on a change, and on the first export. */
  onSettings: (settings: DrawingSettings) => void;
}) {
  const saved0 = doc.drawing;
  const [size, setSize] = useState<SheetSize>(() => saved0?.size ?? defaultSize());
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [section, setSection] = useState<SectionAsk>(() => saved0?.section ?? null);
  // What is typed in the section position box, applied on Enter or leaving it.
  const [atDraft, setAtDraft] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const variants = doc.assembly ? [] : variantNames(doc);
  // Starts on the saved variant, else the one the part is set to; null draws the part as it is.
  const [variant, setVariant] = useState<string | null>(() => {
    const v = saved0 ? saved0.variant : doc.part.variant;
    return v && variants.includes(v) ? v : null;
  });
  const save = (next: { size?: SheetSize; variant?: string | null; section?: SectionAsk } = {}) => {
    const v = next.variant === undefined ? variant : next.variant;
    const sec = next.section === undefined ? section : next.section;
    onSettings({
      size: next.size ?? size,
      ...(v ? { variant: v } : {}),
      ...(sec ? { section: sec } : {}),
    });
  };
  /** The first export keeps the setup, so the drawing opens in one click from then on. */
  const keepFirst = () => !doc.drawing && save();

  // Project when opened and when the variant changes. The views do not depend on the sheet size.
  const docRef = useRef(doc);
  useEffect(() => {
    let live = true;
    setDrawn(null);
    void (async () => {
      try {
        const v = await drawVariant(docRef.current, variant, rebuilder, geometry, section);
        if (!live) return;
        if (!v) {
          onError(
            variant
              ? `${variant} doesn't build. Fix it, or pick another variant.`
              : 'Nothing to draw yet. Make a solid first.',
          );
          if (!variant) onClose();
          return;
        }
        setDrawn(v);
        if (v.section) setAtDraft(String(Number(v.section.at.toFixed(2))));
      } catch (e) {
        if (live) {
          onError(`Could not make the drawing: ${e instanceof Error ? e.message : String(e)}`);
          onClose();
        }
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rebuilder, geometry, variant, section]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const sheet = useMemo(
    () =>
      drawn &&
      layoutDrawing({
        title: titleOf(doc, variant),
        size,
        views: drawn.views,
        bom: doc.assembly ? partsList(doc.assembly) : undefined,
        date: today(),
        section: drawn.section,
        callouts: drawn.callouts,
      }),
    [drawn, size, doc, variant],
  );
  const svg = useMemo(() => sheet && sheetToSvg(sheet), [sheet]);
  const preview = useMemo(
    () => svg && URL.createObjectURL(new Blob([svg], { type: MIME.svg })),
    [svg],
  );
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  /** Moves the cut to the typed position, kept inside the part. */
  const applyAt = () => {
    if (!section || !drawn?.span) return;
    const v = Number(atDraft);
    const [lo, hi] = drawn.span;
    if (!Number.isFinite(v) || atDraft.trim() === '') {
      setAtDraft(drawn.section ? String(Number(drawn.section.at.toFixed(2))) : '');
      return;
    }
    const at = Math.min(hi - 0.01, Math.max(lo + 0.01, v));
    if (drawn.section && Math.abs(drawn.section.at - at) < 1e-9) return;
    setSection({ view: section.view, at });
    save({ section: { view: section.view, at } });
  };

  const exportAs = async (format: Format) => {
    if (!sheet || !svg) return;
    const data = format === 'pdf' ? sheetToPdf(sheet) : format === 'dxf' ? sheetToDxf(sheet) : svg;
    try {
      const saved = await saveFile(
        data,
        `${safeName(titleOf(doc, variant))} drawing.${format}`,
        MIME[format],
        EXPORT_TYPES[format],
      );
      setProblem(null);
      if (saved) {
        setSaved(`Exported ${saved.name}`);
        keepFirst();
        onExported?.();
      }
    } catch (e) {
      setSaved(null);
      setProblem(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /** One PDF per variant, named after it, in one zip. */
  const exportEvery = async () => {
    setBusy(true);
    setSaved(null);
    try {
      const files: { name: string; data: Uint8Array }[] = [];
      for (const v of variants) {
        const ask = drawn?.section ?? section;
        const got = await drawVariant(doc, v, rebuilder, geometry, ask);
        if (!got) throw new Error(`${v} doesn't build. Fix it, then try again.`);
        const title = titleOf(doc, v);
        const page = layoutDrawing({
          title,
          size,
          views: got.views,
          date: today(),
          section: got.section,
          callouts: got.callouts,
        });
        files.push({ name: `${safeName(title)} drawing.pdf`, data: sheetToPdf(page) });
      }
      const done = await saveFile(
        zipFiles(files),
        `${safeName(doc.name)} drawings.zip`,
        'application/zip',
        EXPORT_TYPES.zip,
      );
      setProblem(null);
      if (done) {
        setSaved(`Exported ${done.name}`);
        keepFirst();
        onExported?.();
      }
    } catch (e) {
      setProblem(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Drawing"
      data-ui-id="drawing"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 25,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--ground)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '10px 16px',
          borderBottom: '1px solid var(--line)',
          background: 'var(--surface)',
          flexWrap: 'wrap',
        }}
      >
        <Icon name="drawing" />
        <strong style={{ fontSize: 'var(--text-md)' }}>Drawing</strong>
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            marginLeft: 12,
            fontSize: 'var(--text-md)',
          }}
        >
          Sheet
          <select
            data-ui-id="drawing.size"
            value={size}
            onChange={(e) => {
              const next = e.target.value as SheetSize;
              setSize(next);
              save({ size: next });
            }}
            style={{ height: 32 }}
          >
            {SIZES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        {variants.length > 0 && (
          <label
            style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-md)' }}
          >
            Variant
            <select
              data-ui-id="drawing.variant"
              value={variant ?? ''}
              onChange={(e) => {
                const next = e.target.value || null;
                setVariant(next);
                save({ variant: next });
              }}
              style={{ height: 32 }}
            >
              <option value="">As it is now</option>
              {variants.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        )}
        <label
          style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-md)' }}
        >
          Section
          <select
            data-ui-id="drawing.section"
            value={section?.view ?? ''}
            onChange={(e) => {
              const view = e.target.value as SectionSpec['view'] | '';
              setSection(view ? { view } : null);
              save({ section: view ? { view } : null });
            }}
            style={{ height: 32 }}
          >
            <option value="">None</option>
            <option value="front">Front view</option>
            <option value="right">Right view</option>
          </select>
        </label>
        {section && drawn?.span && (
          <label
            style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--text-md)' }}
            title={`Where the cut crosses ${section.view === 'front' ? 'Y' : 'X'}, ${Number(drawn.span[0].toFixed(2))} to ${Number(drawn.span[1].toFixed(2))} mm`}
          >
            at {section.view === 'front' ? 'Y' : 'X'}
            <input
              data-ui-id="drawing.section.at"
              type="number"
              step={0.5}
              value={atDraft}
              onChange={(e) => setAtDraft(e.target.value)}
              onBlur={() => applyAt()}
              onKeyDown={(e) => e.key === 'Enter' && applyAt()}
              style={{ width: 72, height: 32 }}
            />
            mm
          </label>
        )}
        {sheet && (
          <span style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)' }}>
            Scale {scaleLabel(sheet.scale)}
          </span>
        )}
        <div style={{ flex: 1 }} />
        {(problem ?? saved) && (
          <span
            role="status"
            data-ui-id="drawing.status"
            style={{
              fontSize: 'var(--text-sm)',
              color: problem ? 'var(--danger, #b42318)' : 'var(--muted)',
            }}
          >
            {problem ?? saved}
          </span>
        )}
        {variants.length > 1 && (
          <button
            className="btn ghost"
            data-ui-id="drawing.export.every"
            disabled={busy}
            title="One PDF per variant, in a zip"
            onClick={() => void exportEvery()}
          >
            {busy ? <span className="spinner" aria-hidden /> : null} Every variant
          </button>
        )}
        {(['pdf', 'dxf', 'svg'] as const).map((f) => (
          <button
            key={f}
            className={f === 'pdf' ? 'btn cta' : 'btn ghost'}
            data-ui-id={`drawing.export.${f}`}
            disabled={!sheet}
            onClick={() => void exportAs(f)}
          >
            {f === 'pdf' && <Icon name="download" />} {f.toUpperCase()}
          </button>
        ))}
        <button
          ref={closeRef}
          className="btn ghost icon"
          data-ui-id="drawing.close"
          aria-label="Close drawing"
          title="Close (Esc)"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <div
        style={{
          flex: 1,
          minHeight: 0,
          position: 'relative',
          display: 'grid',
          placeItems: 'center',
        }}
      >
        {preview ? (
          <img
            data-ui-id="drawing.sheet"
            src={preview}
            alt={`Drawing of ${doc.name}`}
            style={{
              position: 'absolute',
              inset: 24,
              margin: 'auto',
              maxWidth: 'calc(100% - 48px)',
              maxHeight: 'calc(100% - 48px)',
              boxShadow: '0 12px 32px rgba(22,33,58,.18)',
              borderRadius: 2,
            }}
          />
        ) : (
          <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="spinner" aria-hidden /> Drawing views…
          </span>
        )}
      </div>
    </div>
  );
}
