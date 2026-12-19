/**
 * Thread callouts for drawings: each face a thread feature cut, named the way
 * a machinist reads it, such as "M6×1 - 6g" on a shaft or "M6×1 - 6H" in a
 * bore, with where its axis runs so the drawing can point a leader at it.
 */

import type { MeshData } from '@sparrowcad/protocol';
import { roundFaces } from './makeable.js';
import { activeFeatures, type Part } from './model.js';

type V3 = [number, number, number];

export interface ThreadCallout {
  text: string;
  /** Nominal (major) diameter, mm. */
  diameter: number;
  pitch: number;
  inside: boolean;
  /** The face's radius as built: the crest. */
  radius: number;
  axis: V3;
  start: V3;
  end: V3;
}

const tidy = (v: number) => {
  const whole = Math.round(v);
  return Math.abs(v - whole) < 0.08 ? whole : Math.round(v * 10) / 10;
};

/** "M6×1 - 6g" for a shaft, "M6×1 - 6H" for a bore. */
export function threadName(diameter: number, pitch: number, inside: boolean): string {
  const d = tidy(diameter);
  const p = Number(pitch.toFixed(2));
  return `M${d}×${p} - ${inside ? '6H' : '6g'}`;
}

/**
 * Callouts for every thread in the part that built. A bore's face is its
 * minor diameter, so the nominal size adds back the thread depth.
 */
export function threadCallouts(part: Part, mesh: MeshData): ThreadCallout[] {
  const rounds = roundFaces(mesh);
  const out: ThreadCallout[] = [];
  for (const f of activeFeatures(part)) {
    if (f.type !== 'thread' || f.suppressed) continue;
    for (const face of f.faces) {
      // A thread splits its face into patches, named face#1, face#2 and so on.
      const all = rounds.filter((r) => r.name.replace(/#\d+$/, '') === face);
      if (!all.length) continue;
      // The crest is the face as it was: outermost on a shaft, innermost in a bore.
      const inside = all.filter((r) => r.concave).length > all.length / 2;
      const crest = inside
        ? Math.min(...all.map((r) => r.radius))
        : Math.max(...all.map((r) => r.radius));
      const patches = all.filter((r) => Math.abs(r.radius - crest) < 1e-3 * Math.max(1, crest));
      const first = patches[0]!;
      // The crest is cut into patches; the thread runs from the lowest to the highest.
      const along = (p: V3) => p[0] * first.axis[0] + p[1] * first.axis[1] + p[2] * first.axis[2];
      let start = first.start;
      let end = first.end;
      for (const r of patches) {
        for (const p of [r.start, r.end]) {
          if (along(p) < along(start)) start = p;
          if (along(p) > along(end)) end = p;
        }
      }
      const depth = ((5 / 8) * Math.sqrt(3) * f.pitch) / 2;
      const diameter = 2 * first.radius + (inside ? 2 * depth : 0);
      out.push({
        text: threadName(diameter, f.pitch, inside),
        diameter: tidy(diameter),
        pitch: f.pitch,
        inside,
        radius: first.radius,
        axis: first.axis,
        start,
        end,
      });
    }
  }
  return out;
}
