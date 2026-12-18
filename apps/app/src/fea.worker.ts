import { FeaError, solveStatic, type FeaInput } from '@sparrowcad/core';

/** Runs one strength check off the main thread, so the app stays responsive. */
self.onmessage = (e: MessageEvent<FeaInput>) => {
  try {
    const r = solveStatic(e.data);
    self.postMessage({ ok: r }, { transfer: [r.vertexStress.buffer, r.cellStress.values.buffer] });
  } catch (err) {
    self.postMessage({
      error:
        err instanceof FeaError
          ? { message: err.message, hint: err.hint }
          : { message: 'The strength check stopped.', hint: String(err) },
    });
  }
};
