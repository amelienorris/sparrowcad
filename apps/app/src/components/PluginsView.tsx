import { useEffect, useRef, useState } from 'react';
import type { InstalledPlugin } from '../plugins/host';
import { pinKey } from '../plugins/pins';
import type { PluginAction } from '../plugins/runtime';
import { Icon } from './Icon';

export interface PluginRun {
  plugin: InstalledPlugin;
  action: PluginAction;
}

const card: React.CSSProperties = {
  padding: 16,
  borderRadius: 'var(--radius)',
  background: 'var(--surface)',
  border: '1px solid var(--line)',
  display: 'grid',
  gap: 10,
  fontSize: 'var(--text-md)',
};

/**
 * Plugins: install a plugin file, run its actions, remove it. Plugins run in
 * a sealed worker with no network, and only add features through commands.
 */
export function PluginsView({
  plugins,
  initial,
  onInstall,
  onRemove,
  onRun,
  pinned,
  onPin,
  onClose,
}: {
  plugins: InstalledPlugin[];
  initial: PluginRun | null;
  onInstall: (source: string) => Promise<string>;
  onRemove: (id: string) => void;
  /** Resolves to an error message, or null when the action ran. */
  onRun: (r: PluginRun, input: Record<string, number | string>) => Promise<string | null>;
  /** Pinned actions, as "<plugin>:<action>". */
  pinned: readonly string[];
  onPin: (key: string) => void;
  onClose: () => void;
}) {
  const [running, setRunning] = useState<PluginRun | null>(initial);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const install = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const name = await onInstall(await file.text());
      setStatus(`Installed ${name}.`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Plugins"
      data-ui-id="plugins"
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
        }}
      >
        <Icon name="plugin" />
        <strong style={{ fontSize: 'var(--text-md)' }}>Plugins</strong>
        <span style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)', marginLeft: 8 }}>
          Plugins run sealed off, with no internet. Changes can be undone.
        </span>
        <div style={{ flex: 1 }} />
        <button
          ref={closeRef}
          className="btn ghost icon"
          data-ui-id="plugins.close"
          aria-label="Close plugins"
          title="Close (Esc)"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 24 }}>
        <div style={{ maxWidth: 680, margin: '0 auto', display: 'grid', gap: 16 }}>
          {running ? (
            <RunForm
              run={running}
              busy={busy}
              onBack={() => setRunning(null)}
              onRun={async (input) => {
                setBusy(true);
                const problem = await onRun(running, input);
                setBusy(false);
                if (problem) setStatus(problem);
              }}
              status={status}
            />
          ) : (
            <>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <button
                  className="btn cta"
                  data-ui-id="plugins.install"
                  disabled={busy}
                  onClick={() => fileRef.current?.click()}
                >
                  Install plugin file
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".js,text/javascript"
                  data-ui-id="plugins.file"
                  className="sr-only"
                  tabIndex={-1}
                  onChange={(e) => void install(e.target.files?.[0])}
                />
                {status && (
                  <span role="status" data-ui-id="plugins.status" style={{ color: 'var(--muted)' }}>
                    {status}
                  </span>
                )}
              </div>
              {plugins.length === 0 && (
                <p style={{ color: 'var(--muted)', margin: 0 }} data-ui-id="plugins.empty">
                  No plugins yet. Install a .js plugin file to add your own tools.
                </p>
              )}
              {plugins.map((p) => (
                <section key={p.id} style={card} aria-label={p.info.name}>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                    <strong>{p.info.name}</strong>
                    <span style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)' }}>
                      {p.info.version}
                    </span>
                    <div style={{ flex: 1 }} />
                    <button
                      className="btn ghost"
                      data-ui-id={`plugins.remove:${p.info.name}`}
                      onClick={() => {
                        onRemove(p.id);
                        setStatus(`Removed ${p.info.name}.`);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                  {p.info.description && (
                    <span style={{ color: 'var(--muted)' }}>{p.info.description}</span>
                  )}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {p.info.actions.map((a) => {
                      const key = pinKey(p.info.name, a.id);
                      const on = pinned.includes(key);
                      return (
                        <span key={a.id} className="plugin-action">
                          <button
                            className="btn"
                            data-ui-id={`plugins.action:${p.info.name}:${a.id}`}
                            onClick={() => {
                              setStatus(null);
                              setRunning({ plugin: p, action: a });
                            }}
                          >
                            {a.title}
                          </button>
                          <button
                            className="btn icon ghost"
                            data-ui-id={`plugins.pin:${p.info.name}:${a.id}`}
                            aria-pressed={on}
                            aria-label={on ? `Unpin ${a.title}` : `Pin ${a.title} to the toolbar`}
                            title={on ? 'Unpin from the toolbar' : 'Pin to the toolbar'}
                            onClick={() => onPin(key)}
                          >
                            <Icon name="pin" />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                </section>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function RunForm({
  run,
  busy,
  status,
  onBack,
  onRun,
}: {
  run: PluginRun;
  busy: boolean;
  status: string | null;
  onBack: () => void;
  onRun: (input: Record<string, number | string>) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(run.action.inputs.map((i) => [i.key, String(i.default)])),
  );
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onRun(
      Object.fromEntries(
        run.action.inputs.map((i) => [
          i.key,
          i.type === 'number' ? Number(values[i.key]) : (values[i.key] ?? ''),
        ]),
      ),
    );
  };
  return (
    <form
      noValidate
      style={card}
      onSubmit={submit}
      aria-label={run.action.title}
      data-ui-id="plugins.form"
    >
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <strong>{run.action.title}</strong>
        <span style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)' }}>
          {run.plugin.info.name}
        </span>
      </div>
      {run.action.inputs.map((i) => (
        <label key={i.key} style={{ display: 'grid', gap: 4, fontWeight: 500 }}>
          {i.label}
          {i.type === 'choice' ? (
            <select
              data-ui-id={`plugins.input:${i.key}`}
              value={values[i.key]}
              onChange={(e) => setValues((v) => ({ ...v, [i.key]: e.target.value }))}
              style={{ height: 36 }}
            >
              {(i.options ?? []).map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          ) : (
            <input
              data-ui-id={`plugins.input:${i.key}`}
              type={i.type === 'number' ? 'number' : 'text'}
              min={i.min}
              max={i.max}
              step="any"
              value={values[i.key]}
              onChange={(e) => setValues((v) => ({ ...v, [i.key]: e.target.value }))}
              style={{ height: 36 }}
            />
          )}
        </label>
      ))}
      {status && (
        <span role="alert" data-ui-id="plugins.error" style={{ color: 'var(--redtext)' }}>
          {status}
        </span>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="submit" className="btn cta" data-ui-id="plugins.run" disabled={busy}>
          {busy ? 'Running…' : 'Run'}
        </button>
        <button type="button" className="btn ghost" data-ui-id="plugins.back" onClick={onBack}>
          Back
        </button>
      </div>
    </form>
  );
}
