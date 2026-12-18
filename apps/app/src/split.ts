import {
  PRINTER_PRESETS,
  SplitError,
  type Printer,
  type SplitAdvice,
  type SplitInput,
} from '@sparrowcad/core';
import { useCallback, useState } from 'react';

/** Finds split plans in a worker; rejects with SplitError. A new run stops the last one. */
let current: Worker | null = null;
export function runSplit(input: SplitInput): Promise<SplitAdvice> {
  current?.terminate();
  const w = new Worker(new URL('./split.worker.ts', import.meta.url), { type: 'module' });
  current = w;
  return new Promise((resolve, reject) => {
    w.onmessage = (
      e: MessageEvent<{ ok?: SplitAdvice; error?: { message: string; hint: string } }>,
    ) => {
      w.terminate();
      if (current === w) current = null;
      if (e.data.ok) resolve(e.data.ok);
      else reject(new SplitError(e.data.error!.message, e.data.error!.hint));
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new SplitError('Finding splits stopped.', e.message || 'Try again.'));
    };
    w.postMessage(input);
  });
}

export function cancelSplit() {
  current?.terminate();
  current = null;
}

/**
 * The person's printers. They stay on this device, like other preferences;
 * nothing is sent anywhere.
 */
export interface Printers {
  list: Printer[];
  /** The one to split for. */
  active: string;
}

const KEY = 'sparrowcad.printers.v1';

function load(): Printers {
  const fallback: Printers = {
    list: [{ ...PRINTER_PRESETS[1]!, id: 'p1', name: 'My printer' }],
    active: 'p1',
  };
  try {
    const raw = localStorage.getItem(KEY);
    const saved = raw ? (JSON.parse(raw) as Printers) : null;
    return saved?.list?.length ? saved : fallback;
  } catch {
    return fallback;
  }
}

export function usePrinters() {
  const [printers, setPrinters] = useState<Printers>(load);
  const update = useCallback((next: Printers) => {
    setPrinters(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Private browsing can block storage; printers then last for the visit.
    }
  }, []);
  return [printers, update] as const;
}
