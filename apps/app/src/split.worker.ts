import { SplitError, suggestSplits, type SplitInput } from '@sparrowcad/core';

/** Finds split plans off the main thread, so the app stays responsive. */
self.onmessage = (e: MessageEvent<SplitInput>) => {
  try {
    self.postMessage({ ok: suggestSplits(e.data) });
  } catch (err) {
    self.postMessage({
      error:
        err instanceof SplitError
          ? { message: err.message, hint: err.hint }
          : { message: 'Finding splits stopped.', hint: String(err) },
    });
  }
};
