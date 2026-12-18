import { beforeAll, describe, expect, it } from 'vitest';
import type { GeometryClient } from '@sparrowcad/protocol';
import { createNodeGeometryClient } from '@sparrowcad/geometry-wasm';
import {
  CommandBus,
  PHONE_STAND,
  Rebuilder,
  addLine,
  addPoint,
  addRectangle,
  courseProgress,
  createDocument,
  cut,
  extrude,
  fillet,
  sketch,
  type CourseState,
  type SketchFeature,
} from './index.js';

/** A closed outline through these points, on the Right plane. */
function outline(doc: ReturnType<typeof createDocument>, pts: [number, number][]): SketchFeature {
  const f = sketch(doc, 'YZ');
  let s = f.sketch;
  const ids: string[] = [];
  for (const [x, y] of pts) {
    const p = addPoint(s, x, y);
    s = p.sketch;
    ids.push(p.ids[0]!);
  }
  ids.forEach((id, i) => (s = addLine(s, id, ids[(i + 1) % ids.length]!).sketch));
  return { ...f, sketch: s };
}

describe('phone stand course', () => {
  let geometry: GeometryClient;
  beforeAll(async () => {
    ({ client: geometry } = await createNodeGeometryClient());
  });

  it('ticks off each step as the part is built', async () => {
    const bus = new CommandBus(createDocument('Stand'));
    const rebuilder = new Rebuilder(geometry);
    let editing: string | null = null;
    let exported = false;
    const at = async () => {
      const r = await rebuilder.rebuild(bus.doc);
      const s: CourseState = {
        doc: bus.doc,
        status: r.status,
        measure: r.body?.measure ?? null,
        editing,
        exported,
      };
      return PHONE_STAND.steps[courseProgress(PHONE_STAND, s)]?.id ?? 'done';
    };
    expect(await at()).toBe('side-sketch');

    // An empty sketch on the Right plane, open for editing.
    const empty = sketch(bus.doc, 'YZ');
    bus.execute({ type: 'feature.add', feature: empty });
    editing = empty.id;
    expect(await at()).toBe('side-outline');

    // The wedge: 80 long, 60 tall at the back.
    const side = outline(bus.doc, [
      [0, 0],
      [80, 0],
      [80, 8],
      [20, 60],
      [0, 60],
    ]);
    bus.execute({ type: 'sketch.set', id: empty.id, sketch: side.sketch });
    expect(await at()).toBe('side-finish');
    editing = null;
    expect(await at()).toBe('extrude');

    const body = {
      ...extrude(bus.doc, side, 70),
      sketch: empty.id,
      direction: 'symmetric' as const,
    };
    bus.execute({ type: 'feature.add', feature: body });
    expect(await at()).toBe('slot');

    const slotSketch = sketch(bus.doc, 'YZ');
    const r = addRectangle(slotSketch.sketch, 50, 6, 58, 30);
    bus.execute({ type: 'feature.add', feature: { ...slotSketch, sketch: r.sketch } });
    bus.execute({
      type: 'feature.add',
      feature: { ...cut(bus.doc, slotSketch, 100), direction: 'symmetric' },
    });
    expect(await at()).toBe('round');

    bus.execute({ type: 'feature.add', feature: fillet(bus.doc, 1) });
    expect(await at()).toBe('print');
    exported = true;
    expect(await at()).toBe('done');
  });
});
