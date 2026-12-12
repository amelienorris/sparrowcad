import {
  PROTOCOL_VERSION,
  type GeometryError,
  type GeometryErrorCode,
  type GeometryOp,
  type RequestEnvelope,
  type RequestOf,
  type ResponseEnvelope,
  type ResultOf,
} from './messages.js';

/**
 * How messages travel. A Web Worker, a native child process, or a direct
 * in-process call all fit this shape, so the client never knows which one it
 * is talking to.
 */
export interface Transport {
  send(msg: RequestEnvelope): void;
  onMessage(handler: (msg: ResponseEnvelope) => void): void;
  close?(): void;
}

export class GeometryServiceError extends Error implements GeometryError {
  constructor(
    readonly code: GeometryErrorCode,
    message: string,
    readonly op: GeometryOp,
  ) {
    super(message);
    this.name = 'GeometryServiceError';
  }
}

/** Typed request/response client over any Transport. */
export class GeometryClient {
  private nextId = 1;
  private pending = new Map<
    number,
    { op: GeometryOp; resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();

  constructor(private readonly transport: Transport) {
    transport.onMessage((msg) => this.receive(msg));
  }

  request<Op extends GeometryOp>(req: RequestOf<Op>): Promise<ResultOf<Op>> {
    const id = this.nextId++;
    return new Promise<ResultOf<Op>>((resolve, reject) => {
      this.pending.set(id, { op: req.op, resolve: resolve as (v: unknown) => void, reject });
      this.transport.send({ v: PROTOCOL_VERSION, id, req });
    });
  }

  /** Handshake. Rejects if the service speaks a different protocol version. */
  async hello(): Promise<ResultOf<'hello'>> {
    const res = await this.request({ op: 'hello', clientVersion: PROTOCOL_VERSION });
    if (res.protocolVersion !== PROTOCOL_VERSION) {
      throw new GeometryServiceError(
        'VERSION_MISMATCH',
        `service speaks protocol ${res.protocolVersion}, app speaks ${PROTOCOL_VERSION}`,
        'hello',
      );
    }
    return res;
  }

  /** Fails every in-flight request, for example after the service crashed. */
  failAll(message: string): void {
    for (const [, p] of this.pending) p.reject(new GeometryServiceError('INTERNAL', message, p.op));
    this.pending.clear();
  }

  close(): void {
    this.failAll('geometry client closed');
    this.transport.close?.();
  }

  private receive(msg: ResponseEnvelope): void {
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new GeometryServiceError(msg.error.code, msg.error.message, p.op));
  }
}

/** A transport that calls a handler in the same thread. Used by tests and the CLI. */
export function inProcessTransport(
  handle: (msg: RequestEnvelope) => Promise<ResponseEnvelope>,
): Transport {
  let listener: ((msg: ResponseEnvelope) => void) | undefined;
  return {
    send(msg) {
      void handle(msg).then((res) => listener?.(res));
    },
    onMessage(h) {
      listener = h;
    },
  };
}
