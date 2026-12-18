import type { SparrowDocument } from '@sparrowcad/core';
import { BLOCKED, PluginError, SHADOWED, evaluatePlugin, runAction } from './plugins/runtime';

/**
 * Runs one plugin call, then the app ends this worker. Before any plugin code
 * runs, the worker loses its ways out: no network, storage, other workers or
 * further scripts. Plugin code also gets those names shadowed to undefined.
 */
const reply = self.postMessage.bind(self);
for (const name of BLOCKED) {
  for (let o: object | null = self; o; o = Object.getPrototypeOf(o)) {
    try {
      if (Object.prototype.hasOwnProperty.call(o, name))
        Object.defineProperty(o, name, { value: undefined, configurable: false, writable: false });
    } catch {
      // Not configurable here; the shadowing below still hides it.
    }
  }
}

type Request =
  | { kind: 'info'; source: string }
  | {
      kind: 'run';
      source: string;
      action: string;
      input: Record<string, number | string>;
      doc: SparrowDocument;
    };

self.onmessage = (e: MessageEvent<Request>) => {
  const m = e.data;
  try {
    const { info, runs } = evaluatePlugin(m.source, SHADOWED);
    if (m.kind === 'info') reply({ ok: true, info });
    else reply({ ok: true, commands: runAction(runs, info, m.action, m.input, m.doc) });
  } catch (err) {
    reply({
      ok: false,
      error: err instanceof PluginError ? err.message : `The plugin failed: ${String(err)}`,
    });
  }
};
