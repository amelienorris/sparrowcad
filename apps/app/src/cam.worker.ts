import { CamError, makeToolpaths, type CamSettings } from '@sparrowcad/core';
import type { MeshData } from '@sparrowcad/protocol';

/** Makes toolpaths off the main thread, so the app stays responsive. */
self.onmessage = (e: MessageEvent<{ mesh: MeshData; settings: CamSettings }>) => {
  try {
    const r = makeToolpaths(e.data.mesh, e.data.settings);
    self.postMessage({ ok: r }, { transfer: [r.cuts.buffer] });
  } catch (err) {
    self.postMessage({
      error:
        err instanceof CamError
          ? { message: err.message, hint: err.hint }
          : { message: 'Making toolpaths stopped.', hint: String(err) },
    });
  }
};
