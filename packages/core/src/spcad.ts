import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { HistoryEntry } from './bus.js';
import { DOCUMENT_SCHEMA, type SparrowDocument } from './model.js';

/**
 * The .spcad native file: a zip holding
 *   manifest.json   format name and versions
 *   document.json   the feature history (source of truth)
 *   history.jsonl   the command log, one JSON object per line
 * Geometry is never stored as the source of truth; a cache/ folder with
 * BREP and meshes for fast open can be added later without a format break.
 */

export const SPCAD_FORMAT = 'sparrowcad';
export const SPCAD_EXTENSION = '.spcad';
export const SPCAD_MIME = 'application/vnd.sparrowcad+zip';

export interface Manifest {
  format: typeof SPCAD_FORMAT;
  schema: number;
  app: string;
  savedAt: string;
}

export class SpcadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpcadError';
  }
}

export function writeSpcad(
  doc: SparrowDocument,
  history: HistoryEntry[] = [],
  app = 'sparrowcad',
): Uint8Array {
  const manifest: Manifest = {
    format: SPCAD_FORMAT,
    schema: doc.schema,
    app,
    savedAt: new Date().toISOString(),
  };
  return zipSync(
    {
      'manifest.json': strToU8(JSON.stringify(manifest, null, 2) + '\n'),
      'document.json': strToU8(JSON.stringify(doc, null, 2) + '\n'),
      'history.jsonl': strToU8(
        history.map((h) => JSON.stringify(h)).join('\n') + (history.length ? '\n' : ''),
      ),
    },
    { level: 6 },
  );
}

export function readSpcad(bytes: Uint8Array): {
  doc: SparrowDocument;
  history: HistoryEntry[];
  manifest: Manifest;
} {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new SpcadError('This is not a SparrowCAD file.');
  }
  const read = (name: string) => {
    const f = files[name];
    if (!f) throw new SpcadError(`The file is missing ${name}.`);
    return strFromU8(f);
  };
  const manifest = JSON.parse(read('manifest.json')) as Manifest;
  if (manifest.format !== SPCAD_FORMAT) throw new SpcadError('This is not a SparrowCAD file.');
  if (manifest.schema > DOCUMENT_SCHEMA)
    throw new SpcadError('This file was made by a newer SparrowCAD. Update to open it.');
  const doc = migrate(JSON.parse(read('document.json')));
  const history = (files['history.jsonl'] ? strFromU8(files['history.jsonl']) : '')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as HistoryEntry);
  return { doc, history, manifest };
}

/** Upgrades older documents to the current schema, one version at a time. */
export function migrate(raw: unknown): SparrowDocument {
  const doc = raw as SparrowDocument;
  if (typeof doc !== 'object' || doc === null || typeof doc.schema !== 'number')
    throw new SpcadError('The document inside this file is damaged.');
  // Schema 1 is the first; future migrations go here: if (doc.schema === 1) { ...; doc.schema = 2 }
  return doc;
}
