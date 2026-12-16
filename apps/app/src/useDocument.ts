import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  CommandBus,
  CommandError,
  Rebuilder,
  createDocument,
  type Command,
  type RebuildResult,
  type SparrowDocument,
} from '@sparrowcad/core';
import type { GeometryClient } from '@sparrowcad/protocol';

export type ServiceState = 'starting' | 'ready' | 'failed';

/**
 * Wires the command bus to the rebuild engine. Every document change
 * triggers a rebuild; results for documents that have since changed are
 * dropped, so the view always matches the latest edit.
 */
export function useDocument(geometry: GeometryClient) {
  const bus = useMemo(() => new CommandBus(createDocument()), []);
  const rebuilder = useMemo(() => new Rebuilder(geometry), [geometry]);
  const doc = useSyncExternalStore(
    (cb) => bus.subscribe(cb),
    () => bus.doc,
  );
  const [result, setResult] = useState<RebuildResult | null>(null);
  const [service, setService] = useState<ServiceState>('starting');
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(doc);
  latest.current = doc;

  useEffect(() => {
    geometry.hello().then(
      () => setService('ready'),
      () => setService('failed'),
    );
  }, [geometry]);

  // Any change to the document (edit, undo, redo, open) makes an old error stale.
  useEffect(() => setError(null), [doc]);

  useEffect(() => {
    if (service !== 'ready') return;
    rebuilder.rebuild(doc).then(
      (r) => {
        if (r.doc === latest.current) setResult(r);
      },
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  }, [doc, rebuilder, service]);

  const run = (commands: Command | Command[], label?: string): boolean => {
    try {
      bus.execute(commands, label ? { label } : {});
      setError(null);
      return true;
    } catch (e) {
      if (e instanceof CommandError) {
        setError(e.message);
        return false;
      }
      throw e;
    }
  };

  const open = (next: SparrowDocument) => {
    bus.reset(next);
    setResult(null);
  };

  return { bus, doc, result, service, error, setError, run, open, rebuilder };
}
