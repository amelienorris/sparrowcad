import { OcctKernel } from 'occt-wasm';
import { GeometryClient, inProcessTransport } from '@sparrowcad/protocol';
import { OcctGeometryService } from './service.js';

/** Starts the service in this thread. For tests, scripts and the future CLI. */
export async function createNodeGeometryClient() {
  const kernel = await OcctKernel.init();
  const service = new OcctGeometryService(kernel);
  const client = new GeometryClient(inProcessTransport((m) => service.handle(m)));
  return { client, service, kernel };
}
