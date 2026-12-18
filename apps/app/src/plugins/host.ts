import type { Command, SparrowDocument } from '@sparrowcad/core';
import { useCallback, useState } from 'react';
import type { PluginInfo } from './runtime';

/** Installed plugins live in this browser only, like the rest of the app's state. */
const KEY = 'sparrowcad.plugins.v1';
const MAX_SOURCE = 200_000;
const TIMEOUT_MS = 5000;

export interface InstalledPlugin {
  id: string;
  source: string;
  info: PluginInfo;
}

type Reply = { ok: true; info?: PluginInfo; commands?: Command[] } | { ok: false; error: string };

/** One call in a fresh worker, ended afterwards or after five seconds. */
function call(message: object): Promise<Reply> {
  return new Promise((resolve) => {
    const w = new Worker(new URL('../plugin.worker.ts', import.meta.url), { type: 'module' });
    const done = (r: Reply) => {
      clearTimeout(t);
      w.terminate();
      resolve(r);
    };
    const t = setTimeout(
      () => done({ ok: false, error: 'The plugin took too long and was stopped.' }),
      TIMEOUT_MS,
    );
    w.onmessage = (e: MessageEvent<Reply>) => done(e.data);
    w.onerror = (e) => done({ ok: false, error: `The plugin failed: ${e.message}` });
    w.postMessage(message);
  });
}

export async function inspectPlugin(source: string): Promise<PluginInfo> {
  if (source.length > MAX_SOURCE) throw new Error('That plugin is too big (over 200 kB).');
  const r = await call({ kind: 'info', source });
  if (!r.ok) throw new Error(r.error);
  return r.info!;
}

export async function runPlugin(
  p: InstalledPlugin,
  action: string,
  input: Record<string, number | string>,
  doc: SparrowDocument,
): Promise<Command[]> {
  const r = await call({ kind: 'run', source: p.source, action, input, doc });
  if (!r.ok) throw new Error(r.error);
  return r.commands!;
}

function load(): InstalledPlugin[] {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as InstalledPlugin[]) : [];
  } catch {
    return [];
  }
}

export function usePlugins() {
  const [plugins, setPlugins] = useState<InstalledPlugin[]>(load);
  const save = useCallback((next: InstalledPlugin[]) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      throw new Error('There is no room left to keep this plugin in the browser.');
    }
    setPlugins(next);
  }, []);
  /** Installs, or replaces a plugin of the same name. */
  const install = useCallback(
    async (source: string) => {
      const info = await inspectPlugin(source);
      const rest = load().filter((p) => p.info.name !== info.name);
      save([...rest, { id: crypto.randomUUID(), source, info }]);
      return info;
    },
    [save],
  );
  const remove = useCallback((id: string) => save(load().filter((p) => p.id !== id)), [save]);
  return { plugins, install, remove };
}
