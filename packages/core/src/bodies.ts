import type { MeshData } from '@sparrowcad/protocol';
import type { PlaneId } from '@sparrowcad/protocol';
import { deleteBody, mirrorPart } from './factory.js';
import { activeFeatures, newId, type SparrowDocument } from './model.js';
import type { BodyInfo } from './rebuild.js';

/**
 * A copy of the part that keeps one body: the same history, then a Delete
 * body for each of the others. Features past the rollback bar are left out.
 */
export function bodyAsPart(
  doc: SparrowDocument,
  bodies: BodyInfo[],
  keep: string,
): SparrowDocument {
  const body = bodies.find((b) => b.id === keep);
  if (!body) throw new Error(`No body ${keep}`);
  const name = `${doc.name} ${body.name}`;
  const out: SparrowDocument = {
    ...structuredClone(doc),
    id: newId(),
    name,
    part: {
      id: newId(),
      name,
      features: structuredClone(activeFeatures(doc.part)),
      rollback: null,
    },
  };
  delete out.assembly;
  delete out.branches;
  for (const b of bodies) if (b.id !== keep) out.part.features.push(deleteBody(out, b.id));
  return out;
}

/**
 * The opposite-hand copy of the part as a new part: the same history, then a
 * Mirror part across `plane`. Features past the rollback bar are left out.
 */
export function mirroredPart(doc: SparrowDocument, plane: PlaneId = 'YZ'): SparrowDocument {
  const name = `${doc.name} mirrored`;
  const out: SparrowDocument = {
    ...structuredClone(doc),
    id: newId(),
    name,
    part: {
      id: newId(),
      name,
      features: structuredClone(activeFeatures(doc.part)),
      rollback: null,
    },
  };
  delete out.assembly;
  delete out.branches;
  out.part.features.push(mirrorPart(out, plane));
  return out;
}

/** The mesh without the named faces and the edges along them: hidden bodies. */
export function hideFaces(mesh: MeshData, hidden: ReadonlySet<string>): MeshData {
  if (!hidden.size) return mesh;
  const indices: number[] = [];
  const faceRanges: number[] = [];
  const faceNames: string[] = [];
  mesh.faceNames.forEach((n, i) => {
    if (hidden.has(n)) return;
    const first = mesh.faceRanges[i * 2]!;
    const count = mesh.faceRanges[i * 2 + 1]!;
    faceRanges.push(indices.length, count);
    faceNames.push(n);
    for (let k = 0; k < count; k++) indices.push(mesh.indices[first + k]!);
  });
  const edges: number[] = [];
  const edgeRanges: number[] = [];
  const edgeNames: string[] = [];
  mesh.edgeNames.forEach((n, i) => {
    if (n.split('|').some((f) => hidden.has(f))) return;
    const first = mesh.edgeRanges[i * 2]!;
    const count = mesh.edgeRanges[i * 2 + 1]!;
    edgeRanges.push(edges.length / 6, count);
    edgeNames.push(n);
    for (let k = first * 6; k < (first + count) * 6; k++) edges.push(mesh.edges[k]!);
  });
  return {
    ...mesh,
    indices: new Uint32Array(indices),
    faceRanges: new Uint32Array(faceRanges),
    faceNames,
    edges: new Float32Array(edges),
    edgeRanges: new Uint32Array(edgeRanges),
    edgeNames,
  };
}
