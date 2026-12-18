import {
  SHEETS,
  drawingShape,
  layoutDrawing,
  partsList,
  scaleLabel,
  projectViews,
  sheetToDxf,
  sheetToPdf,
  sheetToSvg,
  type Rebuilder,
  type SheetSize,
  type SparrowDocument,
  type ViewLines,
  type ViewName,
} from '@sparrowcad/core';
import type { GeometryClient } from '@sparrowcad/protocol';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EXPORT_TYPES, safeName, saveFile } from '../files';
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
}: {
  doc: SparrowDocument;
  rebuilder: Rebuilder;
  geometry: GeometryClient;
  onClose: () => void;
  onError: (message: string) => void;
  onExported?: () => void;
}) {
  const [size, setSize] = useState<SheetSize>(defaultSize);
  const [views, setViews] = useState<Record<ViewName, ViewLines> | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Project once when opened. The views do not depend on the sheet size.
  const docRef = useRef(doc);
  useEffect(() => {
    let live = true;
    void (async () => {
      let release: string[] = [];
      try {
        const made = await drawingShape(docRef.current, rebuilder, geometry);
        if (!made) {
          if (live) {
            onError('Nothing to draw yet. Make a solid first.');
            onClose();
          }
          return;
        }
        release = made.release;
        const v = await projectViews(geometry, made.shape);
        if (live) setViews(v);
      } catch (e) {
        if (live) {
          onError(`Could not make the drawing: ${e instanceof Error ? e.message : String(e)}`);
          onClose();
        }
      } finally {
        if (release.length) void geometry.request({ op: 'release', shapes: release });
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rebuilder, geometry]);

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
      views &&
      layoutDrawing({
        title: doc.name,
        size,
        views,
        bom: doc.assembly ? partsList(doc.assembly) : undefined,
        date: today(),
      }),
    [views, size, doc.name, doc.assembly],
  );
  const svg = useMemo(() => sheet && sheetToSvg(sheet), [sheet]);
  const preview = useMemo(
    () => svg && URL.createObjectURL(new Blob([svg], { type: MIME.svg })),
    [svg],
  );
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const exportAs = async (format: Format) => {
    if (!sheet || !svg) return;
    const data = format === 'pdf' ? sheetToPdf(sheet) : format === 'dxf' ? sheetToDxf(sheet) : svg;
    try {
      const saved = await saveFile(
        data,
        `${safeName(doc.name)} drawing.${format}`,
        MIME[format],
        EXPORT_TYPES[format],
      );
      setProblem(null);
      if (saved) {
        setSaved(`Exported ${saved.name}`);
        onExported?.();
      }
    } catch (e) {
      setSaved(null);
      setProblem(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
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
            onChange={(e) => setSize(e.target.value as SheetSize)}
            style={{ height: 32 }}
          >
            {SIZES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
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
