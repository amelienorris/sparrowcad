import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ORIGIN,
  addArc,
  addCircle,
  addConstraint,
  addLine,
  addPoint,
  addNapkin,
  recognize,
  addRectangle,
  addSlot,
  trimCurve,
  trimSpan,
  mirrorSketch,
  chainOf,
  offsetDistance,
  offsetSketch,
  constraintRefs,
  geometryOf,
  isDimension,
  type Dimension,
  pointOf,
  radiusOf,
  removeFromSketch,
  sketchRegions,
  type NewConstraint,
  type Sketch,
  type SketchConstraint,
  type SketchFeature,
  type SketchId,
  type SketchSolver,
  type SolveResult,
} from '@sparrowcad/core';
import { Icon, type IconName } from './Icon';
import {
  arcAngles,
  arcPath,
  fmt,
  gridStep,
  nearestCurve,
  nearestPoint,
  toScreen,
  toSketch,
  type View,
} from './sketchMath';

export type SketchTool =
  'select' | 'napkin' | 'point' | 'line' | 'rect' | 'circle' | 'arc' | 'slot' | 'trim' | 'offset';

interface Props {
  feature: SketchFeature;
  solver: SketchSolver;
  /** Plain words instead of degrees-of-freedom jargon. */
  learner: boolean;
  /** Commits a solved sketch as one undo step. Returns false if refused. */
  onCommit: (sketch: Sketch, label: string) => boolean;
  /**
   * Ties a dimension ("dim:<id>") to an expression, or with null unties it,
   * committing the sketch given in the same step.
   */
  onBind: (key: string, expr: string | null, sketch?: Sketch) => boolean;
  onDone: () => void;
  onMessage: (message: string) => void;
}

/** A click target: an existing point, or a new position in mm. */
type Pick = { point: SketchId; x: number; y: number } | { point: null; x: number; y: number };

/** The drawing tools; each icon shares the tool's id in Icon.tsx. */
// Tools that lose their names first when the toolbar is short of room.
const MINOR = new Set<SketchTool>(['slot', 'trim', 'offset']);

const TOOLS: { id: SketchTool & IconName; label: string; key: string }[] = [
  { id: 'select', label: 'Select', key: 'S' },
  { id: 'napkin', label: 'Draw by hand', key: 'H' },
  { id: 'point', label: 'Point', key: 'P' },
  { id: 'line', label: 'Line', key: 'L' },
  { id: 'rect', label: 'Rectangle', key: 'R' },
  { id: 'circle', label: 'Circle', key: 'C' },
  { id: 'arc', label: 'Arc', key: 'A' },
  { id: 'slot', label: 'Slot', key: 'O' },
  { id: 'trim', label: 'Trim', key: 'X' },
  { id: 'offset', label: 'Offset', key: 'G' },
];

/** Sketch mode: a 2D drawing board over the sketch plane. */
export function SketchEditor({
  feature,
  solver,
  learner,
  onCommit,
  onBind,
  onDone,
  onMessage,
}: Props) {
  const bindings = feature.bindings ?? {};
  const host = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);

  // Tool names give way to icons, edit tools first, so the row always fits.
  useLayoutEffect(() => {
    const el = toolbar.current;
    if (!el) return;
    const fit = () => {
      for (const fit of ['full', 'some', 'icons']) {
        el.dataset.fit = fit;
        if (el.scrollWidth <= el.clientWidth) break;
      }
      more();
    };
    // Fade the cut edge while part of the row is scrolled out of view.
    const more = () => {
      el.dataset.more = String(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    el.addEventListener('scroll', more, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', more);
    };
  }, []);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [view, setView] = useState<Omit<View, 'w' | 'h'>>(() => initialView(feature.sketch));
  const v: View = { ...view, ...size };
  const [tool, setTool] = useState<SketchTool>(feature.sketch.geometry.length ? 'select' : 'line');
  const [selection, setSelection] = useState<Set<SketchId>>(new Set());
  const [pending, setPending] = useState<Pick[]>([]);
  // Trim: the curve and spot under the pointer, so the piece to go can be shown.
  const [trimAt, setTrimAt] = useState<{ id: SketchId; x: number; y: number } | null>(null);
  // The hand-drawn stroke under way, in sketch mm.
  const [stroke, setStroke] = useState<[number, number][] | null>(null);
  // Offset: the curve whose chain is being copied, once clicked.
  const [offsetFrom, setOffsetFrom] = useState<SketchId | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number; snap: SketchId | null } | null>(
    null,
  );
  const [drag, setDrag] = useState<{
    point: SketchId;
    draft: Sketch;
    moved: boolean;
    /** Shift, Ctrl or Cmd was held: a click adds the point to the selection. */
    add: boolean;
  } | null>(null);
  const [editing, setEditing] = useState<SketchId | null>(null);
  // A size typed while drawing: the first key opens the field.
  const [typed, setTyped] = useState<string | null>(null);
  const pan = useRef<{ sx: number; sy: number; cx: number; cy: number } | null>(null);

  const committed = feature.sketch;
  const result: SolveResult = useMemo(() => solver.solve(committed), [solver, committed]);
  const shown = drag?.draft ?? result.sketch;
  const open = useMemo(
    () => new Set(sketchRegions(committed, feature.plane).openPoints),
    [committed, feature.plane],
  );
  const problems = new Set(result.problems);
  const troubled = new Set(
    committed.constraints.filter((c) => problems.has(c.id)).flatMap((c) => constraintRefs(c)),
  );

  useEffect(() => {
    const el = host.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Drop selections that no longer exist after undo or delete.
  useEffect(() => {
    const live = new Set([
      ORIGIN,
      ...committed.geometry.map((g) => g.id),
      ...committed.constraints.map((c) => c.id),
    ]);
    setSelection((sel) =>
      [...sel].every((id) => live.has(id)) ? sel : new Set([...sel].filter((id) => live.has(id))),
    );
  }, [committed]);

  /** Solves and commits. Refuses changes that would over-define the sketch. */
  const commit = (next: Sketch, label: string, opts: { allowOver?: boolean } = {}): boolean => {
    const r = solver.solve(next);
    if (r.state === 'over' && !opts.allowOver && result.state !== 'over') {
      onMessage(
        r.problems.some((p) => !committed.constraints.some((c) => c.id === p))
          ? 'That is already defined. Remove a constraint first.'
          : "Those sizes don't fit together.",
      );
      return false;
    }
    return onCommit(r.sketch, label);
  };

  const local = (e: { clientX: number; clientY: number }) => {
    const r = host.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };

  /** Where a click lands: snapped to a point within reach, else to the grid. */
  const pick = (sx: number, sy: number, alt: boolean): Pick => {
    const near = nearestPoint(v, shown, sx, sy);
    if (near) {
      const p = pointOf(shown, near)!;
      return { point: near, x: p.x, y: p.y };
    }
    const [x, y] = toSketch(v, sx, sy);
    if (alt) return { point: null, x, y };
    const g = gridStep(v.scale) / 2 >= 0.5 ? 1 : gridStep(v.scale);
    return { point: null, x: Math.round(x / g) * g, y: Math.round(y / g) * g };
  };

  /** Turns a pick into a point id, creating the point if needed. */
  const ensure = (s: Sketch, p: Pick): [Sketch, SketchId] => {
    if (p.point) return [s, p.point];
    const r = addPoint(s, p.x, p.y);
    return [r.sketch, r.ids[0]!];
  };

  const place = (p: Pick) => {
    const s = committed;
    switch (tool) {
      case 'point':
        if (!p.point) commit(addPoint(s, p.x, p.y).sketch, 'Draw point');
        return;
      case 'line': {
        const start = pending[0];
        if (!start) {
          setPending([p]);
          return;
        }
        if (start.point && start.point === p.point) return;
        if (Math.hypot(p.x - start.x, p.y - start.y) < 1e-6) return;
        let [next, a] = ensure(s, start);
        let b: SketchId;
        [next, b] = ensure(next, p);
        const line = addLine(next, a, b);
        next = line.sketch;
        // Nearly level or plumb lines snap to horizontal or vertical.
        const ang = Math.abs(Math.atan2(p.y - start.y, p.x - start.x));
        const tol = (4 * Math.PI) / 180;
        if (ang < tol || Math.abs(ang - Math.PI) < tol)
          next = addConstraint(next, { kind: 'horizontal', line: line.ids[0]! }).sketch;
        else if (Math.abs(ang - Math.PI / 2) < tol)
          next = addConstraint(next, { kind: 'vertical', line: line.ids[0]! }).sketch;
        if (!commit(next, 'Draw line')) return;
        // Clicking an existing point that already had a curve ends the chain.
        const closes =
          p.point !== null &&
          s.geometry.some((g) => g.kind === 'line' && (g.a === p.point || g.b === p.point));
        const end = pointOf(next, b)!;
        setPending(closes ? [] : [{ point: b, x: end.x, y: end.y }]);
        return;
      }
      case 'rect': {
        const first = pending[0];
        if (!first) return setPending([p]);
        if (Math.abs(p.x - first.x) < 1e-6 || Math.abs(p.y - first.y) < 1e-6) return;
        const r = addRectangle(s, first.x, first.y, p.x, p.y);
        let next = r.sketch;
        if (first.point)
          next = addConstraint(next, { kind: 'coincident', a: r.ids[0]!, b: first.point }).sketch;
        if (p.point)
          next = addConstraint(next, { kind: 'coincident', a: r.ids[2]!, b: p.point }).sketch;
        commit(next, 'Draw rectangle');
        setPending([]);
        return;
      }
      case 'circle': {
        const center = pending[0];
        if (!center) return setPending([p]);
        const radius = Math.hypot(p.x - center.x, p.y - center.y);
        if (radius < 1e-6) return;
        const [next, c] = ensure(s, center);
        commit(addCircle(next, c, radius).sketch, 'Draw circle');
        setPending([]);
        return;
      }
      case 'arc': {
        if (pending.length < 2) {
          if (pending.length === 1 && Math.hypot(p.x - pending[0]!.x, p.y - pending[0]!.y) < 1e-6)
            return;
          return setPending([...pending, p]);
        }
        const [center, start] = pending as [Pick, Pick];
        const r = Math.hypot(start.x - center.x, start.y - center.y);
        const t = Math.atan2(p.y - center.y, p.x - center.x);
        const endPick: Pick = p.point
          ? p
          : { point: null, x: center.x + r * Math.cos(t), y: center.y + r * Math.sin(t) };
        let [next, c] = ensure(s, center);
        let a: SketchId;
        let b: SketchId;
        [next, a] = ensure(next, start);
        [next, b] = ensure(next, endPick);
        commit(addArc(next, c, a, b).sketch, 'Draw arc');
        setPending([]);
        return;
      }
      case 'slot': {
        if (pending.length < 2) {
          if (pending.length === 1 && Math.hypot(p.x - pending[0]!.x, p.y - pending[0]!.y) < 1e-6)
            return;
          return setPending([...pending, p]);
        }
        const [c0, c1] = pending as [Pick, Pick];
        const r = slotRadius(c0, c1, p);
        if (r < 1e-6) return;
        const slot = addSlot(s, c0.x, c0.y, c1.x, c1.y, r);
        let next = slot.sketch;
        if (c0.point)
          next = addConstraint(next, { kind: 'coincident', a: slot.ids[0]!, b: c0.point }).sketch;
        if (c1.point)
          next = addConstraint(next, { kind: 'coincident', a: slot.ids[1]!, b: c1.point }).sketch;
        commit(next, 'Draw slot');
        setPending([]);
        return;
      }
      case 'select':
        return;
    }
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const [sx, sy] = local(e);
    if (e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey && tool !== 'select')) {
      pan.current = { sx, sy, cx: view.cx, cy: view.cy };
      (e.target as Element).setPointerCapture?.(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    if (tool === 'napkin') {
      setStroke([toSketch(v, sx, sy)]);
      (e.target as Element).setPointerCapture?.(e.pointerId);
      return;
    }
    if (tool === 'trim') {
      const id = nearestCurve(v, committed, sx, sy);
      if (!id) return;
      const [x, y] = toSketch(v, sx, sy);
      const next = trimCurve(committed, id, x, y);
      if (next) commit(next, 'Trim');
      setTrimAt(null);
      return;
    }
    if (tool === 'offset') {
      if (offsetFrom) return placeOffset(offsetAt(...toSketch(v, sx, sy), e.altKey));
      const id = nearestCurve(v, committed, sx, sy);
      if (id && chainOf(committed, id)) setOffsetFrom(id);
      return;
    }
    if (tool !== 'select') {
      place(pick(sx, sy, e.altKey));
      return;
    }
    const pt = nearestPoint(v, shown, sx, sy);
    if (pt && pt !== ORIGIN) {
      setDrag({
        point: pt,
        draft: committed,
        moved: false,
        add: e.shiftKey || e.metaKey || e.ctrlKey,
      });
      (e.target as Element).setPointerCapture?.(e.pointerId);
      return;
    }
    const hit = pt ?? nearestCurve(v, shown, sx, sy);
    toggle(hit, e.shiftKey || e.metaKey || e.ctrlKey);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const [sx, sy] = local(e);
    if (pan.current) {
      const p = pan.current;
      setView((vw) => ({
        ...vw,
        cx: p.cx - (sx - p.sx) / vw.scale,
        cy: p.cy + (sy - p.sy) / vw.scale,
      }));
      return;
    }
    if (stroke) {
      setStroke([...stroke, toSketch(v, sx, sy)]);
      return;
    }
    if (drag) {
      const [x, y] = toSketch(v, sx, sy);
      setDrag({ ...drag, draft: solver.drag(committed, drag.point, x, y), moved: true });
      return;
    }
    if (tool === 'trim') {
      const id = nearestCurve(v, committed, sx, sy);
      const [x, y] = toSketch(v, sx, sy);
      setTrimAt(id ? { id, x, y } : null);
    }
    if (tool === 'offset') {
      const [x, y] = toSketch(v, sx, sy);
      setCursor({ x, y, snap: offsetFrom ? null : nearestCurve(v, committed, sx, sy) });
      return;
    }
    const p = pick(sx, sy, e.altKey);
    setCursor({ x: p.x, y: p.y, snap: p.point });
  };

  const onPointerUp = () => {
    pan.current = null;
    if (stroke) {
      setStroke(null);
      const shape = recognize(stroke);
      // Ends within a few pixels of a point join it, at any zoom.
      if (shape) {
        const { sketch, label } = addNapkin(committed, shape, 10 / v.scale);
        commit(sketch, label);
      }
      return;
    }
    if (!drag) return;
    if (drag.moved) commit(drag.draft, 'Drag point', { allowOver: true });
    else toggle(drag.point, drag.add);
    setDrag(null);
  };

  const onWheel = (e: React.WheelEvent) => {
    const [sx, sy] = local(e);
    const [x, y] = toSketch(v, sx, sy);
    const k = Math.exp(-e.deltaY * 0.0015);
    setView((vw) => {
      const scale = Math.min(200, Math.max(0.05, vw.scale * k));
      // Keep the point under the cursor still.
      return { scale, cx: x - (sx - size.w / 2) / scale, cy: y + (sy - size.h / 2) / scale };
    });
  };

  const toggle = (id: SketchId | null, add: boolean) => {
    if (!id) return setSelection(new Set());
    setSelection((sel) => {
      const next = new Set(add ? sel : []);
      if (sel.has(id) && add) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // What the selection is, for the constraint buttons.
  const lines = [...selection].filter((id) => geometryOf(committed, id)?.kind === 'line');
  const points = [...selection].filter((id) => geometryOf(committed, id)?.kind === 'point');
  const rounds = [...selection].filter((id) =>
    ['circle', 'arc'].includes(geometryOf(committed, id)?.kind ?? ''),
  );
  const curves = [...selection].filter((id) =>
    ['line', 'circle', 'arc'].includes(geometryOf(committed, id)?.kind ?? ''),
  );
  const only = (n: number, list: SketchId[]) => list.length === n && selection.size === n;
  const dims = committed.constraints.filter(
    (c): c is Dimension => selection.has(c.id) && isDimension(c),
  );

  const constrain = (list: NewConstraint[], label: string, thenEdit = false) => {
    let next = committed;
    let last: SketchId | undefined;
    for (const c of list) {
      const r = addConstraint(next, c);
      next = r.sketch;
      last = r.ids[0];
    }
    if (commit(next, label) && thenEdit && last) setEditing(last);
  };

  const measure = (): NewConstraint | null => {
    if (only(1, lines)) {
      const l = geometryOf(committed, lines[0]!);
      if (l?.kind !== 'line') return null;
      const a = pointOf(committed, l.a)!;
      const b = pointOf(committed, l.b)!;
      return { kind: 'length', line: l.id, value: round(Math.hypot(b.x - a.x, b.y - a.y)) };
    }
    if (only(1, rounds)) {
      const g = geometryOf(committed, rounds[0]!);
      if (g?.kind !== 'circle' && g?.kind !== 'arc') return null;
      return { kind: 'radius', curve: g.id, value: round(radiusOf(committed, g)) };
    }
    if (only(2, points)) {
      const a = pointOf(committed, points[0]!)!;
      const b = pointOf(committed, points[1]!)!;
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d < 1e-6) return null;
      return { kind: 'distance', a: a.id, b: b.id, value: round(d) };
    }
    return null;
  };

  const actions: { id: string; label: string; key?: string; enabled: boolean; run: () => void }[] =
    [
      {
        id: 'horizontal',
        label: 'Horizontal',
        key: 'H',
        enabled: lines.length > 0 && lines.length === selection.size,
        run: () =>
          constrain(
            lines.map((line) => ({ kind: 'horizontal', line })),
            'Make horizontal',
          ),
      },
      {
        id: 'vertical',
        label: 'Vertical',
        key: 'V',
        enabled: lines.length > 0 && lines.length === selection.size,
        run: () =>
          constrain(
            lines.map((line) => ({ kind: 'vertical', line })),
            'Make vertical',
          ),
      },
      {
        id: 'parallel',
        label: 'Parallel',
        enabled: only(2, lines),
        run: () => constrain([{ kind: 'parallel', a: lines[0]!, b: lines[1]! }], 'Make parallel'),
      },
      {
        id: 'perpendicular',
        label: 'Perpendicular',
        enabled: only(2, lines),
        run: () =>
          constrain([{ kind: 'perpendicular', a: lines[0]!, b: lines[1]! }], 'Make perpendicular'),
      },
      {
        id: 'tangent',
        label: 'Tangent',
        key: 'T',
        enabled: lines.length === 1 && rounds.length === 1 && selection.size === 2,
        run: () => constrain([{ kind: 'tangent', a: lines[0]!, b: rounds[0]! }], 'Make tangent'),
      },
      {
        id: 'equal',
        label: 'Equal',
        enabled: only(2, lines) || only(2, rounds),
        run: () => {
          const [a, b] = only(2, lines) ? lines : rounds;
          constrain([{ kind: 'equal', a: a!, b: b! }], 'Make equal');
        },
      },
      {
        id: 'coincident',
        label: 'Coincident',
        enabled: only(2, points),
        run: () => constrain([{ kind: 'coincident', a: points[0]!, b: points[1]! }], 'Join points'),
      },
      {
        id: 'fix',
        label: 'Fix',
        enabled:
          points.length > 0 &&
          points.every((p) => p !== ORIGIN) &&
          points.length === selection.size,
        run: () =>
          constrain(
            points.map((point) => ({ kind: 'fix', point })),
            'Fix point',
          ),
      },
      {
        id: 'driven',
        label: dims.length && dims.every((c) => c.driven) ? 'Make driving' : 'Make driven',
        key: 'D',
        enabled: dims.length > 0 && dims.length === selection.size,
        run: () => toggleDriven(),
      },
      {
        id: 'dimension',
        label: 'Dimension',
        key: 'D',
        enabled: measure() !== null,
        run: () => {
          const m = measure();
          if (!m) return;
          // A size the sketch already sets goes in as driven, so it still shows.
          const trial = addConstraint(committed, m);
          if (solver.solve(trial.sketch).state === 'over' && result.state !== 'over') {
            if (
              commit(
                addConstraint(committed, { ...m, driven: true } as NewConstraint).sketch,
                'Add driven dimension',
              )
            )
              onMessage('Already set by other sizes, so it was added as driven.');
            return;
          }
          constrain([m], 'Add dimension', true);
        },
      },
    ];

  const toggleDriven = () => {
    const ids = new Set(dims.map((c) => c.id));
    const on = !dims.every((c) => c.driven);
    const next: Sketch = {
      ...committed,
      constraints: committed.constraints.map((c) =>
        ids.has(c.id) && isDimension(c) ? { ...c, driven: on || undefined } : c,
      ),
    };
    const label = on ? 'Make driven' : 'Make driving';
    const bound = on ? dims.filter((c) => bindings[`dim:${c.id}`]) : [];
    if (!bound.length) return void commit(next, label);
    // A driven size can't follow a variable: unlink it in the same step.
    const r = solver.solve(next);
    onBind(`dim:${bound[0]!.id}`, null, r.sketch);
  };

  const toggleConstruction = () => {
    const ids = new Set(curves);
    const on = !curves.every((id) => {
      const g = geometryOf(committed, id);
      return g && g.kind !== 'point' && g.construction;
    });
    const next: Sketch = {
      ...committed,
      geometry: committed.geometry.map((g) =>
        ids.has(g.id) && g.kind !== 'point' ? { ...g, construction: on || undefined } : g,
      ),
    };
    commit(next, on ? 'Make construction' : 'Make regular');
  };

  // Mirror: copy the selection across a line. The line is the one selected
  // construction line, or else the last line picked.
  const mirrorAxis = (() => {
    const guides = lines.filter((id) => {
      const g = geometryOf(committed, id);
      return g?.kind === 'line' && g.construction;
    });
    const axis = guides.length === 1 ? guides[0] : lines[lines.length - 1];
    return axis && selection.size > 1 ? axis : null;
  })();
  const mirror = () => {
    if (!mirrorAxis) return;
    const m = mirrorSketch(committed, selection, mirrorAxis);
    if (m && commit(m.sketch, 'Mirror')) setSelection(new Set(m.ids));
  };

  const remove = () => {
    if (!selection.size) return;
    commit(
      removeFromSketch(
        committed,
        [...selection].filter((id) => id !== ORIGIN),
      ),
      'Delete',
      { allowOver: true },
    );
    setSelection(new Set());
  };

  /** Signed offset distance for the cursor, rounded like grid snapping unless Alt is held. */
  const offsetAt = (x: number, y: number, alt = false): number => {
    const chain = offsetFrom && chainOf(committed, offsetFrom);
    if (!chain) return 0;
    const d = offsetDistance(committed, chain, x, y);
    if (alt) return d;
    const g = gridStep(v.scale) / 2 >= 0.5 ? 1 : gridStep(v.scale);
    return Math.round(d / g) * g;
  };

  const placeOffset = (d: number) => {
    if (!offsetFrom) return;
    const o = offsetSketch(committed, offsetFrom, d);
    if (!o) {
      onMessage(d ? 'Too far: the copy would turn inside out. Try a smaller distance.' : '');
      return;
    }
    if (commit(solver.prune(o.sketch, o.ties), 'Offset')) {
      setOffsetFrom(null);
      setSelection(new Set(o.ids));
    }
  };

  /** Finishes the shape being drawn at typed sizes, and locks those sizes. */
  const placeTyped = (nums: number[]) => {
    if (tool === 'offset') {
      const side = cursor ? Math.sign(offsetAt(cursor.x, cursor.y, true)) || 1 : 1;
      return placeOffset(side * nums[0]!);
    }
    const first = pending[0];
    if (!first) return;
    const s = committed;
    const dx = cursor ? cursor.x - first.x : 0;
    const dy = cursor ? cursor.y - first.y : 0;
    if (tool === 'rect') {
      const w = nums[0]!;
      const h = nums[1] ?? w;
      const r = addRectangle(
        s,
        first.x,
        first.y,
        first.x + (dx < 0 ? -w : w),
        first.y + (dy < 0 ? -h : h),
      );
      let next = r.sketch;
      if (first.point)
        next = addConstraint(next, { kind: 'coincident', a: r.ids[0]!, b: first.point }).sketch;
      next = addConstraint(next, { kind: 'length', line: r.ids[4]!, value: w }).sketch;
      next = addConstraint(next, { kind: 'length', line: r.ids[5]!, value: h }).sketch;
      if (commit(next, 'Draw rectangle')) setPending([]);
    } else if (tool === 'circle') {
      const [base, c] = ensure(s, first);
      const k = addCircle(base, c, nums[0]!);
      const next = addConstraint(k.sketch, { kind: 'radius', curve: k.ids[0]!, value: nums[0]! });
      if (commit(next.sketch, 'Draw circle')) setPending([]);
    } else if (tool === 'line') {
      const len = nums[0]!;
      // Points the way the cursor does; nearly level or plumb snaps exactly.
      let ang = dx || dy ? Math.atan2(dy, dx) : 0;
      const tol = (4 * Math.PI) / 180;
      const axis = [0, Math.PI / 2, Math.PI, -Math.PI / 2, -Math.PI].find(
        (a) => Math.abs(ang - a) < tol,
      );
      if (axis !== undefined) ang = axis;
      const end: Pick = {
        point: null,
        x: first.x + len * Math.cos(ang),
        y: first.y + len * Math.sin(ang),
      };
      let [next, a] = ensure(s, first);
      let b: SketchId;
      [next, b] = ensure(next, end);
      const line = addLine(next, a, b);
      next = line.sketch;
      if (axis !== undefined)
        next = addConstraint(next, {
          kind: Math.abs(Math.cos(ang)) > 0.5 ? 'horizontal' : 'vertical',
          line: line.ids[0]!,
        }).sketch;
      next = addConstraint(next, { kind: 'length', line: line.ids[0]!, value: len }).sketch;
      if (commit(next, 'Draw line')) setPending([{ point: b, x: end.x, y: end.y }]);
    } else if (tool === 'slot' && pending.length === 2) {
      const [c0, c1] = pending as [Pick, Pick];
      const r = nums[0]! / 2;
      if (r < 1e-6) return;
      const slot = addSlot(s, c0.x, c0.y, c1.x, c1.y, r);
      let next = slot.sketch;
      if (c0.point)
        next = addConstraint(next, { kind: 'coincident', a: slot.ids[0]!, b: c0.point }).sketch;
      if (c1.point)
        next = addConstraint(next, { kind: 'coincident', a: slot.ids[1]!, b: c1.point }).sketch;
      next = addConstraint(next, { kind: 'radius', curve: slot.ids[8]!, value: r }).sketch;
      if (commit(next, 'Draw slot')) setPending([]);
    }
  };
  const canType =
    (pending.length === 1 && (tool === 'line' || tool === 'rect' || tool === 'circle')) ||
    (pending.length === 2 && tool === 'slot') ||
    (tool === 'offset' && !!offsetFrom);
  // What the next click does, for tools that take more than one.
  const hint = (() => {
    const n = pending.length;
    switch (tool) {
      case 'line':
        return n ? 'Click the next end' : 'Click where the line starts';
      case 'rect':
        return n ? 'Click the opposite corner' : 'Click a corner';
      case 'circle':
        return n ? 'Click to set the size' : 'Click the center';
      case 'arc':
        return ['Click the center', 'Click where the arc starts', 'Click where it ends'][n];
      case 'slot':
        return [
          'Click the center of one end',
          'Click the center of the other end',
          'Click to set the width',
        ][n];
      case 'trim':
        return 'Click a piece to remove it';
      case 'offset':
        return offsetFrom ? 'Click to place the copy' : 'Click a shape to offset';
      default:
        return undefined;
    }
  })();
  const canTypeRef = useRef(canType);
  canTypeRef.current = canType;

  // Keyboard shortcuts while sketching.
  const menu: MenuAction[] = [
    ...actions,
    {
      id: 'construction',
      label: 'Construction',
      key: 'Q',
      enabled: !!curves.length && curves.length === selection.size,
      run: toggleConstruction,
    },
    {
      id: 'mirror',
      label: 'Mirror across line',
      key: 'M',
      enabled: mirrorAxis !== null,
      run: mirror,
    },
  ];
  const keys = useRef({ actions: menu, remove, onDone });
  keys.current = { actions: menu, remove, onDone };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toUpperCase();
      if (e.key === 'Escape') {
        if (pendingRef.current.length) setPending([]);
        else if (offsetRef.current) setOffsetFrom(null);
        else if (toolRef.current !== 'select') setTool('select');
        else setSelection(new Set());
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') return keys.current.remove();
      if (canTypeRef.current && /^[0-9.]$/.test(e.key)) {
        e.preventDefault();
        setTyped(e.key);
        return;
      }
      // Enter finishes the sketch, unless a shape is half drawn.
      if (
        e.key === 'Enter' &&
        !pendingRef.current.length &&
        !(e.target instanceof HTMLButtonElement)
      ) {
        e.preventDefault();
        return keys.current.onDone();
      }
      const t = TOOLS.find((t) => t.key === k);
      // A handled shortcut must not also type its letter: an action such as
      // Dimension opens an input that takes focus before keypress fires.
      if (t) {
        e.preventDefault();
        setTool(t.id);
        setPending([]);
        setOffsetFrom(null);
        return;
      }
      const a = keys.current.actions.find((a) => a.key === k && a.enabled);
      if (a?.enabled) {
        e.preventDefault();
        a.run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const offsetRef = useRef(offsetFrom);
  offsetRef.current = offsetFrom;

  const colorOf = (id: SketchId) =>
    selection.has(id)
      ? 'var(--brand-strong)'
      : troubled.has(id)
        ? 'var(--red)'
        : result.fixed.has(id)
          ? 'var(--ink)'
          : 'var(--sel)';

  const stateText = !committed.geometry.length
    ? 'Draw a shape'
    : result.state === 'over'
      ? learner
        ? 'Too many rules. Remove the red one.'
        : 'Over-defined. Remove the red constraint.'
      : result.state === 'full'
        ? learner
          ? 'Locked in place'
          : 'Fully defined'
        : learner
          ? 'Not locked yet: add sizes'
          : `${result.dof} ${result.dof === 1 ? 'way' : 'ways'} left to move`;

  return (
    <div
      className="sketch-enter"
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--surface)',
      }}
    >
      <div className="sketch-bar">
        <div
          role="toolbar"
          aria-label="Sketch tools"
          data-ui-id="sketch.toolbar"
          ref={toolbar}
          className="sketch-toolbar"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            padding: '6px 10px',
            flexWrap: 'nowrap',
            overflowX: 'auto',
            flex: 1,
            minWidth: 0,
          }}
        >
          {TOOLS.map((t) => (
            <button
              key={t.id}
              className={MINOR.has(t.id) ? 'btn ghost tool minor' : 'btn ghost tool'}
              data-ui-id={`sketch.tool.${t.id}`}
              aria-pressed={tool === t.id}
              aria-label={t.label}
              title={`${t.label} (${t.key})`}
              onClick={() => {
                setTool(t.id);
                setPending([]);
                setOffsetFrom(null);
              }}
              style={
                tool === t.id
                  ? { background: 'var(--minttint)', color: 'var(--accenttext)' }
                  : undefined
              }
            >
              <Icon name={t.id} />
              <span className="tool-label">{t.label}</span>
            </button>
          ))}
          <span style={{ width: 1, height: 24, background: 'var(--line)', margin: '0 6px' }} />
          {actions
            // With dimensions selected the button flips them between driving and driven.
            .filter((a) =>
              actions.some((b) => b.id === 'driven' && b.enabled)
                ? a.id === 'driven'
                : a.id === 'dimension',
            )
            .map((a) => (
              <button
                key={a.id}
                className="btn ghost wide-only"
                data-ui-id={`sketch.constrain.${a.id}`}
                disabled={!a.enabled}
                onClick={a.run}
                title={`${a.label} (${a.key})`}
              >
                {a.label}
              </button>
            ))}
          <ConstrainMenu actions={menu} />
          <button
            className="btn ghost icon"
            data-ui-id="sketch.delete"
            aria-label="Delete"
            title="Delete (Del)"
            disabled={!selection.size}
            onClick={remove}
          >
            <Icon name="trash" />
          </button>
        </div>
        <button
          className="btn cta"
          data-ui-id="sketch.done"
          title="Done (Enter)"
          style={{ flex: 'none', margin: '6px 10px 6px 0' }}
          onClick={onDone}
        >
          Done
        </button>
      </div>

      <div
        ref={host}
        data-ui-id="sketch.canvas"
        style={{
          flex: 1,
          position: 'relative',
          overflow: 'hidden',
          cursor: tool === 'select' ? 'default' : 'crosshair',
          touchAction: 'none',
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          setCursor(null);
          setTrimAt(null);
        }}
        onWheel={onWheel}
        onContextMenu={(e) => {
          e.preventDefault();
          setPending([]);
        }}
        onDoubleClick={(e) => {
          const [sx, sy] = local(e);
          if (
            tool === 'select' &&
            !nearestPoint(v, shown, sx, sy) &&
            !nearestCurve(v, shown, sx, sy)
          )
            setView(initialView(committed, size));
        }}
      >
        <svg
          width={size.w}
          height={size.h}
          style={{ display: 'block', userSelect: 'none' }}
          aria-label={`${feature.name} drawing`}
          role="img"
        >
          <Grid v={v} />
          <Axes v={v} />
          {shown.geometry.map((g) => {
            if (g.kind === 'point') return null;
            const stroke = colorOf(g.id);
            const dash = g.construction ? '6 4' : undefined;
            const width = selection.has(g.id) ? 3 : 2;
            if (g.kind === 'line') {
              const [ax, ay] = scr(v, shown, g.a);
              const [bx, by] = scr(v, shown, g.b);
              return (
                <line
                  key={g.id}
                  data-id={g.id}
                  x1={ax}
                  y1={ay}
                  x2={bx}
                  y2={by}
                  stroke={stroke}
                  strokeWidth={width}
                  strokeDasharray={dash}
                  strokeLinecap="round"
                />
              );
            }
            if (g.kind === 'circle') {
              const [cx, cy] = scr(v, shown, g.center);
              return (
                <circle
                  key={g.id}
                  data-id={g.id}
                  cx={cx}
                  cy={cy}
                  r={g.radius * v.scale}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={width}
                  strokeDasharray={dash}
                />
              );
            }
            return (
              <path
                key={g.id}
                data-id={g.id}
                d={arcPath(v, shown, g)}
                fill="none"
                stroke={stroke}
                strokeWidth={width}
                strokeDasharray={dash}
                strokeLinecap="round"
              />
            );
          })}
          <Glyphs
            v={v}
            s={shown}
            constraints={committed.constraints}
            selection={selection}
            problems={problems}
            bindings={bindings}
            onPick={(id, add) => toggle(id, add)}
            onEdit={(id) => {
              const c = committed.constraints.find((c) => c.id === id);
              if (c && isDimension(c) && c.driven)
                return onMessage(
                  'Driven sizes only report. Select it and press D to make it set the size.',
                );
              setEditing(id);
            }}
          />
          {shown.geometry.map((g) => {
            if (g.kind !== 'point') return null;
            const [x, y] = toScreen(v, g.x, g.y);
            const isOpen = open.has(g.id);
            return (
              <circle
                key={g.id}
                data-id={g.id}
                cx={x}
                cy={y}
                r={selection.has(g.id) ? 5 : 3.5}
                fill={isOpen ? 'var(--red)' : colorOf(g.id)}
                stroke="var(--surface)"
                strokeWidth={1.5}
              />
            );
          })}
          <Origin v={v} selected={selection.has(ORIGIN)} />
          {stroke && (
            <polyline
              data-ui-id="sketch.stroke"
              points={stroke.map(([x, y]) => toScreen(v, x, y).join(',')).join(' ')}
              fill="none"
              stroke="var(--brand-strong)"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={0.7}
            />
          )}
          <Preview v={v} s={shown} tool={tool} pending={pending} cursor={cursor} />
          {tool === 'trim' && trimAt && <TrimPreview v={v} s={committed} at={trimAt} />}
          {tool === 'offset' && cursor && (offsetFrom ?? cursor.snap) && (
            <OffsetPreview
              v={v}
              s={committed}
              from={(offsetFrom ?? cursor.snap)!}
              d={offsetFrom ? offsetAt(cursor.x, cursor.y) : 0}
              at={cursor}
            />
          )}
          {cursor?.snap &&
            tool !== 'select' &&
            tool !== 'offset' &&
            tool !== 'trim' &&
            (() => {
              const [x, y] = scr(v, shown, cursor.snap);
              return (
                <circle
                  cx={x}
                  cy={y}
                  r={8}
                  fill="none"
                  stroke="var(--brand-strong)"
                  strokeWidth={2}
                />
              );
            })()}
        </svg>
        {typed !== null && canType && cursor && (
          <TypedSize
            at={toScreen(v, cursor.x, cursor.y)}
            initial={typed}
            hint={
              tool === 'rect'
                ? 'W, H'
                : tool === 'circle'
                  ? 'Radius'
                  : tool === 'offset'
                    ? 'Distance'
                    : tool === 'slot'
                      ? 'Width'
                      : 'Length'
            }
            onDone={(nums) => {
              setTyped(null);
              if (nums) placeTyped(nums);
            }}
          />
        )}
        {editing && (
          <DimensionInput
            key={editing}
            v={v}
            s={shown}
            c={committed.constraints.find((c) => c.id === editing)}
            expr={bindings[`dim:${editing}`]}
            onDone={(value) => {
              setEditing(null);
              if (value === null) return;
              const key = `dim:${editing}`;
              if (typeof value === 'string') {
                onBind(key, value);
                return;
              }
              const next: Sketch = {
                ...committed,
                constraints: committed.constraints.map((c) =>
                  c.id === editing && isDimension(c) ? { ...c, value } : c,
                ),
              };
              if (!bindings[key]) {
                commit(next, 'Change dimension');
                return;
              }
              // A plain number over an expression: unlink it, in the same step.
              const r = solver.solve(next);
              if (r.state === 'over') onMessage("Those sizes don't fit together.");
              else onBind(key, null, r.sketch);
            }}
          />
        )}
        <div
          data-ui-id="sketch.state"
          style={{
            position: 'absolute',
            left: 12,
            bottom: 12,
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-2)',
            padding: '6px 10px',
            borderRadius: 'var(--radius)',
            background: 'var(--surface)',
            border: '1px solid var(--line)',
            fontSize: 'var(--text-sm)',
          }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              background:
                result.state === 'over'
                  ? 'var(--red)'
                  : result.state === 'full'
                    ? 'var(--ink)'
                    : 'var(--sel)',
            }}
          />
          {stateText}
          {open.size > 0 && <span style={{ color: 'var(--red)' }}>· Outline not closed</span>}
        </div>
        {cursor && tool !== 'select' && (
          <div
            style={{
              position: 'absolute',
              right: 12,
              bottom: 12,
              fontSize: 'var(--text-sm)',
              color: 'var(--muted)',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {hint && <span style={{ color: 'var(--ink)' }}>{hint} · </span>}
            {fmt(cursor.x)}, {fmt(cursor.y)} mm{canType && ' · Type a size'}
          </div>
        )}
      </div>
    </div>
  );
}

const round = (n: number) => Math.round(n * 100) / 100;

function scr(v: View, s: Sketch, id: SketchId): [number, number] {
  const p = pointOf(s, id)!;
  return toScreen(v, p.x, p.y);
}

function initialView(s: Sketch, size = { w: 800, h: 600 }): Omit<View, 'w' | 'h'> {
  const pts = s.geometry.filter((g) => g.kind === 'point');
  const circles = s.geometry.filter((g) => g.kind === 'circle');
  if (!pts.length) return { cx: 0, cy: 0, scale: 6 };
  let x0 = 0,
    x1 = 0,
    y0 = 0,
    y1 = 0;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  for (const c of circles) {
    const p = pointOf(s, c.center)!;
    x0 = Math.min(x0, p.x - c.radius);
    x1 = Math.max(x1, p.x + c.radius);
    y0 = Math.min(y0, p.y - c.radius);
    y1 = Math.max(y1, p.y + c.radius);
  }
  const scale = Math.min(size.w / ((x1 - x0) * 1.6 || 1), size.h / ((y1 - y0) * 1.6 || 1), 40);
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, scale: Math.max(0.05, scale) };
}

function Grid({ v }: { v: View }) {
  const step = gridStep(v.scale);
  const major = step * 5;
  const [x0, y1] = toSketch(v, 0, 0);
  const [x1, y0] = toSketch(v, v.w, v.h);
  const lines: React.ReactElement[] = [];
  for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) {
    const [sx] = toScreen(v, x, 0);
    const isMajor = Math.abs(x / major - Math.round(x / major)) < 1e-6;
    lines.push(
      <line
        key={`x${x}`}
        x1={sx}
        x2={sx}
        y1={0}
        y2={v.h}
        stroke="var(--grid)"
        strokeWidth={isMajor ? 1 : 0.5}
      />,
    );
  }
  for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) {
    const [, sy] = toScreen(v, 0, y);
    const isMajor = Math.abs(y / major - Math.round(y / major)) < 1e-6;
    lines.push(
      <line
        key={`y${y}`}
        x1={0}
        x2={v.w}
        y1={sy}
        y2={sy}
        stroke="var(--grid)"
        strokeWidth={isMajor ? 1 : 0.5}
      />,
    );
  }
  return <g aria-hidden="true">{lines}</g>;
}

function Axes({ v }: { v: View }) {
  const [ox, oy] = toScreen(v, 0, 0);
  return (
    <g aria-hidden="true" opacity={0.6}>
      <line x1={0} x2={v.w} y1={oy} y2={oy} stroke="var(--axis)" strokeWidth={1} />
      <line x1={ox} x2={ox} y1={0} y2={v.h} stroke="var(--axis)" strokeWidth={1} />
    </g>
  );
}

function Origin({ v, selected }: { v: View; selected: boolean }) {
  const [x, y] = toScreen(v, 0, 0);
  return (
    <circle
      data-id={ORIGIN}
      cx={x}
      cy={y}
      r={selected ? 6 : 4.5}
      fill={selected ? 'var(--brand-strong)' : 'var(--ink)'}
      stroke="var(--surface)"
      strokeWidth={1.5}
    />
  );
}

/** A size readout next to the shape being drawn, in mm. */
function SizeLabel({
  x,
  y,
  text,
  anchor = 'middle',
  color = 'var(--sel)',
}: {
  x: number;
  y: number;
  text: string;
  anchor?: 'middle' | 'start';
  color?: string;
}) {
  return (
    <text
      x={x}
      y={y + 4}
      textAnchor={anchor}
      fontSize={12}
      fontWeight={600}
      fill={color}
      stroke="var(--surface)"
      strokeWidth={4}
      paintOrder="stroke"
      data-ui-id="sketch.preview.size"
      style={{ pointerEvents: 'none' }}
    >
      {text}
    </text>
  );
}

/**
 * Offset: the chain under the pointer is highlighted; once picked, the copy
 * at the current distance is drawn dashed.
 */
function OffsetPreview({
  v,
  s,
  from,
  d,
  at,
}: {
  v: View;
  s: Sketch;
  from: SketchId;
  d: number;
  at: { x: number; y: number };
}) {
  const chain = chainOf(s, from);
  if (!chain) return null;
  const o = d ? offsetSketch(s, from, d) : null;
  const shapes = (sk: Sketch, ids: SketchId[], style: React.SVGProps<SVGElement>) =>
    ids.map((id) => {
      const g = geometryOf(sk, id);
      if (!g || g.kind === 'point') return null;
      if (g.kind === 'line') {
        const [ax, ay] = toScreen(v, pointOf(sk, g.a)!.x, pointOf(sk, g.a)!.y);
        const [bx, by] = toScreen(v, pointOf(sk, g.b)!.x, pointOf(sk, g.b)!.y);
        return <line key={id} x1={ax} y1={ay} x2={bx} y2={by} {...(style as object)} />;
      }
      if (g.kind === 'arc') return <path key={id} d={arcPath(v, sk, g)} {...(style as object)} />;
      const c = pointOf(sk, g.center)!;
      const [cx, cy] = toScreen(v, c.x, c.y);
      return <circle key={id} cx={cx} cy={cy} r={g.radius * v.scale} {...(style as object)} />;
    });
  const [lx, ly] = toScreen(v, at.x, at.y);
  return (
    <g data-ui-id="sketch.offset.preview" pointerEvents="none">
      {shapes(
        s,
        chain.items.map((i) => i.curve.id),
        { stroke: 'var(--brand-strong)', strokeWidth: 3, fill: 'none' },
      )}
      {o &&
        shapes(o.sketch, o.ids, {
          stroke: 'var(--sel)',
          strokeWidth: 1.5,
          strokeDasharray: '5 4',
          fill: 'none',
        })}
      {d !== 0 && (
        <SizeLabel
          x={lx + 14}
          y={ly - 12}
          text={o ? fmt(Math.abs(d)) : 'Too far'}
          anchor="start"
          color={o ? undefined : 'var(--red)'}
        />
      )}
    </g>
  );
}

/** The piece a trim click would remove, drawn in red. */
function TrimPreview({
  v,
  s,
  at,
}: {
  v: View;
  s: Sketch;
  at: { id: SketchId; x: number; y: number };
}) {
  const span = trimSpan(s, at.id, at.x, at.y);
  if (!span) return null;
  const style = {
    stroke: 'var(--red)',
    strokeWidth: 4,
    strokeLinecap: 'round',
    fill: 'none',
    opacity: 0.85,
  } as const;
  if (span.kind === 'line') {
    const [ax, ay] = toScreen(v, span.a.x, span.a.y);
    const [bx, by] = toScreen(v, span.b.x, span.b.y);
    return <line data-ui-id="sketch.trim.preview" x1={ax} y1={ay} x2={bx} y2={by} {...style} />;
  }
  const n = Math.max(8, Math.ceil(span.sweep / 0.05));
  const pts: string[] = [];
  for (let i = 0; i <= n; i++) {
    const t = span.from + (span.sweep * i) / n;
    const [x, y] = toScreen(
      v,
      span.center.x + span.radius * Math.cos(t),
      span.center.y + span.radius * Math.sin(t),
    );
    pts.push(`${x},${y}`);
  }
  return <polyline data-ui-id="sketch.trim.preview" points={pts.join(' ')} {...style} />;
}

/** Half the slot's width: how far the third click is from the line through the centres. */
function slotRadius(
  a: { x: number; y: number },
  b: { x: number; y: number },
  p: { x: number; y: number },
) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-9) return 0;
  return Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len;
}

/** Points around a slot outline, for the preview. */
function slotOutline(a: { x: number; y: number }, b: { x: number; y: number }, r: number) {
  const t = Math.atan2(b.y - a.y, b.x - a.x);
  const out: [number, number][] = [];
  for (let i = 0; i <= 16; i++) {
    const u = t - Math.PI / 2 + (Math.PI * i) / 16;
    out.push([b.x + r * Math.cos(u), b.y + r * Math.sin(u)]);
  }
  for (let i = 0; i <= 16; i++) {
    const u = t + Math.PI / 2 + (Math.PI * i) / 16;
    out.push([a.x + r * Math.cos(u), a.y + r * Math.sin(u)]);
  }
  return out;
}

function Preview({
  v,
  s,
  tool,
  pending,
  cursor,
}: {
  v: View;
  s: Sketch;
  tool: SketchTool;
  pending: Pick[];
  cursor: { x: number; y: number } | null;
}) {
  if (!cursor || !pending.length) return null;
  const style = {
    stroke: 'var(--sel)',
    strokeWidth: 1.5,
    strokeDasharray: '5 4',
    fill: 'none',
  } as const;
  const a = pending[0]!;
  const [ax, ay] = toScreen(v, a.x, a.y);
  const [cx, cy] = toScreen(v, cursor.x, cursor.y);
  void s;
  switch (tool) {
    case 'line':
      return (
        <>
          <line x1={ax} y1={ay} x2={cx} y2={cy} {...style} />
          <SizeLabel
            x={(ax + cx) / 2}
            y={(ay + cy) / 2 - 12}
            text={fmt(Math.hypot(cursor.x - a.x, cursor.y - a.y))}
          />
        </>
      );
    case 'rect': {
      const w = Math.abs(cursor.x - a.x);
      const h = Math.abs(cursor.y - a.y);
      const left = Math.min(ax, cx);
      const top = Math.min(ay, cy);
      const right = Math.max(ax, cx);
      const bottom = Math.max(ay, cy);
      return (
        <>
          <rect x={left} y={top} width={right - left} height={bottom - top} {...style} />
          <SizeLabel x={(left + right) / 2} y={top - 12} text={fmt(w)} />
          <SizeLabel x={right + 8} y={(top + bottom) / 2} text={fmt(h)} anchor="start" />
        </>
      );
    }
    case 'circle': {
      const r = Math.hypot(cx - ax, cy - ay);
      return (
        <>
          <circle cx={ax} cy={ay} r={r} {...style} />
          <line x1={ax} y1={ay} x2={cx} y2={cy} {...style} strokeDasharray="2 3" />
          <SizeLabel
            x={(ax + cx) / 2}
            y={(ay + cy) / 2 - 12}
            text={`R${fmt(Math.hypot(cursor.x - a.x, cursor.y - a.y))}`}
          />
        </>
      );
    }
    case 'slot': {
      if (pending.length === 1)
        return (
          <>
            <line x1={ax} y1={ay} x2={cx} y2={cy} {...style} />
            <SizeLabel
              x={(ax + cx) / 2}
              y={(ay + cy) / 2 - 12}
              text={fmt(Math.hypot(cursor.x - a.x, cursor.y - a.y))}
            />
          </>
        );
      const b = pending[1]!;
      const r = slotRadius(a, b, cursor);
      const [bx, by] = toScreen(v, b.x, b.y);
      const pts = slotOutline(a, b, r).map(([x, y]) => toScreen(v, x, y).join(','));
      return (
        <>
          <polygon points={pts.join(' ')} {...style} />
          <line x1={ax} y1={ay} x2={bx} y2={by} {...style} strokeDasharray="2 3" />
          {(() => {
            // Outside the outline: step away from the slot's centre line.
            const [ux, uy] = [bx - ax, by - ay];
            const len = Math.hypot(ux, uy) || 1;
            const side = Math.sign(ux * (cy - ay) - uy * (cx - ax)) || 1;
            const [nx, ny] = [(-uy / len) * side, (ux / len) * side];
            return <SizeLabel x={cx + nx * 22} y={cy + ny * 22} text={`W${fmt(2 * r)}`} />;
          })()}
        </>
      );
    }
    case 'arc': {
      if (pending.length === 1) return <line x1={ax} y1={ay} x2={cx} y2={cy} {...style} />;
      const st = pending[1]!;
      const r = Math.hypot(st.x - a.x, st.y - a.y);
      const a0 = Math.atan2(st.y - a.y, st.x - a.x);
      let a1 = Math.atan2(cursor.y - a.y, cursor.x - a.x);
      if (a1 <= a0) a1 += 2 * Math.PI;
      const [x0, y0] = toScreen(v, a.x + r * Math.cos(a0), a.y + r * Math.sin(a0));
      const [x1, y1] = toScreen(v, a.x + r * Math.cos(a1), a.y + r * Math.sin(a1));
      return (
        <path
          d={`M ${x0} ${y0} A ${r * v.scale} ${r * v.scale} 0 ${a1 - a0 > Math.PI ? 1 : 0} 0 ${x1} ${y1}`}
          {...style}
        />
      );
    }
    default:
      return null;
  }
}

const GLYPH: Partial<Record<SketchConstraint['kind'], string>> = {
  horizontal: 'H',
  vertical: 'V',
  parallel: '∥',
  perpendicular: '⊥',
  tangent: 'T',
  equal: '=',
  fix: '⌖',
  coincident: '•',
};

/** Where to draw a constraint's label: next to the middle of what it constrains. */
function anchor(v: View, s: Sketch, id: SketchId, offset: number): [number, number] | null {
  const g = geometryOf(s, id);
  if (!g) return null;
  if (g.kind === 'point') {
    const [x, y] = toScreen(v, g.x, g.y);
    return [x + offset, y - offset];
  }
  if (g.kind === 'line') {
    const [ax, ay] = scr(v, s, g.a);
    const [bx, by] = scr(v, s, g.b);
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const [nx, ny] = [-(by - ay) / len, (bx - ax) / len];
    const [mx, my] = [(ax + bx) / 2, (ay + by) / 2];
    // Labels with a negative offset go on the outside of the shape.
    const [cx, cy] = centroid(v, s);
    const outward = (mx - cx) * nx + (my - cy) * ny >= 0 ? 1 : -1;
    const k = offset < 0 ? -offset * outward : offset * -outward;
    return [mx + nx * k, my + ny * k];
  }
  if (g.kind === 'circle') {
    const [cx, cy] = scr(v, s, g.center);
    const r = g.radius * v.scale + offset;
    return [cx + r * Math.SQRT1_2, cy - r * Math.SQRT1_2];
  }
  const { c, r, a0, a1 } = arcAngles(s, g);
  const m = (a0 + a1) / 2;
  const [x, y] = toScreen(v, c.x + r * Math.cos(m), c.y + r * Math.sin(m));
  return [x + Math.cos(m) * offset, y - Math.sin(m) * offset];
}

/** Screen direction along a curve at its label anchor, for spreading labels. */
function along(v: View, s: Sketch, id: SketchId): [number, number] {
  const g = geometryOf(s, id);
  if (g?.kind === 'line') {
    const [ax, ay] = scr(v, s, g.a);
    const [bx, by] = scr(v, s, g.b);
    const len = Math.hypot(bx - ax, by - ay) || 1;
    return [(bx - ax) / len, (by - ay) / len];
  }
  if (g?.kind === 'circle') return [Math.SQRT1_2, Math.SQRT1_2];
  if (g?.kind === 'arc') {
    const { a0, a1 } = arcAngles(s, g);
    const m = (a0 + a1) / 2;
    return [Math.sin(m), Math.cos(m)];
  }
  return [1, 0];
}

/** The point two curves meet at, if they share an end. */
function joint(s: Sketch, a: SketchId, b: SketchId): SketchId | null {
  const ends = (id: SketchId) => {
    const g = geometryOf(s, id);
    return g?.kind === 'line' ? [g.a, g.b] : g?.kind === 'arc' ? [g.start, g.end] : [];
  };
  const eb = ends(b);
  return ends(a).find((p) => eb.includes(p)) ?? null;
}

/** Screen centre of all sketch points, for putting labels outside shapes. */
function centroid(v: View, s: Sketch): [number, number] {
  const pts = s.geometry.filter((g) => g.kind === 'point');
  if (!pts.length) return toScreen(v, 0, 0);
  const x = pts.reduce((a, p) => a + (p.kind === 'point' ? p.x : 0), 0) / pts.length;
  const y = pts.reduce((a, p) => a + (p.kind === 'point' ? p.y : 0), 0) / pts.length;
  return toScreen(v, x, y);
}

function Glyphs({
  v,
  s,
  constraints,
  selection,
  problems,
  bindings,
  onPick,
  onEdit,
}: {
  v: View;
  s: Sketch;
  constraints: SketchConstraint[];
  selection: Set<SketchId>;
  problems: Set<SketchId>;
  /** Dimensions that follow an expression get an ƒ in front. */
  bindings: Record<string, string>;
  onPick: (id: SketchId, add: boolean) => void;
  onEdit: (id: SketchId) => void;
}) {
  const out: React.ReactElement[] = [];
  // Glyphs step along their curve until they clear the ones already placed.
  const placed: [number, number][] = [];
  const place = (ref: SketchId): [number, number] | null => {
    const base = anchor(v, s, ref, 12);
    if (!base) return null;
    const [tx, ty] = along(v, s, ref);
    for (let k = 0; k < 12; k++) {
      const step = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 18;
      const pos: [number, number] = [base[0] + tx * step, base[1] + ty * step];
      if (placed.every(([x, y]) => Math.abs(x - pos[0]) > 17 || Math.abs(y - pos[1]) > 17)) {
        placed.push(pos);
        return pos;
      }
    }
    placed.push(base);
    return base;
  };
  for (const c of constraints) {
    const color = selection.has(c.id)
      ? 'var(--brand-strong)'
      : problems.has(c.id)
        ? 'var(--red)'
        : 'var(--muted)';
    const handlers = {
      onPointerDown: (e: React.PointerEvent) => {
        e.stopPropagation();
        onPick(c.id, e.shiftKey || e.metaKey || e.ctrlKey);
      },
      onDoubleClick: (e: React.MouseEvent) => {
        e.stopPropagation();
        if (isDimension(c)) onEdit(c.id);
      },
      style: { cursor: 'pointer' },
      'data-id': c.id,
    };
    if (isDimension(c)) {
      const size = c.kind === 'radius' ? `R${fmt(c.value)}` : fmt(c.value);
      // Driven sizes read in brackets, as on a drawing's reference dimensions.
      const label = (bindings[`dim:${c.id}`] ? 'ƒ ' : '') + (c.driven ? `(${size})` : size);
      let pos: [number, number] | null;
      if (c.kind === 'distance') {
        const [ax, ay] = scr(v, s, c.a);
        const [bx, by] = scr(v, s, c.b);
        out.push(
          <line
            key={`${c.id}-l`}
            x1={ax}
            y1={ay}
            x2={bx}
            y2={by}
            stroke={color}
            strokeWidth={1}
            strokeDasharray="3 3"
          />,
        );
        pos = [(ax + bx) / 2, (ay + by) / 2 - 10];
      } else pos = anchor(v, s, c.kind === 'length' ? c.line : c.curve, -18);
      if (!pos) continue;
      out.push(
        <g key={c.id} {...handlers}>
          <rect
            x={pos[0] - label.length * 4 - 6}
            y={pos[1] - 10}
            width={label.length * 8 + 12}
            height={20}
            rx={6}
            fill="var(--surface)"
            stroke={color}
            strokeWidth={1}
            strokeDasharray={c.driven ? '3 2' : undefined}
          />
          <text
            x={pos[0]}
            y={pos[1] + 4}
            textAnchor="middle"
            fontSize={12}
            fontWeight={600}
            fill={problems.has(c.id) ? 'var(--red)' : c.driven ? 'var(--muted)' : 'var(--ink)'}
          >
            {label}
          </text>
        </g>,
      );
      continue;
    }
    const glyph = GLYPH[c.kind];
    if (!glyph || c.kind === 'coincident') continue;
    // A tangent shows once, where the two curves meet.
    const at = c.kind === 'tangent' ? joint(s, c.a, c.b) : null;
    for (const ref of at ? [at] : constraintRefs(c)) {
      const pos = place(ref);
      if (!pos) continue;
      out.push(
        <g key={`${c.id}-${ref}`} {...handlers}>
          <rect
            x={pos[0] - 8}
            y={pos[1] - 8}
            width={16}
            height={16}
            rx={4}
            fill="var(--soft)"
            stroke={color}
            strokeWidth={1}
          />
          <text
            x={pos[0]}
            y={pos[1] + 4}
            textAnchor="middle"
            fontSize={11}
            fontWeight={600}
            fill={color === 'var(--muted)' ? 'var(--ink)' : color}
          >
            {glyph}
          </text>
        </g>,
      );
    }
  }
  return <g>{out}</g>;
}

/** A size typed mid-shape, e.g. "40, 20" for a rectangle. Escape cancels. */
function TypedSize({
  at,
  initial,
  hint,
  onDone,
}: {
  at: readonly [number, number];
  initial: string;
  hint: string;
  onDone: (nums: number[] | null) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [bad, setBad] = useState(false);
  // Pinned where the field opened, so it does not chase the cursor.
  const [pos] = useState(at);
  const parse = () => {
    const nums = draft
      .split(/[\s,x×*]+/i)
      .filter(Boolean)
      .map(Number);
    return nums.length && nums.length <= 2 && nums.every((n) => Number.isFinite(n) && n > 0)
      ? nums
      : null;
  };
  return (
    <input
      autoFocus
      aria-label={hint}
      aria-invalid={bad}
      placeholder={hint}
      data-ui-id="sketch.typed"
      inputMode="decimal"
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        setBad(false);
      }}
      onFocus={(e) => {
        const el = e.currentTarget;
        el.setSelectionRange(el.value.length, el.value.length);
      }}
      onBlur={() => onDone(null)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') onDone(null);
        if (e.key !== 'Enter') return;
        const nums = parse();
        if (nums) onDone(nums);
        else setBad(true);
      }}
      style={{
        position: 'absolute',
        left: pos[0] + 14,
        top: pos[1] + 14,
        width: 96,
        height: 30,
        padding: '0 var(--space-2)',
        border: `2px solid ${bad ? 'var(--red)' : 'var(--brand-strong)'}`,
        borderRadius: 'var(--radius)',
        background: 'var(--surface)',
        fontWeight: 600,
        fontSize: 'var(--text-md)',
      }}
    />
  );
}

function DimensionInput({
  v,
  s,
  c,
  expr,
  onDone,
}: {
  v: View;
  s: Sketch;
  c: SketchConstraint | undefined;
  /** The expression the dimension follows, if any. */
  expr: string | undefined;
  /** A number, an expression to follow, or null for no change. */
  onDone: (value: number | string | null) => void;
}) {
  const [draft, setDraft] = useState(expr ?? (c && isDimension(c) ? fmt(c.value) : ''));
  if (!c || !isDimension(c)) return null;
  let pos: [number, number] | null;
  if (c.kind === 'distance') {
    const [ax, ay] = scr(v, s, c.a);
    const [bx, by] = scr(v, s, c.b);
    pos = [(ax + bx) / 2, (ay + by) / 2 - 10];
  } else pos = anchor(v, s, c.kind === 'length' ? c.line : c.curve, -18);
  if (!pos) return null;
  const finish = () => {
    const text = draft.trim();
    if (!text || text === expr) return onDone(null);
    const n = Number(text);
    if (!Number.isFinite(n)) return onDone(text);
    onDone(n > 0 && (n !== c.value || expr !== undefined) ? n : null);
  };
  return (
    <input
      autoFocus
      aria-label={c.kind === 'radius' ? 'Radius' : c.kind === 'length' ? 'Length' : 'Distance'}
      data-ui-id="sketch.dimension.input"
      inputMode="text"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={finish}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') onDone(null);
      }}
      style={{
        position: 'absolute',
        left: pos[0] - 60,
        top: pos[1] - 15,
        width: 120,
        height: 30,
        textAlign: 'center',
        border: '2px solid var(--brand-strong)',
        borderRadius: 'var(--radius)',
        background: 'var(--surface)',
        fontWeight: 600,
        fontSize: 'var(--text-md)',
      }}
    />
  );
}

type MenuAction = { id: string; label: string; key?: string; enabled: boolean; run: () => void };

/** What to select before each constraint applies, shown on its greyed-out menu item. */
const NEEDS: Record<string, string> = {
  horizontal: 'Select lines',
  vertical: 'Select lines',
  parallel: 'Select two lines',
  perpendicular: 'Select two lines',
  tangent: 'Select a line and a circle or arc',
  equal: 'Select two lines or two circles',
  coincident: 'Select two points',
  fix: 'Select points',
  dimension: 'Select a line, a circle or two points',
  driven: 'Select dimensions',
  construction: 'Select shapes',
  mirror: 'Select shapes and the line to mirror across',
};

/**
 * The constraints in one menu, so the sketch toolbar stays on one row. The
 * button names how many apply to the current selection.
 */
function ConstrainMenu({ actions }: { actions: MenuAction[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const ready = actions.filter((a) => a.enabled).length;
  useEffect(() => {
    if (!open) return;
    box.current
      ?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([aria-disabled="true"])')
      ?.focus();
    const onPointer = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    // Capture, so Escape closes the menu without also clearing the selection.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      box.current?.querySelector<HTMLButtonElement>('[aria-haspopup]')?.focus();
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  return (
    <div ref={box} style={{ position: 'relative', flex: 'none' }}>
      <button
        className="btn ghost"
        data-ui-id="sketch.constrain"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        Constrain
        {ready > 0 && (
          <span
            style={{
              minWidth: 18,
              height: 18,
              padding: '0 5px',
              borderRadius: 'var(--radius)',
              background: 'var(--minttint)',
              color: 'var(--accenttext)',
              fontSize: 'var(--text-xs)',
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {ready}
          </span>
        )}
        <Icon name="chevronDown" size={14} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Constraints"
          className="pop"
          style={{
            position: 'fixed',
            marginTop: 'var(--space-1)',
            zIndex: 20,
            width: 220,
            padding: 6,
            background: 'var(--surface)',
            border: '1px solid var(--line)',
            borderRadius: 'var(--radius)',
            boxShadow: '0 12px 32px rgba(22,33,58,.18)',
          }}
        >
          {actions.map((a) => (
            <button
              key={a.id}
              role="menuitem"
              className="btn ghost"
              data-ui-id={
                a.id === 'construction' ? 'sketch.construction' : `sketch.constrain.menu.${a.id}`
              }
              // Still hoverable when it doesn't apply, so its tooltip can say why.
              aria-disabled={!a.enabled}
              title={a.enabled ? undefined : NEEDS[a.id]}
              onClick={() => {
                if (!a.enabled) return;
                a.run();
                setOpen(false);
              }}
              style={{ width: '100%', justifyContent: 'space-between' }}
            >
              {a.label}
              {a.key && (
                <kbd style={{ color: 'var(--muted)', fontFamily: 'var(--mono)' }}>{a.key}</kbd>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
