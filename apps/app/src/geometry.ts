import {
  GeometryClient,
  PROTOCOL_VERSION,
  decodeBinary,
  type GeometryOp,
  type HelloResult,
  type RequestEnvelope,
  type ResponseEnvelope,
  type Transport,
} from '@sparrowcad/protocol';
import wasmUrl from 'occt-wasm/dist/occt-wasm.wasm?url';

export type Engine = 'native' | 'wasm';

const MODELING: GeometryOp[] = [
  'extrude',
  'revolve',
  'fuse',
  'cut',
  'fillet',
  'chamfer',
  'shell',
  'hole',
  'tessellate',
  'measure',
  'export',
];
const PROBE_ID = -1;

/**
 * Starts the geometry service and returns a client right away. In the desktop
 * app it first tries the native service (started by the Tauri shell); if that
 * is missing, too old, or built without Open CASCADE, it uses the WebAssembly
 * service in a Web Worker, as the browser does. Requests sent before the
 * choice is made wait in a queue.
 */
export function startGeometry(onCrash: (message: string) => void): {
  client: GeometryClient;
  engine: Promise<Engine>;
} {
  let target: Transport | null = null;
  const queue: RequestEnvelope[] = [];
  let listener: ((m: ResponseEnvelope) => void) | undefined;
  const transport: Transport = {
    send: (msg) => (target ? target.send(msg) : queue.push(msg)),
    onMessage: (h) => (listener = h),
    close: () => target?.close?.(),
  };
  const client = new GeometryClient(transport);
  const crash = (message: string) => {
    client.failAll('The geometry service stopped.');
    onCrash(message);
  };

  const engine = (async (): Promise<Engine> => {
    const native = isDesktop() ? await startNative((m) => listener?.(m), crash) : null;
    const chosen: Engine = native ? 'native' : 'wasm';
    target = native ?? startWorker((m) => listener?.(m), crash);
    for (const msg of queue.splice(0)) target.send(msg);
    return chosen;
  })();
  return { client, engine };
}

function startWorker(deliver: (m: ResponseEnvelope) => void, crash: (m: string) => void) {
  const worker = new Worker(new URL('./geometry.worker.ts', import.meta.url), { type: 'module' });
  worker.postMessage({ init: { wasmUrl } });
  worker.onmessage = (ev: MessageEvent<ResponseEnvelope>) => deliver(ev.data);
  worker.onerror = (ev) => crash(ev.message || 'The geometry service stopped.');
  return {
    send: (msg: RequestEnvelope) => worker.postMessage(msg),
    onMessage: () => {},
    close: () => worker.terminate(),
  } satisfies Transport;
}

const isDesktop = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Starts the native service through the desktop shell, or returns null to fall back. */
async function startNative(
  deliver: (m: ResponseEnvelope) => void,
  crash: (m: string) => void,
): Promise<Transport | null> {
  try {
    const { Channel, invoke } = await import('@tauri-apps/api/core');
    let ready = false;
    let probe: ((m: ResponseEnvelope) => void) | null = null;
    const channel = new Channel<string>();
    channel.onmessage = (line) => {
      if (line === '') {
        if (ready) crash('The native geometry service stopped.');
        return;
      }
      const msg = decodeBinary(JSON.parse(line)) as ResponseEnvelope;
      if (msg.id === PROBE_ID) probe?.(msg);
      else deliver(msg);
    };
    await invoke<string>('geometry_start', { onMessage: channel });
    const send = (msg: RequestEnvelope) =>
      void invoke('geometry_send', { line: JSON.stringify(msg) }).catch((e: unknown) =>
        crash(String(e)),
      );

    const hello = await new Promise<HelloResult | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 5000);
      probe = (m) => {
        clearTimeout(timer);
        resolve(m.ok ? (m.result as HelloResult) : null);
      };
      send({ v: PROTOCOL_VERSION, id: PROBE_ID, req: { op: 'hello', clientVersion: 1 } });
    });
    if (
      !hello ||
      hello.protocolVersion !== PROTOCOL_VERSION ||
      !MODELING.every((op) => hello.ops.includes(op))
    ) {
      console.info('[geometry] native service unusable, using WebAssembly', hello);
      return null;
    }
    ready = true;
    return { send, onMessage: () => {}, close: () => {} };
  } catch (e) {
    console.info('[geometry] native service not available, using WebAssembly:', e);
    return null;
  }
}
