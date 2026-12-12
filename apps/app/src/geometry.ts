import {
  GeometryClient,
  type RequestEnvelope,
  type ResponseEnvelope,
  type Transport,
} from '@sparrowcad/protocol';
import wasmUrl from 'occt-wasm/dist/occt-wasm.wasm?url';

/**
 * Starts the geometry service in a Web Worker. The desktop shell uses the
 * same worker for now; the native C++ service will plug in here behind the
 * same Transport without changes elsewhere.
 */
export function startGeometry(onCrash: (message: string) => void): GeometryClient {
  const worker = new Worker(new URL('./geometry.worker.ts', import.meta.url), { type: 'module' });
  worker.postMessage({ init: { wasmUrl } });
  let listener: ((m: ResponseEnvelope) => void) | undefined;
  const transport: Transport = {
    send: (msg: RequestEnvelope) => worker.postMessage(msg),
    onMessage: (h) => (listener = h),
    close: () => worker.terminate(),
  };
  worker.onmessage = (ev: MessageEvent<ResponseEnvelope>) => listener?.(ev.data);
  const client = new GeometryClient(transport);
  worker.onerror = (ev) => {
    client.failAll('The geometry service stopped.');
    onCrash(ev.message || 'The geometry service stopped.');
  };
  return client;
}
