/// <reference lib="webworker" />
/**
 * Web Worker entry. The app starts this worker and talks to it with
 * GeometryClient over postMessage. Mesh and export buffers are transferred,
 * not copied.
 */
import { OcctKernel } from 'occt-wasm';
import type { RequestEnvelope, ResponseEnvelope } from '@sparrowcad/protocol';
import { OcctGeometryService } from './service.js';

declare const self: DedicatedWorkerGlobalScope;

let ready: Promise<OcctGeometryService> | undefined;

/** The host may send { init: { wasmUrl } } first so the bundler can serve the binary. */
self.onmessage = async (ev: MessageEvent<RequestEnvelope | { init: { wasmUrl?: string } }>) => {
  const data = ev.data;
  if ('init' in data) {
    ready ??= OcctKernel.init(data.init.wasmUrl ? { wasm: data.init.wasmUrl } : {}).then(
      (k) => new OcctGeometryService(k),
    );
    return;
  }
  ready ??= OcctKernel.init().then((k) => new OcctGeometryService(k));
  let res: ResponseEnvelope;
  try {
    res = await (await ready).handle(data);
  } catch (e) {
    res = {
      v: data.v,
      id: data.id,
      ok: false,
      error: { code: 'INTERNAL', message: `geometry service failed to start: ${String(e)}` },
    };
  }
  self.postMessage(res, transferables(res));
};

function transferables(res: ResponseEnvelope): Transferable[] {
  if (!res.ok || typeof res.result !== 'object' || res.result === null) return [];
  const out: Transferable[] = [];
  for (const v of Object.values(res.result)) {
    if (ArrayBuffer.isView(v) && v.buffer instanceof ArrayBuffer) out.push(v.buffer);
  }
  return out;
}
