import { CamError, type CamResult, type CamSettings } from '@sparrowcad/core';
import type { MeshData } from '@sparrowcad/protocol';

/** Makes toolpaths in a worker; rejects with CamError. A new run stops the last one. */
let current: Worker | null = null;
export function runCam(mesh: MeshData, settings: CamSettings): Promise<CamResult> {
  current?.terminate();
  const w = new Worker(new URL('./cam.worker.ts', import.meta.url), { type: 'module' });
  current = w;
  return new Promise((resolve, reject) => {
    w.onmessage = (
      e: MessageEvent<{ ok?: CamResult; error?: { message: string; hint: string } }>,
    ) => {
      w.terminate();
      if (current === w) current = null;
      if (e.data.ok) resolve(e.data.ok);
      else reject(new CamError(e.data.error!.message, e.data.error!.hint));
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new CamError('Making toolpaths stopped.', e.message || 'Try again.'));
    };
    w.postMessage({ mesh, settings });
  });
}

export function cancelCam() {
  current?.terminate();
  current = null;
}
