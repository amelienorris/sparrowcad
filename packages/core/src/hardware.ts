import {
  newId,
  type ExtrudeFeature,
  type CutFeature,
  type Part,
  type SketchFeature,
} from './model.js';
import { addCircle, addLine, addPoint } from './sketch/edit.js';
import { ORIGIN, emptySketch, type Sketch, type SketchId } from './sketch/model.js';
import {
  IDENTITY,
  type Assembly,
  type Component,
  type Instance,
  type Mate,
  type MateRef,
  type Placement,
} from './assembly.js';
import type { Command } from './commands.js';

/**
 * Standard hardware: ISO metric bolts, screws, nuts and washers built from
 * size tables as ordinary feature histories, so they rebuild, mate and
 * export like any other part. Threads are left plain; the size is kept with
 * the component for parts lists and callouts.
 *
 * Every part sits on its axis along Z. Bolts and screws hang down from the
 * underside of the head at Z = 0; nuts and washers sit on Z = 0.
 */

export type HardwareKind = 'hex-bolt' | 'socket-screw' | 'hex-nut' | 'washer';

export interface HardwareSpec {
  kind: HardwareKind;
  /** Nominal size, such as "M6". */
  size: string;
  /** Bolts and screws only: mm under the head. */
  length?: number;
}

interface SizeRow {
  /** Nominal thread diameter. */
  d: number;
  /** Coarse pitch. */
  pitch: number;
  /** Hex head (ISO 4017): across flats, height. */
  hexS: number;
  hexK: number;
  /** Socket head (ISO 4762): head diameter, height, key size, key depth. */
  capD: number;
  capK: number;
  capS: number;
  capT: number;
  /** Hex nut (ISO 4032): height. Across flats matches the hex head. */
  nutM: number;
  /** Washer (ISO 7089): inside, outside, thickness. */
  washD1: number;
  washD2: number;
  washH: number;
}

/** Coarse-thread sizes from the ISO tables. */
export const METRIC_SIZES: Readonly<Record<string, SizeRow>> = {
  M3: row(3, 0.5, 5.5, 2, 5.5, 3, 2.5, 1.3, 2.4, 3.2, 7, 0.5),
  M4: row(4, 0.7, 7, 2.8, 7, 4, 3, 2, 3.2, 4.3, 9, 0.8),
  M5: row(5, 0.8, 8, 3.5, 8.5, 5, 4, 2.5, 4.7, 5.3, 10, 1),
  M6: row(6, 1, 10, 4, 10, 6, 5, 3, 5.2, 6.4, 12, 1.6),
  M8: row(8, 1.25, 13, 5.3, 13, 8, 6, 4, 6.8, 8.4, 16, 1.6),
  M10: row(10, 1.5, 16, 6.4, 16, 10, 8, 5, 8.4, 10.5, 20, 2),
  M12: row(12, 1.75, 18, 7.5, 18, 12, 10, 6, 10.8, 13, 24, 2.5),
  M16: row(16, 2, 24, 10, 24, 16, 14, 8, 14.8, 17, 30, 3),
};

function row(...v: number[]): SizeRow {
  const [d, pitch, hexS, hexK, capD, capK, capS, capT, nutM, washD1, washD2, washH] = v as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return { d, pitch, hexS, hexK, capD, capK, capS, capT, nutM, washD1, washD2, washH };
}

/** Preferred lengths for bolts and screws, mm. */
export const METRIC_LENGTHS: readonly number[] = [
  6, 8, 10, 12, 16, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 80, 90, 100,
];

export const HARDWARE_LABEL: Record<HardwareKind, string> = {
  'hex-bolt': 'Hex bolt',
  'socket-screw': 'Socket head screw',
  'hex-nut': 'Hex nut',
  washer: 'Washer',
};

const STANDARD: Record<HardwareKind, string> = {
  'hex-bolt': 'ISO 4017',
  'socket-screw': 'ISO 4762',
  'hex-nut': 'ISO 4032',
  washer: 'ISO 7089',
};

export const hasLength = (kind: HardwareKind) => kind === 'hex-bolt' || kind === 'socket-screw';

/** Short name, such as "M6×20 hex bolt". */
export function hardwareName(spec: HardwareSpec): string {
  const size = hasLength(spec.kind) ? `${spec.size}×${spec.length}` : spec.size;
  return `${size} ${HARDWARE_LABEL[spec.kind].toLowerCase()}`;
}

/** Full description for a parts list, such as "Hex bolt ISO 4017 M6×20". */
export function hardwareDescription(spec: HardwareSpec): string {
  const size = hasLength(spec.kind) ? `${spec.size}×${spec.length}` : spec.size;
  return `${HARDWARE_LABEL[spec.kind]} ${STANDARD[spec.kind]} ${size}`;
}

/** Throws with a plain message when the size or length is not in the tables. */
export function checkHardware(spec: HardwareSpec): SizeRow {
  const size = METRIC_SIZES[spec.size];
  if (!size) throw new Error(`No ${spec.size} in the size table. Pick M3 to M16.`);
  if (hasLength(spec.kind)) {
    if (!spec.length || !Number.isFinite(spec.length) || spec.length <= 0)
      throw new Error('Give the length under the head.');
    if (spec.length > 400) throw new Error('Lengths go up to 400 mm.');
  }
  return size;
}

export interface HardwarePart {
  part: Part;
  /**
   * The round face that goes on a hole or shaft, by generated name: the
   * shank of a bolt or screw, the bore of a nut or washer.
   */
  axisFace: string;
  /**
   * Start of the name of the flat face that seats against the part: under
   * the head, or the bottom face. Find the full name in the built mesh with
   * `faceStarting`.
   */
  seatFace: string;
}

/** Builds the feature history for a piece of standard hardware. */
export function hardwarePart(spec: HardwareSpec): HardwarePart {
  const t = checkHardware(spec);
  const name = hardwareName(spec);
  const features: Part['features'] = [];
  const sketchOn = (s: Sketch, n: string, offset = 0): SketchFeature => {
    const f: SketchFeature = {
      id: newId(),
      type: 'sketch',
      name: n,
      plane: 'XY',
      ...(offset ? { offset } : {}),
      sketch: s,
    };
    features.push(f);
    return f;
  };
  const extrudeOf = (
    sk: SketchFeature,
    n: string,
    depth: number,
    direction: ExtrudeFeature['direction'] = 'one',
  ) => {
    const f: ExtrudeFeature = {
      id: newId(),
      type: 'extrude',
      name: n,
      sketch: sk.id,
      depth,
      direction,
    };
    features.push(f);
    return f;
  };

  let axisFace: string;
  let seatFace: string;
  if (spec.kind === 'hex-bolt' || spec.kind === 'socket-screw') {
    const hex = spec.kind === 'hex-bolt';
    const head = hex ? hexagon(emptySketch(), t.hexS) : circle(emptySketch(), t.capD / 2);
    const headSketch = sketchOn(head.sketch, 'Head sketch');
    const headEx = extrudeOf(headSketch, 'Head', hex ? t.hexK : t.capK);
    const shank = circle(emptySketch(), t.d / 2);
    const shankSketch = sketchOn(shank.sketch, 'Shank sketch');
    const shankEx = extrudeOf(shankSketch, 'Shank', spec.length!, 'reverse');
    if (!hex) {
      const key = hexagon(emptySketch(), t.capS);
      const keySketch = sketchOn(key.sketch, 'Socket sketch', t.capK);
      const socket: CutFeature = {
        id: newId(),
        type: 'cut',
        name: 'Socket',
        sketch: keySketch.id,
        depth: t.capT,
        direction: 'reverse',
      };
      features.push(socket);
    }
    axisFace = `${shankEx.id}/side:${shank.curve}`;
    // The head's underside is its start cap; the shank's start cap sits inside it.
    seatFace = `${headEx.id}/start:`;
  } else {
    const nut = spec.kind === 'hex-nut';
    const outer = nut ? hexagon(emptySketch(), t.hexS) : circle(emptySketch(), t.washD2 / 2);
    const hole = circle(outer.sketch, (nut ? t.d : t.washD1) / 2);
    const sk = sketchOn(hole.sketch, nut ? 'Nut sketch' : 'Washer sketch');
    const ex = extrudeOf(sk, nut ? 'Nut' : 'Washer', nut ? t.nutM : t.washH);
    axisFace = `${ex.id}/side:${hole.curve}`;
    seatFace = `${ex.id}/start:`;
  }
  return { part: { id: newId(), name, features, rollback: null }, axisFace, seatFace };
}

/** A regular hexagon round the origin, `across` mm between flats, flats top and bottom. */
function hexagon(s: Sketch, across: number): { sketch: Sketch; curve: SketchId } {
  const r = across / Math.sqrt(3);
  let cur = s;
  const pts: SketchId[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const p = addPoint(cur, round(r * Math.cos(a)), round(r * Math.sin(a)));
    cur = p.sketch;
    pts.push(p.ids[0]!);
  }
  let first = '';
  for (let i = 0; i < 6; i++) {
    const l = addLine(cur, pts[i]!, pts[(i + 1) % 6]!);
    cur = l.sketch;
    first ||= l.ids[0]!;
  }
  return { sketch: cur, curve: first };
}

function circle(s: Sketch, radius: number): { sketch: Sketch; curve: SketchId } {
  const c = addCircle(s, ORIGIN, radius);
  return { sketch: c.sketch, curve: c.ids[0]! };
}

const round = (v: number) => Math.round(v * 1e6) / 1e6;

/** The first face whose generated name starts with `prefix`, such as an extrude's start cap. */
export const faceStarting = (names: readonly string[], prefix: string) =>
  names.find((n) => n.startsWith(prefix));

const sameSpec = (a: HardwareSpec | undefined, b: HardwareSpec) =>
  !!a && a.kind === b.kind && a.size === b.size && (a.length ?? 0) === (b.length ?? 0);

/** The assembly's component for this size of hardware, if it already has one. */
export function findHardware(asm: Assembly, spec: HardwareSpec): Component | undefined {
  return asm.components.find((c) => sameSpec(c.hardware, spec));
}

/**
 * Start of the name of a hardware part's seat face: the first extrude's start
 * cap (under the head, or the bottom of a nut or washer). Find the full name
 * in its built mesh with `faceStarting`.
 */
export function seatPrefixOf(part: Part): string | undefined {
  const first = part.features.find((f) => f.type === 'extrude');
  return first && `${first.id}/start:`;
}

/**
 * Commands that put a piece of hardware into an assembly: reuses a matching
 * component if one is already there, adds an instance and, when given a
 * round face, a concentric mate to it, plus a planar mate seating it on a
 * flat face if one is given. Run them as one batch so it is one undo step.
 */
export function insertHardware(
  asm: Assembly,
  spec: HardwareSpec,
  opts: {
    built?: HardwarePart;
    placement?: Placement;
    /** The round face it goes on: a hole for a bolt, a shank for a nut or washer. */
    on?: MateRef;
    /** The flat face it sits against. */
    seat?: MateRef;
    /**
     * The hardware's own seat face, by full generated name, in the part that
     * will be used: the existing component's when there is one. Needed with `seat`.
     */
    seatFace?: string;
  } = {},
): { commands: Command[]; instance: Instance } {
  if (!hasLength(spec.kind)) spec = { kind: spec.kind, size: spec.size };
  const existing = findHardware(asm, spec);
  const built = existing ? null : (opts.built ?? hardwarePart(spec));
  const component: Component | undefined = built
    ? { id: newId(), name: built.part.name, part: built.part, hardware: { ...spec } }
    : undefined;
  const compId = existing?.id ?? component!.id;
  const name = hardwareName(spec);
  const taken = new Set(asm.instances.map((i) => i.name));
  let n = 1;
  while (taken.has(`${name} ${n}`)) n++;
  const instance: Instance = {
    id: newId(),
    name: `${name} ${n}`,
    component: compId,
    placement: opts.placement ?? IDENTITY,
    ...(asm.instances.length ? {} : { fixed: true }),
  };
  const commands: Command[] = [
    { type: 'assembly.insert', instance, ...(component ? { component } : {}) },
  ];
  const axisFace = existing ? axisFaceOf(existing.part) : built!.axisFace;
  const mateNames = new Set(asm.mates.map((m) => m.name));
  const mateName = () => {
    let k = 1;
    while (mateNames.has(`Mate ${k}`)) k++;
    mateNames.add(`Mate ${k}`);
    return `Mate ${k}`;
  };
  if (opts.on && axisFace) {
    const m: Mate = {
      id: newId(),
      name: mateName(),
      type: 'concentric',
      a: opts.on,
      b: { instance: instance.id, face: axisFace },
    };
    commands.push({ type: 'mate.add', mate: m });
  }
  if (opts.seat && opts.seatFace) {
    const m: Mate = {
      id: newId(),
      name: mateName(),
      type: 'planar',
      a: opts.seat,
      b: { instance: instance.id, face: opts.seatFace },
    };
    commands.push({ type: 'mate.add', mate: m });
  }
  return { commands, instance };
}

/**
 * The round face hardware goes on by, read back from its feature history:
 * the smallest circle any extrude was made from (the shank, or the bore).
 */
function axisFaceOf(part: Part): string | undefined {
  let best: { face: string; r: number } | undefined;
  for (const f of part.features) {
    if (f.type !== 'extrude') continue;
    const sk = part.features.find(
      (g): g is SketchFeature => g.id === f.sketch && g.type === 'sketch',
    );
    for (const g of sk?.sketch.geometry ?? [])
      if (g.kind === 'circle' && (!best || g.radius < best.r))
        best = { face: `${f.id}/side:${g.id}`, r: g.radius };
  }
  return best?.face;
}
