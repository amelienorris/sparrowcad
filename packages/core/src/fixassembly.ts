import type { MeshData } from '@sparrowcad/protocol';
import {
  faceFrame,
  solveMates,
  TURN_ONLY,
  type Assembly,
  type FaceFrame,
  type Mate,
  type MateRef,
  type MateStatus,
  type MateType,
} from './assembly.js';
import { CommandBus } from './bus.js';
import type { Command } from './commands.js';
import type { Id, SparrowDocument } from './model.js';

/**
 * "Fix my assembly": every mate that doesn't hold, why in plain words, and
 * repairs that were each tried on a copy first. A repair is offered only if
 * the mate then holds and no mate that held before breaks.
 */

export interface MateRepair {
  label: string;
  commands: Command[];
}

export interface MateProblem {
  mate: Id;
  name: string;
  status: Exclude<MateStatus, 'ok'>;
  why: string;
  repairs: MateRepair[];
}

type Frames = (ref: MateRef) => FaceFrame | null;

const ROLE: Record<string, string> = { start: 'start face', end: 'end face', side: 'side face' };

/** "Extrude 1 end face", from a generated name and the part's features. */
function faceWords(asm: Assembly, ref: MateRef, name = ref.face): string {
  const inst = asm.instances.find((i) => i.id === ref.instance);
  const part = asm.components.find((c) => c.id === inst?.component)?.part;
  const id = name.slice(0, name.indexOf('/'));
  const role = /\/(start|end|side)\b/.exec(name)?.[1];
  const feature = part?.features.find((f) => f.id === id)?.name;
  return feature ? `${feature} ${role ? ROLE[role] : 'face'}` : 'another face';
}

const want = (t: MateType) => (t === 'concentric' ? 'cylinder' : 'plane');

/** Lists broken mates with checked repairs. `meshOf` gives an instance's part mesh. */
export function fixAssembly(
  doc: SparrowDocument & { assembly: Assembly },
  meshOf: (instance: Id) => MeshData | undefined,
): MateProblem[] {
  const frames: Frames = (r) => {
    const m = meshOf(r.instance);
    return m ? faceFrame(m, r.face) : null;
  };
  const before = solveMates(doc.assembly, frames).status;
  const instName = (id: Id) => doc.assembly.instances.find((i) => i.id === id)?.name ?? 'a part';

  /** Runs commands on a copy and checks the mate holds and nothing new broke. */
  const holds = (mateId: Id, commands: Command[]): boolean => {
    let next: SparrowDocument;
    try {
      next = new CommandBus(doc).preview(commands);
    } catch {
      return false;
    }
    const asm = next.assembly!;
    const after = solveMates(asm, frames).status;
    if (asm.mates.some((m) => m.id === mateId) && after.get(mateId) !== 'ok') return false;
    for (const [id, s] of before)
      if (s === 'ok' && after.has(id) && after.get(id) !== 'ok') return false;
    return true;
  };

  const out: MateProblem[] = [];
  for (const m of doc.assembly.mates) {
    const status = before.get(m.id);
    if (!status || status === 'ok') continue;
    const tries: MateRepair[] = [];
    const update = (params: Extract<Command, { type: 'mate.update' }>['params']): Command[] => [
      { type: 'mate.update', id: m.id, params },
    ];
    let why: string;

    if (status === 'missing-face' || status === 'wrong-face') {
      const sides = (['a', 'b'] as const).filter((k) => {
        const f = frames(m[k]);
        return !f || f.kind !== want(m.type);
      });
      const side = sides[0] ?? 'b';
      const ref = m[side];
      const f = frames(ref);
      if (status === 'missing-face') {
        why = `The face it used on ${instName(ref.instance)} is gone. An edit to that part removed or renamed it.`;
      } else {
        const fa = frames(m.a);
        const fb = frames(m.b);
        why =
          m.type === 'concentric'
            ? `Concentric needs two round faces; the one on ${instName(ref.instance)} is ${f?.kind === 'plane' ? 'flat' : 'not round'} now.`
            : `${m.type[0]!.toUpperCase() + m.type.slice(1)} needs two flat faces; the one on ${instName(ref.instance)} isn't flat now.`;
        // Both faces agree on another kind of mate.
        if (fa?.kind === 'cylinder' && fb?.kind === 'cylinder')
          tries.push({ label: 'Make it concentric', commands: update({ type: 'concentric' }) });
        if (fa?.kind === 'plane' && fb?.kind === 'plane')
          tries.push({ label: 'Make it planar', commands: update({ type: 'planar' }) });
      }
      // Another face of the right kind on the same part, most alike first.
      for (const name of likelyFaces(meshOf(ref.instance), ref.face, want(m.type), frames, m, side))
        tries.push({
          label: `Use ${faceWords(doc.assembly, ref, name)}`,
          commands: update({ [side]: { instance: ref.instance, face: name } }),
        });
    } else {
      const others = doc.assembly.mates
        .filter(
          (o) =>
            o.id !== m.id &&
            [o.a.instance, o.b.instance].some((i) => i === m.a.instance || i === m.b.instance),
        )
        .map((o) => o.name);
      why = others.length
        ? `It can't hold together with ${others.join(', ')}.`
        : `It can't hold: ${instName(m.a.instance)} and ${instName(m.b.instance)} are both fixed.`;
      tries.push({
        label: m.flip ? 'Unflip it' : 'Flip it',
        commands: update({ flip: !m.flip || undefined }),
      });
      if (!TURN_ONLY.includes(m.type) && m.type !== 'concentric')
        tries.push({
          label: 'Only keep the faces parallel',
          commands: update({ type: 'parallel' }),
        });
      for (const ref of [m.b, m.a]) {
        const inst = doc.assembly.instances.find((i) => i.id === ref.instance);
        if (inst?.fixed)
          tries.push({
            label: `Free ${inst.name}`,
            commands: [{ type: 'instance.update', id: inst.id, params: { fixed: false } }],
          });
      }
    }
    // Deleting always works, so it comes last and only if nothing kinder does.
    const repairs = tries.filter((t) => holds(m.id, t.commands)).slice(0, 3);
    if (!repairs.length)
      repairs.push({ label: `Delete ${m.name}`, commands: [{ type: 'mate.remove', id: m.id }] });
    out.push({ mate: m.id, name: m.name, status, why, repairs });
  }
  return out;
}

/**
 * Faces of the wanted kind on a part, most like the lost one first: same
 * feature and role, then same feature, then the rest, nearest in shape to
 * the face on the other side of the mate.
 */
function likelyFaces(
  mesh: MeshData | undefined,
  lost: string,
  kind: 'plane' | 'cylinder',
  frames: Frames,
  m: Mate,
  side: 'a' | 'b',
): string[] {
  if (!mesh) return [];
  const feature = lost.slice(0, lost.indexOf('/') + 1);
  const role = /\/(start|end|side)\b/.exec(lost)?.[1];
  const other = frames(m[side === 'a' ? 'b' : 'a']);
  const scored: { name: string; score: number }[] = [];
  for (const name of mesh.faceNames) {
    if (name === lost) continue;
    const f = faceFrame(mesh, name);
    if (!f || f.kind !== kind) continue;
    let score = 0;
    if (feature && name.startsWith(feature)) score += 10;
    if (role && name.includes(`/${role}`)) score += 5;
    if (other?.kind === 'cylinder' && f.kind === 'cylinder')
      score -= Math.abs(other.radius - f.radius);
    scored.push({ name, score });
  }
  return scored
    .sort((x, y) => y.score - x.score)
    .slice(0, 6)
    .map((s) => s.name);
}
