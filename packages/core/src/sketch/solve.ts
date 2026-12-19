import {
  GcsWrapper,
  SolveStatus,
  init_planegcs_module,
  type SketchPrimitive,
} from '@salusoft89/planegcs';
import {
  ORIGIN,
  curvePoints,
  geometryOf,
  pointOf,
  updateDriven,
  type Sketch,
  type SketchConstraint,
  type SketchId,
} from './model.js';

/**
 * How well a sketch is pinned down.
 *   under: some geometry can still move (blue)
 *   full:  nothing can move (black)
 *   over:  constraints fight or repeat each other (red)
 */
export type SketchState = 'under' | 'full' | 'over';

export interface SolveResult {
  sketch: Sketch;
  state: SketchState;
  /** Degrees of freedom left. 0 when fully defined. */
  dof: number;
  /** Constraints that conflict or are redundant. */
  problems: SketchId[];
  /** Geometry that can no longer move. The origin is always in it. */
  fixed: Set<SketchId>;
}

export interface SolverOptions {
  /** Where the planegcs .wasm lives, for bundlers that move it. */
  wasmUrl?: string;
}

/** Above this many points, skip the per-point check of what is still free. */
const PROBE_LIMIT = 80;

/**
 * FreeCAD's planegcs solver (WebAssembly). One instance per app; solving is
 * synchronous and takes well under a millisecond for typical sketches.
 */
export class SketchSolver {
  private constructor(private readonly gcs: GcsWrapper) {}

  static async create(opts: SolverOptions = {}): Promise<SketchSolver> {
    const quiet = () => {};
    const mod = await init_planegcs_module({
      ...(opts.wasmUrl ? { locateFile: () => opts.wasmUrl! } : {}),
      print: quiet,
      printErr: quiet,
    } as Parameters<typeof init_planegcs_module>[0]);
    return new SketchSolver(new GcsWrapper(new mod.GcsSystem()));
  }

  /** Solves, writes the solution back into a copy of the sketch, and checks what is still free. */
  solve(sketch: Sketch): SolveResult {
    const { status, problems, dof, solved } = this.run(sketch, []);
    if (problems.length || status === SolveStatus.Failed) {
      return { sketch: solved, state: 'over', dof, problems, fixed: new Set([ORIGIN]) };
    }
    const fixed = dof === 0 ? allIds(solved) : this.probe(solved);
    return { sketch: solved, state: dof === 0 ? 'full' : 'under', dof, problems: [], fixed };
  }

  /**
   * Moves a point toward a target as far as the constraints allow. The
   * target is a soft pull, so constraints always win.
   */
  drag(sketch: Sketch, point: SketchId, x: number, y: number): Sketch {
    return this.run(sketch, [
      { id: '__drag_x', type: 'coordinate_x', p_id: point, x, temporary: true },
      { id: '__drag_y', type: 'coordinate_y', p_id: point, y, temporary: true },
    ]).solved;
  }

  /**
   * Drops the listed constraints that repeat or fight what the rest of the
   * sketch already says, trying them in order.
   */
  prune(sketch: Sketch, ids: SketchId[]): Sketch {
    const trial = new Set(ids);
    let kept: Sketch = {
      ...sketch,
      constraints: sketch.constraints.filter((c) => !trial.has(c.id)),
    };
    for (const id of ids) {
      const c = sketch.constraints.find((k) => k.id === id);
      if (!c) continue;
      const next = { ...kept, constraints: [...kept.constraints, c] };
      if (!this.run(next, []).problems.length) kept = next;
    }
    return kept;
  }

  destroy(): void {
    this.gcs.destroy_gcs_module();
  }

  private run(sketch: Sketch, extra: SketchPrimitive[]) {
    const gcs = this.gcs;
    gcs.clear_data();
    gcs.push_primitives_and_params([...toPrimitives(sketch), ...extra]);
    const status = gcs.solve();
    gcs.apply_solution();
    const problems = [
      ...gcs.get_gcs_conflicting_constraints(),
      ...gcs.get_gcs_redundant_constraints(),
    ].map(baseId);
    const dof = gcs.gcs.dof();
    return {
      status,
      problems: [...new Set(problems)],
      dof,
      solved: updateDriven(readBack(sketch, gcs)),
    };
  }

  /** A coordinate is pinned if pinning it again would be redundant. */
  private probe(s: Sketch): Set<SketchId> {
    const fixed = new Set<SketchId>([ORIGIN]);
    const points = s.geometry.filter((g) => g.kind === 'point');
    if (points.length > PROBE_LIMIT) return fixed;
    const base = toPrimitives(s);
    const redundant = (extra: SketchPrimitive) => {
      this.gcs.clear_data();
      this.gcs.push_primitives_and_params([...base, extra]);
      this.gcs.solve();
      return this.gcs.get_gcs_redundant_constraints().includes(extra.id);
    };
    for (const p of points) {
      if (
        redundant({ id: '__probe', type: 'coordinate_x', p_id: p.id, x: p.x }) &&
        redundant({ id: '__probe', type: 'coordinate_y', p_id: p.id, y: p.y })
      )
        fixed.add(p.id);
    }
    for (const g of s.geometry) {
      if (g.kind === 'point' || !curvePoints(g).every((p) => fixed.has(p))) continue;
      if (g.kind === 'circle') {
        if (redundant({ id: '__probe', type: 'circle_radius', c_id: g.id, radius: g.radius }))
          fixed.add(g.id);
      } else fixed.add(g.id);
    }
    return fixed;
  }
}

function allIds(s: Sketch): Set<SketchId> {
  return new Set([ORIGIN, ...s.geometry.map((g) => g.id)]);
}

/** Constraint ids we expand into several primitives carry a suffix. */
const baseId = (id: string) => id.replace(/:(x|y|rules)$/, '');

export function toPrimitives(s: Sketch): SketchPrimitive[] {
  const out: SketchPrimitive[] = [{ id: ORIGIN, type: 'point', x: 0, y: 0, fixed: true }];
  for (const g of s.geometry)
    if (g.kind === 'point') out.push({ id: g.id, type: 'point', x: g.x, y: g.y, fixed: false });
  for (const g of s.geometry) {
    if (g.kind === 'line') out.push({ id: g.id, type: 'line', p1_id: g.a, p2_id: g.b });
    else if (g.kind === 'circle')
      out.push({ id: g.id, type: 'circle', c_id: g.center, radius: g.radius });
    else if (g.kind === 'arc') {
      const c = pointOf(s, g.center)!;
      const a = pointOf(s, g.start)!;
      const b = pointOf(s, g.end)!;
      const start = Math.atan2(a.y - c.y, a.x - c.x);
      let end = Math.atan2(b.y - c.y, b.x - c.x);
      if (end <= start) end += 2 * Math.PI;
      out.push({
        id: g.id,
        type: 'arc',
        c_id: g.center,
        start_id: g.start,
        end_id: g.end,
        radius: Math.hypot(a.x - c.x, a.y - c.y),
        start_angle: start,
        end_angle: end,
      });
      out.push({ id: `${g.id}:rules`, type: 'arc_rules', a_id: g.id });
    }
  }
  // A driven dimension only reports, so the solver never sees it.
  for (const c of s.constraints)
    if (!('driven' in c && c.driven)) out.push(...constraintPrimitives(s, c));
  return out;
}

function constraintPrimitives(s: Sketch, c: SketchConstraint): SketchPrimitive[] {
  switch (c.kind) {
    case 'coincident':
      return [{ id: c.id, type: 'p2p_coincident', p1_id: c.a, p2_id: c.b }];
    case 'horizontal':
      return [{ id: c.id, type: 'horizontal_l', l_id: c.line }];
    case 'vertical':
      return [{ id: c.id, type: 'vertical_l', l_id: c.line }];
    case 'parallel':
      return [{ id: c.id, type: 'parallel', l1_id: c.a, l2_id: c.b }];
    case 'perpendicular':
      return [{ id: c.id, type: 'perpendicular_ll', l1_id: c.a, l2_id: c.b }];
    case 'symmetric': {
      if (!c.square)
        return [{ id: c.id, type: 'p2p_symmetric_ppl', p1_id: c.a, p2_id: c.b, l_id: c.line }];
      const l = geometryOf(s, c.line);
      if (l?.kind !== 'line') return [];
      return [
        {
          id: c.id,
          type: 'perpendicular_pppp',
          l1p1_id: c.a,
          l1p2_id: c.b,
          l2p1_id: l.a,
          l2p2_id: l.b,
        },
      ];
    }
    case 'tangent': {
      const l = geometryOf(s, c.a);
      const g = geometryOf(s, c.b);
      if (l?.kind !== 'line') return [];
      if (g?.kind === 'circle') return [{ id: c.id, type: 'tangent_lc', l_id: c.a, c_id: c.b }];
      if (g?.kind !== 'arc') return [];
      // Sharing an end, tangency is "no angle at that point": plain line-to-arc
      // tangency plus the shared end reads as redundant to the solver.
      const shared = [l.a, l.b].find((p) => p === g.start || p === g.end);
      if (!shared) return [{ id: c.id, type: 'tangent_la', l_id: c.a, a_id: c.b }];
      const p = pointOf(s, shared);
      const o = pointOf(s, g.center);
      const a = pointOf(s, l.a);
      const b = pointOf(s, l.b);
      if (!p || !o || !a || !b) return [];
      // Keep whichever of 0 or 180 degrees is closer, so the shape does not flip.
      const lx = b.x - a.x;
      const ly = b.y - a.y;
      const tx = -(p.y - o.y);
      const ty = p.x - o.x;
      const angle = lx * tx + ly * ty >= 0 ? 0 : Math.PI;
      return [
        { id: c.id, type: 'angle_via_point', crv1_id: c.a, crv2_id: c.b, p_id: shared, angle },
      ];
    }
    case 'equal': {
      const a = geometryOf(s, c.a);
      const b = geometryOf(s, c.b);
      if (a?.kind === 'line' && b?.kind === 'line')
        return [{ id: c.id, type: 'equal_length', l1_id: c.a, l2_id: c.b }];
      if (a?.kind === 'circle' && b?.kind === 'circle')
        return [{ id: c.id, type: 'equal_radius_cc', c1_id: c.a, c2_id: c.b }];
      if (a?.kind === 'circle' && b?.kind === 'arc')
        return [{ id: c.id, type: 'equal_radius_ca', c1_id: c.a, a2_id: c.b }];
      if (a?.kind === 'arc' && b?.kind === 'circle')
        return [{ id: c.id, type: 'equal_radius_ca', c1_id: c.b, a2_id: c.a }];
      if (a?.kind === 'arc' && b?.kind === 'arc')
        return [{ id: c.id, type: 'equal_radius_aa', a1_id: c.a, a2_id: c.b }];
      return [];
    }
    case 'length': {
      const l = geometryOf(s, c.line);
      if (l?.kind !== 'line') return [];
      return [{ id: c.id, type: 'p2p_distance', p1_id: l.a, p2_id: l.b, distance: c.value }];
    }
    case 'distance':
      return [{ id: c.id, type: 'p2p_distance', p1_id: c.a, p2_id: c.b, distance: c.value }];
    case 'radius': {
      const g = geometryOf(s, c.curve);
      if (g?.kind === 'circle')
        return [{ id: c.id, type: 'circle_radius', c_id: c.curve, radius: c.value }];
      if (g?.kind === 'arc')
        return [{ id: c.id, type: 'arc_radius', a_id: c.curve, radius: c.value }];
      return [];
    }
    case 'fix': {
      const p = pointOf(s, c.point);
      if (!p) return [];
      return [
        { id: `${c.id}:x`, type: 'coordinate_x', p_id: c.point, x: p.x },
        { id: `${c.id}:y`, type: 'coordinate_y', p_id: c.point, y: p.y },
      ];
    }
  }
}

function readBack(s: Sketch, gcs: GcsWrapper): Sketch {
  const out = structuredClone(s);
  for (const g of out.geometry) {
    const p = gcs.sketch_index.get_primitive(g.id) as Record<string, unknown> | undefined;
    if (!p) continue;
    if (g.kind === 'point') {
      g.x = p.x as number;
      g.y = p.y as number;
    } else if (g.kind === 'circle') g.radius = p.radius as number;
  }
  return out;
}
