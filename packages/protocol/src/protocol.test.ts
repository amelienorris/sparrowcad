import { describe, expect, it } from 'vitest';
import {
  countersinkDepth,
  holeOutline,
  decodeBinary,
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
  it('checks measure targets', () => {
    const d = (a: unknown, b: unknown) => validateRequest({ op: 'distance', shape: 's1', a, b });
    expect(d({ face: 'f' }, { point: [0, 0, 1] })).toBeNull();
    expect(d({ edge: 'a|b' }, { face: 'f' })).toBeNull();
    expect(d({ face: 'f', edge: 'e' }, { face: 'f' })).toBe(
      'distance.a must have one of face, edge or point',
    );
    expect(d({ face: 'f' }, { point: [0, 0] })).toBe('distance.b.point must be three numbers');
    expect(validateRequest({ op: 'thickness', shape: 's1', face: 'f', at: [1, 2, 3] })).toBeNull();
    expect(validateRequest({ op: 'thickness', shape: 's1', face: 'f' })).toBe(
      'thickness.at must be three numbers',
    );
  });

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

  it('accepts a region with arcs and a circular hole', () => {
    expect(
      validateRequest({
        op: 'extrude',
        profile: {
          kind: 'region',
          plane: 'XZ',
          outer: {
            kind: 'segments',
            segments: [
              { kind: 'line', from: [0, 0], to: [10, 0] },
              { kind: 'arc', from: [10, 0], mid: [15, 5], to: [10, 10] },
              { kind: 'line', from: [10, 10], to: [0, 0] },
            ],
          },
          holes: [{ kind: 'circle', center: [5, 4], radius: 1 }],
        },
        depth: 2,
        direction: 'one',
      }),
    ).toBeNull();
    expect(
      validateRequest({
        op: 'extrude',
        profile: {
          kind: 'region',
          plane: 'XY',
          outer: { kind: 'circle', center: [0, 0], radius: 0 },
          holes: [],
        },
        depth: 2,
        direction: 'one',
      }),
    ).toMatch(/positive radius/);
  });

  it('accepts named edges and tagged segments', () => {
    expect(
      validateRequest({
        op: 'fillet',
        shape: 's1',
        radius: 1,
        edges: { kind: 'names', names: ['e1/side:l1|e1/end:l1'] },
        name: 'f1',
      }),
    ).toBeNull();
    expect(
      validateRequest({
        op: 'extrude',
        profile: {
          kind: 'region',
          plane: 'XY',
          outer: { kind: 'circle', center: [0, 0], radius: 2, tag: 'c#1' },
          holes: [],
        },
        depth: 1,
        direction: 'one',
      }),
    ).toMatch(/tag must be a name/);
  });

  it('rejects bad input with a readable message', () => {
    expect(validateRequest({ op: 'extrude', profile: {}, depth: 5 })).toMatch(/polygon/);
    expect(
      validateRequest({ op: 'fillet', shape: 's1', radius: -1, edges: { kind: 'all' } }),
    ).toMatch(/positive/);
    expect(validateRequest({ op: 'explode' })).toMatch(/unknown op/);
    expect(
      validateRequest({
        op: 'fillet',
        shape: 's1',
        radius: 1,
        edges: { kind: 'names', names: [] },
      }),
    ).toMatch(/at least one edge name/);
    expect(validateRequest(null)).toMatch(/object/);
  });

  it('checks chamfer requests', () => {
    expect(
      validateRequest({ op: 'chamfer', shape: 's1', distance: 1, edges: { kind: 'all' } }),
    ).toBeNull();
    expect(
      validateRequest({ op: 'chamfer', shape: 's1', distance: 0, edges: { kind: 'all' } }),
    ).toMatch(/chamfer.distance must be a positive/);
    expect(
      validateRequest({
        op: 'chamfer',
        shape: 's1',
        distance: 1,
        edges: { kind: 'names', names: [] },
      }),
    ).toMatch(/chamfer.edges.names/);
  });

  it('checks revolve requests', () => {
    const ok = {
      op: 'revolve',
      profile: {
        kind: 'polygon',
        plane: 'XZ',
        points: [
          [1, 0],
          [2, 0],
          [2, 1],
        ],
      },
      axis: { origin: [0, 0], direction: [0, 1] },
      angle: 90,
    };
    expect(validateRequest(ok)).toBeNull();
    expect(validateRequest({ ...ok, angle: 361 })).toMatch(/at most 360/);
    expect(validateRequest({ ...ok, axis: { origin: [0, 0], direction: [0, 0] } })).toMatch(
      /must not be zero/,
    );
    expect(validateRequest({ ...ok, profile: {} })).toMatch(/revolve.profile/);
    expect(validateRequest({ ...ok, profile: { ...ok.profile, offset: 5 } })).toBeNull();
    expect(validateRequest({ ...ok, profile: { ...ok.profile, offset: 'up' } })).toMatch(
      /offset must be a number/,
    );
  });

  it('checks loft requests', () => {
    const square = {
      kind: 'polygon',
      plane: 'XY',
      points: [
        [0, 0],
        [10, 0],
        [10, 10],
      ],
    };
    const circle = {
      kind: 'region',
      plane: 'XY',
      offset: 20,
      outer: { kind: 'circle', center: [5, 5], radius: 3 },
      holes: [],
    };
    const ok = { op: 'loft', profiles: [square, circle] };
    expect(validateRequest(ok)).toBeNull();
    expect(validateRequest({ ...ok, ruled: true, name: 'f1' })).toBeNull();
    expect(validateRequest({ ...ok, profiles: [square] })).toMatch(/at least 2/);
    expect(
      validateRequest({ ...ok, profiles: [square, { ...circle, holes: [circle.outer] }] }),
    ).toMatch(/without holes/);
    expect(validateRequest({ ...ok, ruled: 'yes' })).toMatch(/ruled/);
    expect(validateRequest({ ...ok, profiles: [square, {}] })).toMatch(/loft.profile/);
  });

  it('checks sweep requests', () => {
    const profile = {
      kind: 'region',
      plane: 'XZ',
      outer: { kind: 'circle', center: [0, 0], radius: 2 },
      holes: [],
    };
    const path = {
      plane: 'XY',
      segments: [
        { kind: 'line', from: [0, 0], to: [0, 20], tag: 'a' },
        { kind: 'arc', from: [0, 20], mid: [3, 27], to: [10, 30], tag: 'b' },
      ],
    };
    const ok = { op: 'sweep', profile, path };
    expect(validateRequest(ok)).toBeNull();
    expect(validateRequest({ ...ok, path: { ...path, segments: [] } })).toMatch(/at least one/);
    expect(
      validateRequest({
        ...ok,
        path: { ...path, segments: [path.segments[0], { ...path.segments[1], from: [1, 20] }] },
      }),
    ).toMatch(/head to tail/);
    expect(validateRequest({ ...ok, path: { ...path, plane: 'QQ' } })).toMatch(/path.plane/);
    expect(validateRequest({ ...ok, profile: {} })).toMatch(/sweep.profile/);
  });

  it('checks draft requests', () => {
    const ok = { op: 'draft', shape: 's1', faces: ['f'], angle: 3, plane: 'XY' };
    expect(validateRequest(ok)).toBeNull();
    expect(validateRequest({ ...ok, angle: -5, offset: 10, name: 'd1' })).toBeNull();
    expect(validateRequest({ ...ok, faces: [] })).toMatch(/at least one face/);
    expect(validateRequest({ ...ok, angle: 0 })).toMatch(/non-zero/);
    expect(validateRequest({ ...ok, angle: 90 })).toMatch(/under 90/);
    expect(validateRequest({ ...ok, plane: 'Q' })).toMatch(/draft.plane/);
  });

  it('checks compose and project requests', () => {
    const part = { shape: 's1', position: [0, 0, 0], rotation: [0, 0, 0, 1] };
    expect(validateRequest({ op: 'compose', parts: [part] })).toBeNull();
    expect(validateRequest({ op: 'compose', parts: [] })).toMatch(/at least one/);
    expect(
      validateRequest({ op: 'compose', parts: [{ ...part, rotation: [0, 0, 0, 2] }] }),
    ).toMatch(/unit quaternion/);
    expect(validateRequest({ op: 'move', ...part })).toBeNull();
    expect(validateRequest({ op: 'move', ...part, rotation: [1, 1, 0, 0] })).toMatch(
      /move.rotation/,
    );
    expect(validateRequest({ op: 'move', ...part, position: [0, 0] })).toMatch(/move.position/);
    expect(validateRequest({ op: 'reflect', shape: 's1', plane: 'YZ' })).toBeNull();
    expect(validateRequest({ op: 'offset', shape: 's1', faces: ['a'], distance: 2 })).toBeNull();
    const align = { op: 'align', shape: 's1', face: 'a', to: 'parallel', reference: { face: 'b' } };
    expect(validateRequest(align)).toBeNull();
    expect(validateRequest({ ...align, reference: { normal: [0, 0, 1] } })).toBeNull();
    expect(validateRequest({ ...align, reference: { normal: [0, 0, 0] } })).toMatch(/normal/);
    expect(validateRequest({ ...align, reference: { face: 'a' } })).toMatch(/another face/);
    expect(validateRequest({ ...align, to: 'square' })).toMatch(/align.to/);
    expect(
      validateRequest({
        ...align,
        to: 'concentric',
        reference: { axis: { origin: [0, 0, 0], direction: [0, 0, 1] } },
      }),
    ).toBeNull();
    expect(
      validateRequest({ ...align, to: 'concentric', reference: { normal: [0, 0, 1] } }),
    ).toMatch(/face or an axis/);
    expect(validateRequest({ op: 'defeature', shape: 's1', faces: ['a'] })).toBeNull();
    expect(validateRequest({ op: 'defeature', shape: 's1', faces: [] })).toMatch(/defeature.faces/);
    expect(validateRequest({ op: 'offset', shape: 's1', faces: ['a'], distance: 0 })).toMatch(
      /offset.distance/,
    );
    expect(validateRequest({ op: 'reflect', shape: 's1', plane: 'XX' })).toMatch(/reflect.plane/);
    const view = { op: 'project', shape: 's1', toward: [0, -1, 0], right: [1, 0, 0] };
    expect(validateRequest(view)).toBeNull();
    expect(validateRequest({ ...view, right: [0, 1, 0] })).toMatch(/square/);
    expect(validateRequest({ ...view, toward: [0, 0, 0] })).toMatch(/zero/);
  });

  it('checks thread requests', () => {
    const ok = { op: 'thread', shape: 's1', face: 'f', pitch: 1.5 };
    expect(validateRequest(ok)).toBeNull();
    expect(validateRequest({ ...ok, face: '' })).toMatch(/thread.face/);
    expect(validateRequest({ ...ok, pitch: 0 })).toMatch(/pitch/);
  });

  it('checks bulge requests', () => {
    const ok = { op: 'bulge', shape: 's1', face: 'f', height: -2 };
    expect(validateRequest(ok)).toBeNull();
    expect(validateRequest({ ...ok, face: '' })).toMatch(/bulge.face/);
    expect(validateRequest({ ...ok, height: 0 })).toMatch(/bulge.height/);
    expect(validateRequest({ ...ok, name: 'a|b' })).toMatch(/bulge.name/);
  });

  it('checks shell requests', () => {
    expect(validateRequest({ op: 'shell', shape: 's1', thickness: 2, faces: ['f'] })).toBeNull();
    expect(validateRequest({ op: 'shell', shape: 's1', thickness: 2, faces: [] })).toMatch(
      /at least one face/,
    );
    expect(validateRequest({ op: 'shell', shape: 's1', thickness: 0, faces: ['f'] })).toMatch(
      /thickness/,
    );
    expect(validateRequest({ op: 'shell', shape: 's1', thickness: 1, faces: [3] })).toMatch(
      /at least one face name/,
    );
  });

  it('checks hole requests', () => {
    const ok = {
      op: 'hole',
      shape: 's1',
      plane: 'XY',
      start: 10,
      centers: [{ at: [0, 0], tag: 'p1' }],
      hole: { diameter: 5, depth: 8 },
    };
    expect(validateRequest(ok)).toBeNull();
    const cb = { ...ok.hole, counterbore: { diameter: 9, depth: 3 } };
    expect(validateRequest({ ...ok, hole: cb })).toBeNull();
    const cs = { ...ok.hole, countersink: { diameter: 10, angle: 90 } };
    expect(validateRequest({ ...ok, hole: cs })).toBeNull();
    expect(validateRequest({ ...ok, centers: [] })).toMatch(/at least one center/);
    expect(validateRequest({ ...ok, centers: [ok.centers[0], { at: [1, 1], tag: 'p1' }] })).toMatch(
      /unique/,
    );
    expect(validateRequest({ ...ok, centers: [{ at: [0, 0], tag: 'a|b' }] })).toMatch(/tag/);
    expect(validateRequest({ ...ok, hole: { ...ok.hole, diameter: 0 } })).toMatch(/diameter/);
    expect(
      validateRequest({ ...ok, hole: { ...cb, counterbore: { diameter: 4, depth: 3 } } }),
    ).toMatch(/wider/);
    expect(
      validateRequest({ ...ok, hole: { ...cb, counterbore: { diameter: 9, depth: 8 } } }),
    ).toMatch(/shallower/);
    expect(
      validateRequest({ ...ok, hole: { ...cs, countersink: { diameter: 30, angle: 60 } } }),
    ).toMatch(/shallower/);
    expect(validateRequest({ ...ok, hole: { ...cb, countersink: cs.countersink } })).toMatch(
      /not both/,
    );
  });

  it('outlines holes as a closed chain', () => {
    for (const h of [
      { diameter: 4, depth: 6 },
      { diameter: 4, depth: 6, counterbore: { diameter: 8, depth: 2 } },
      { diameter: 4, depth: 6, countersink: { diameter: 8, angle: 90 } },
    ]) {
      const segs = holeOutline(h);
      segs.forEach((s, i) => expect(s.to).toEqual(segs[(i + 1) % segs.length]!.from));
      expect(segs.at(-1)!.tag).toBe('axis');
      expect(segs.map((s) => s.tag)).toContain('bore');
    }
    expect(countersinkDepth(4, 8, 90)).toBeCloseTo(2);
  });

  it('checks cut requests', () => {
    expect(validateRequest({ op: 'cut', shape: 's1', tools: ['s2'] })).toBeNull();
    expect(validateRequest({ op: 'cut', shape: 's1', tools: [] })).toMatch(/at least 1/);
    expect(validateRequest({ op: 'cut', tools: ['s2'] })).toMatch(/cut.shape/);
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

describe('decodeBinary', () => {
  it('turns base64 fields back into typed arrays', () => {
    const f = new Float32Array([1.5, -2, 3]);
    const b64 = btoa(String.fromCharCode(...new Uint8Array(f.buffer)));
    const out = decodeBinary({ a: { $bytes: b64, type: 'f32' }, n: ['x'], k: 1 }) as {
      a: Float32Array;
      n: string[];
      k: number;
    };
    expect(out.a).toBeInstanceOf(Float32Array);
    expect([...out.a]).toEqual([1.5, -2, 3]);
    expect(out.n).toEqual(['x']);
    expect(out.k).toBe(1);
  });
});
