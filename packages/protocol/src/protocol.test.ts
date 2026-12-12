import { describe, expect, it } from 'vitest';
import {
  GeometryClient,
  GeometryServiceError,
  PROTOCOL_VERSION,
  inProcessTransport,
  planeToWorld,
  validateRequest,
  type RequestEnvelope,
  type ResponseEnvelope,
} from './index.js';

describe('validateRequest', () => {
  it('accepts a well formed extrude', () => {
    expect(
      validateRequest({
        op: 'extrude',
        profile: {
          kind: 'polygon',
          plane: 'XY',
          points: [
            [0, 0],
            [1, 0],
            [1, 1],
          ],
        },
        depth: 5,
        direction: 'one',
      }),
    ).toBeNull();
  });

  it('rejects bad input with a readable message', () => {
    expect(validateRequest({ op: 'extrude', profile: {}, depth: 5 })).toMatch(/polygon/);
    expect(
      validateRequest({ op: 'fillet', shape: 's1', radius: -1, edges: { kind: 'all' } }),
    ).toMatch(/positive/);
    expect(validateRequest({ op: 'explode' })).toMatch(/unknown op/);
    expect(validateRequest(null)).toMatch(/object/);
  });
});

describe('GeometryClient', () => {
  const fake = async (msg: RequestEnvelope): Promise<ResponseEnvelope> => {
    if (msg.req.op === 'hello')
      return {
        v: 1,
        id: msg.id,
        ok: true,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          service: 'fake',
          kernel: 'none',
          ops: ['hello'],
        },
      };
    return { v: 1, id: msg.id, ok: false, error: { code: 'UNSUPPORTED', message: 'nope' } };
  };

  it('round-trips a hello', async () => {
    const c = new GeometryClient(inProcessTransport(fake));
    await expect(c.hello()).resolves.toMatchObject({ service: 'fake' });
  });

  it('turns error responses into GeometryServiceError', async () => {
    const c = new GeometryClient(inProcessTransport(fake));
    const p = c.request({ op: 'measure', shape: 'x' });
    await expect(p).rejects.toBeInstanceOf(GeometryServiceError);
    await expect(p).rejects.toMatchObject({ code: 'UNSUPPORTED', op: 'measure' });
  });
});

describe('planes', () => {
  it('maps plane coordinates to world space', () => {
    expect(planeToWorld('XY', [2, 3])).toEqual([2, 3, 0]);
    expect(planeToWorld('XZ', [2, 3])).toEqual([2, 0, 3]);
    expect(planeToWorld('YZ', [2, 3])).toEqual([0, 2, 3]);
  });
});
