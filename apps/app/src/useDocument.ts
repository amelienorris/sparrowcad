import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  CommandBus,
  CommandError,
  Rebuilder,
  applyCommand,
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
  /**
   * An uncommitted edit, such as a slider being dragged. It is rebuilt and
   * shown but never enters the document or the undo history.
   */
  const [preview, setPreviewDoc] = useState<SparrowDocument | null>(null);
  const shown = preview ?? doc;
  const latest = useRef(shown);
  latest.current = shown;
  const busy = useRef(false);

  useEffect(() => {
    geometry.hello().then(
      () => setService('ready'),
      () => setService('failed'),
    );
  }, [geometry]);

  // Any change to the document (edit, undo, redo, open) makes an old error stale.
  useEffect(() => setError(null), [doc]);

  // A committed change ends any preview.
  useEffect(() => setPreviewDoc(null), [doc]);

  // One rebuild at a time. While one runs, edits pile up and only the newest is
  // rebuilt next, so dragging a slider never queues a backlog.
  useEffect(() => {
    if (service !== 'ready') return;
    const kick = () => {
      if (busy.current) return;
      busy.current = true;
      const target = latest.current;
      rebuilder
        .rebuild(target)
        .then(
          (r) => {
            if (r.doc === latest.current) setResult(r);
          },
          (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
        )
        .finally(() => {
          busy.current = false;
          if (latest.current !== target) kick();
        });
    };
    kick();
  }, [shown, rebuilder, service]);

  /** Shows what a command would do without running it; null clears the preview. */
  const setPreview = (cmd: Command | null) => {
    if (!cmd) return setPreviewDoc(null);
    try {
      setPreviewDoc(applyCommand(bus.doc, cmd).doc);
    } catch (e) {
      if (!(e instanceof CommandError)) throw e;
      setPreviewDoc(null);
    }
  };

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

  return {
    bus,
    doc,
    shown,
    result,
    service,
    error,
    setError,
    run,
    open,
    rebuilder,
    setPreview,
  };
}
