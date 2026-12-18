import { strToU8, zipSync } from 'fflate';

/**
 * 3MF for 3D printing, made from the geometry service's STL so both services
 * share one tessellation. 3MF is a zip holding one XML mesh in millimetres;
 * unlike STL it shares vertices between triangles, which slicers check for
 * a closed (manifold) part.
 */

export const THREEMF_MIME = 'model/3mf';

export class ThreeMfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ThreeMfError';
  }
}

export interface IndexedMesh {
  /** xyz per vertex. */
  vertices: number[];
  /** Three vertex indices per triangle. */
  triangles: number[];
}

/** Reads binary or ASCII STL and joins vertices that sit at the same point. */
export function readStl(data: Uint8Array): IndexedMesh {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = data.byteLength >= 84 ? view.getUint32(80, true) : -1;
  const points: number[] = [];
  if (count >= 0 && data.byteLength === 84 + count * 50) {
    for (let t = 0; t < count; t++) {
      const at = 84 + t * 50 + 12; // skip the normal
      for (let k = 0; k < 9; k++) points.push(view.getFloat32(at + k * 4, true));
    }
  } else {
    const text = new TextDecoder().decode(data);
    if (!/^\s*solid/.test(text)) throw new ThreeMfError('The STL data could not be read.');
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
    for (let m = re.exec(text); m; m = re.exec(text)) points.push(+m[1]!, +m[2]!, +m[3]!);
    if (points.length % 9 || points.some((n) => !Number.isFinite(n)))
      throw new ThreeMfError('The STL data could not be read.');
  }

  const vertices: number[] = [];
  const triangles: number[] = [];
  const seen = new Map<string, number>();
  const corner = (i: number) => {
    const x = points[i]!;
    const y = points[i + 1]!;
    const z = points[i + 2]!;
    // STL repeats each shared corner with the same float bits, so an exact key joins them.
    const key = `${x},${y},${z}`;
    let v = seen.get(key);
    if (v === undefined) {
      v = vertices.length / 3;
      seen.set(key, v);
      vertices.push(x, y, z);
    }
    return v;
  };
  for (let i = 0; i < points.length; i += 9) {
    const a = corner(i);
    const b = corner(i + 3);
    const c = corner(i + 6);
    // Triangles squashed to a line or point add nothing and upset slicers.
    if (a !== b && b !== c && a !== c) triangles.push(a, b, c);
  }
  if (!triangles.length) throw new ThreeMfError('There is nothing to export.');
  return { vertices, triangles };
}

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const num = (n: number) => String(Math.round(n * 1e6) / 1e6);

/** Writes a mesh as a 3MF package with one object named after the part. */
export function write3mf(mesh: IndexedMesh, name: string): Uint8Array {
  return write3mfObjects([{ mesh, name }], name);
}

/**
 * Writes several meshes as one 3MF package, each its own object, placed on
 * the bed by an optional build transform (12 numbers, 3MF order).
 */
export function write3mfObjects(
  objects: readonly { mesh: IndexedMesh; name: string; transform?: readonly number[] }[],
  title: string,
): Uint8Array {
  const body = objects.map(({ mesh, name }, o) => {
    const v: string[] = [];
    for (let i = 0; i < mesh.vertices.length; i += 3)
      v.push(
        `<vertex x="${num(mesh.vertices[i]!)}" y="${num(mesh.vertices[i + 1]!)}" z="${num(mesh.vertices[i + 2]!)}"/>`,
      );
    const t: string[] = [];
    for (let i = 0; i < mesh.triangles.length; i += 3)
      t.push(
        `<triangle v1="${mesh.triangles[i]}" v2="${mesh.triangles[i + 1]}" v3="${mesh.triangles[i + 2]}"/>`,
      );
    return [
      `<object id="${o + 1}" type="model" name="${xml(name)}"><mesh>`,
      `<vertices>${v.join('')}</vertices>`,
      `<triangles>${t.join('')}</triangles>`,
      '</mesh></object>',
    ].join('\n');
  });
  const items = objects.map(({ transform }, o) =>
    transform
      ? `<item objectid="${o + 1}" transform="${transform.map(num).join(' ')}"/>`
      : `<item objectid="${o + 1}"/>`,
  );
  const model = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    `<metadata name="Title">${xml(title)}</metadata>`,
    '<metadata name="Application">SparrowCAD</metadata>',
    '<resources>',
    ...body,
    '</resources>',
    `<build>${items.join('')}</build>`,
    '</model>',
  ].join('\n');
  const types = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>',
    '</Types>',
  ].join('\n');
  const rels = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>',
    '</Relationships>',
  ].join('\n');
  return zipSync({
    '[Content_Types].xml': strToU8(types),
    '_rels/.rels': strToU8(rels),
    '3D/3dmodel.model': strToU8(model),
  });
}

/** STL bytes from the geometry service in, a 3MF package out. */
export function stlTo3mf(stl: Uint8Array, name: string): Uint8Array {
  return write3mf(readStl(stl), name);
}
