import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { MeshData } from '@sparrowcad/protocol';
import { safeName, saveFile } from '../files';
import {
  MATERIAL_LABEL,
  SWATCHES,
  loadRenderSettings,
  renderPicture,
  saveRenderSettings,
  takesColor,
  type RenderAngle,
  type RenderBackground,
  type RenderMaterial,
  type RenderSettings,
} from '../render';
import { Icon } from './Icon';

const PNG = [{ description: 'PNG picture', accept: { 'image/png': ['.png'] } }];
const ANGLE_LABEL: Record<RenderAngle, string> = {
  iso: 'Three-quarter',
  low: 'Low',
  front: 'Front',
  top: 'Top',
};
const BG_LABEL: Record<RenderBackground, string> = {
  white: 'White',
  studio: 'Studio grey',
  dark: 'Dark',
  clear: 'See-through',
};

function toPng(c: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    c.toBlob(
      (b) =>
        b
          ? void b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject)
          : reject(new Error('The picture came out empty.')),
      'image/png',
    ),
  );
}

/** A clean picture of the part to share: material, light, backdrop, then PNG. */
export function RenderView({
  mesh,
  name,
  onClose,
}: {
  mesh: MeshData;
  name: string;
  onClose: () => void;
}) {
  const [s, setS] = useState<RenderSettings>(loadRenderSettings);
  const [preview, setPreview] = useState<string | null>(null);
  const [status, setStatus] = useState<{ text: string; bad?: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  const change = (p: Partial<RenderSettings>) => {
    const next = { ...s, ...p };
    setS(next);
    saveRenderSettings(next);
  };

  // Re-render the preview a moment after a change.
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        setPreview(renderPicture(mesh, s, 1200, 900).toDataURL('image/png'));
      } catch (e) {
        setStatus({ text: `Could not render: ${e instanceof Error ? e.message : e}`, bad: true });
      }
    }, 60);
    return () => clearTimeout(t);
  }, [mesh, s]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const save = async () => {
    setSaving(true);
    try {
      const png = await toPng(renderPicture(mesh, s, 2400, 1800));
      const done = await saveFile(png, `${safeName(name)}.png`, 'image/png', PNG);
      setStatus(done ? { text: `Saved ${done.name}` } : null);
    } catch (e) {
      setStatus({ text: `Could not save: ${e instanceof Error ? e.message : e}`, bad: true });
    } finally {
      setSaving(false);
    }
  };

  const chip = (on: boolean) => ({
    border: '1px solid var(--line)',
    background: on ? 'var(--minttint)' : undefined,
    height: 30,
    padding: '0 10px',
  });
  const group = (label: string, children: ReactNode) => (
    <div style={{ display: 'grid', gap: 6 }}>
      <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>{label}</span>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{children}</div>
    </div>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Render"
      data-ui-id="render"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 25,
        display: 'flex',
        background: 'var(--ground)',
      }}
    >
      <div style={{ flex: 1, minWidth: 0, position: 'relative' }}>
        {preview ? (
          <img
            data-ui-id="render.preview"
            src={preview}
            alt={`Render of ${name}`}
            style={{
              position: 'absolute',
              inset: 24,
              margin: 'auto',
              maxWidth: 'calc(100% - 48px)',
              maxHeight: 'calc(100% - 48px)',
              boxShadow: '0 12px 32px rgba(22,33,58,.18)',
              borderRadius: 4,
              background:
                s.background === 'clear'
                  ? 'repeating-conic-gradient(#e6e8eb 0 25%, #fff 0 50%) 0 0 / 20px 20px'
                  : undefined,
            }}
          />
        ) : (
          <span
            role="status"
            style={{
              position: 'absolute',
              inset: 0,
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span className="spinner" aria-hidden /> Rendering…
            </span>
          </span>
        )}
      </div>
      <aside
        aria-label="Render settings"
        style={{
          width: 300,
          flex: 'none',
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
          padding: 16,
          overflowY: 'auto',
          background: 'var(--surface)',
          borderLeft: '1px solid var(--line)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <strong style={{ fontSize: 'var(--text-lg)', flex: 1 }}>Render</strong>
          <button
            ref={closeRef}
            className="btn ghost icon"
            data-ui-id="render.close"
            aria-label="Close render"
            title="Close (Esc)"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
        {group(
          'Material',
          (Object.keys(MATERIAL_LABEL) as RenderMaterial[]).map((m) => (
            <button
              key={m}
              className="btn ghost"
              data-ui-id={`render.material.${m}`}
              aria-pressed={s.material === m}
              style={chip(s.material === m)}
              onClick={() => change({ material: m })}
            >
              {MATERIAL_LABEL[m]}
            </button>
          )),
        )}
        {takesColor(s.material) &&
          group('Colour', [
            ...SWATCHES.map((c) => (
              <button
                key={c}
                className="btn ghost icon"
                data-ui-id={`render.color.${c.slice(1)}`}
                aria-label={`Colour ${c}`}
                aria-pressed={s.color === c}
                onClick={() => change({ color: c })}
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 15,
                  background: c,
                  border: '1px solid var(--line)',
                  boxShadow:
                    s.color === c ? '0 0 0 2px var(--surface), 0 0 0 4px var(--sel)' : undefined,
                }}
              />
            )),
            <input
              key="custom"
              type="color"
              data-ui-id="render.color.custom"
              aria-label="Other colour"
              value={s.color}
              onChange={(e) => change({ color: e.target.value })}
              style={{ width: 30, height: 30, padding: 0, border: 0, background: 'none' }}
            />,
          ])}
        {group(
          'View',
          (Object.keys(ANGLE_LABEL) as RenderAngle[]).map((a) => (
            <button
              key={a}
              className="btn ghost"
              data-ui-id={`render.angle.${a}`}
              aria-pressed={s.angle === a}
              style={chip(s.angle === a)}
              onClick={() => change({ angle: a })}
            >
              {ANGLE_LABEL[a]}
            </button>
          )),
        )}
        {group(
          'Backdrop',
          (Object.keys(BG_LABEL) as RenderBackground[]).map((b) => (
            <button
              key={b}
              className="btn ghost"
              data-ui-id={`render.background.${b}`}
              aria-pressed={s.background === b}
              style={chip(s.background === b)}
              onClick={() => change({ background: b })}
            >
              {BG_LABEL[b]}
            </button>
          )),
        )}
        <label
          style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 'var(--text-md)' }}
        >
          <input
            type="checkbox"
            data-ui-id="render.shadow"
            checked={s.shadow}
            onChange={(e) => change({ shadow: e.target.checked })}
          />
          Shadow
        </label>
        <label
          style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 'var(--text-md)' }}
        >
          <input
            type="checkbox"
            data-ui-id="render.edges"
            checked={s.edges}
            onChange={(e) => change({ edges: e.target.checked })}
          />
          Outline edges
        </label>
        <div style={{ flex: 1 }} />
        {status && (
          <span
            role="status"
            data-ui-id="render.status"
            style={{
              fontSize: 'var(--text-sm)',
              color: status.bad ? 'var(--redtext)' : 'var(--muted)',
            }}
          >
            {status.text}
          </span>
        )}
        <button
          className="btn cta"
          data-ui-id="render.save"
          disabled={saving}
          onClick={() => void save()}
        >
          {saving ? <span className="spinner" aria-hidden /> : <Icon name="download" />} Save PNG
        </button>
      </aside>
    </div>
  );
}
