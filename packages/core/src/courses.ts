import type { MeasureResult } from '@sparrowcad/protocol';
import { sketchSize } from './intents.js';
import type { Id, SketchFeature, SparrowDocument } from './model.js';
import type { FeatureStatus } from './rebuild.js';
import { sketchRegions } from './sketch/profile.js';

/**
 * Project courses: a real object built step by step. Each step points at a
 * control by its data-ui-id and checks the part itself, so it ticks off
 * however the learner gets there (toolbar, palette, keys, agent).
 */
export interface CourseState {
  doc: SparrowDocument;
  status: ReadonlyMap<Id, FeatureStatus>;
  measure: MeasureResult | null;
  /** The sketch open for editing, if any. */
  editing: Id | null;
  /** The feature whose settings are open, if any. */
  selected?: Id | null;
  /** The part has been exported this session. */
  exported: boolean;
}

export interface CourseStep {
  id: string;
  title: string;
  /** What to do, in a sentence or two. */
  text: string;
  /** The tool this step teaches, for its drawing in the course panel. */
  tool?: string;
  /** The control to ring, by data-ui-id. */
  target: (s: CourseState) => string;
  done: (s: CourseState) => boolean;
}

export interface Course {
  id: string;
  name: string;
  brief: string;
  /** Minutes, roughly, for a first-timer. */
  minutes: number;
  steps: CourseStep[];
}

const ok = (s: CourseState, id: Id) => s.status.get(id)?.state === 'ok';
const live = (s: CourseState) => s.doc.part.features.filter((f) => !f.suppressed);

/** The first sketch on the Right plane with a closed outline at least this big. */
function sideSketch(s: CourseState, minW = 40, minH = 30): SketchFeature | undefined {
  return live(s).find((f): f is SketchFeature => {
    if (f.type !== 'sketch' || f.plane !== 'YZ') return false;
    if (!sketchRegions(f.sketch, f.plane).regions.length) return false;
    const size = sketchSize(f);
    return !!size && Math.max(size.w, size.h) >= minW && Math.min(size.w, size.h) >= minH;
  });
}

const sideBody = (s: CourseState) => {
  const side = sideSketch(s);
  return side
    ? live(s).find(
        (f) => f.type === 'extrude' && f.sketch === side.id && f.depth >= 40 && ok(s, f.id),
      )
    : undefined;
};

const afterBody = (s: CourseState, type: string) => {
  const body = sideBody(s);
  if (!body) return undefined;
  const list = live(s);
  return list.slice(list.indexOf(body) + 1).find((f) => f.type === type && ok(s, f.id));
};

/** A drawn sketch no feature uses yet. */
const unusedSketch = (s: CourseState) =>
  live(s).some(
    (f) =>
      f.type === 'sketch' &&
      f.sketch.geometry.length > 0 &&
      !live(s).some((g) => 'sketch' in g && g.type !== 'sketch' && g.sketch === f.id),
  );

export const PHONE_STAND: Course = {
  id: 'course:phone-stand',
  name: 'Phone stand',
  brief: 'A stand that holds a phone up on a desk, ready to 3D print.',
  minutes: 20,
  steps: [
    {
      id: 'side-sketch',
      tool: 'sketch',
      title: 'Sketch on the Right plane',
      text: 'The stand starts as its side view. Start a sketch and pick the Right plane.',
      target: (s) => (s.editing ? 'properties.plane' : 'toolbar.sketch'),
      done: (s) => live(s).some((f) => f.type === 'sketch' && f.plane === 'YZ'),
    },
    {
      id: 'side-outline',
      tool: 'sketch',
      title: 'Draw the side shape',
      text: 'Draw a wedge about 80 mm long and 60 mm tall with Line: click corner to corner, then back on the first point to close it.',
      target: (s) => (s.editing ? 'sketch.tool.line' : 'toolbar.sketch'),
      done: (s) => !!sideSketch(s),
    },
    {
      id: 'side-finish',
      title: 'Finish the sketch',
      text: 'Closed outlines turn light blue. Press Done to leave the sketch.',
      target: () => 'sketch.done',
      done: (s) => {
        const side = sideSketch(s);
        return !!side && s.editing !== side.id;
      },
    },
    {
      id: 'extrude',
      tool: 'extrude',
      title: 'Give it width',
      text: 'Extrude the side 70 mm. Pick "Both ways" so it stays centred.',
      target: (s) => {
        const made = live(s).find((f) => f.type === 'extrude');
        if (!made) return 'toolbar.extrude';
        return s.selected === made.id ? 'properties.depth' : `tree.feature:${made.name}`;
      },
      done: (s) => !!sideBody(s),
    },
    {
      id: 'slot',
      tool: 'cut',
      title: 'Cut the phone slot',
      text: 'Sketch a small rectangle on the Right plane where the phone sits, then Cut it both ways, all the way through.',
      target: (s) => {
        const open = live(s).find((f) => f.id === s.editing);
        if (open?.type === 'sketch')
          return open.sketch.geometry.length ? 'sketch.done' : 'sketch.tool.rect';
        return unusedSketch(s) ? 'toolbar.cut' : 'toolbar.sketch';
      },
      done: (s) => !!afterBody(s, 'cut'),
    },
    {
      id: 'round',
      tool: 'fillet',
      title: 'Round the edges',
      text: 'Fillet the edges about 2 mm so it is kind to hands and prints cleanly.',
      target: () => 'toolbar.fillet',
      done: (s) => !!afterBody(s, 'fillet'),
    },
    {
      id: 'print',
      title: 'Get it ready to print',
      text: 'Export a 3MF or STL and open it in your slicer.',
      target: () => 'header.export',
      done: (s) => s.exported && !!afterBody(s, 'fillet'),
    },
  ],
};

export const COURSES: Course[] = [PHONE_STAND];

/** How far along: the index of the first step not yet done, or steps.length. */
export function courseProgress(c: Course, s: CourseState): number {
  const at = c.steps.findIndex((step) => !step.done(s));
  return at < 0 ? c.steps.length : at;
}
