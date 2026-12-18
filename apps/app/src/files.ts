import {
  SPCAD_EXTENSION,
  readSpcad,
  writeSpcad,
  type HistoryEntry,
  type SparrowDocument,
} from '@sparrowcad/core';

/** Browser file handling. The desktop shell will swap in native dialogs. */
export function download(data: Uint8Array | string, filename: string, mime: string) {
  const blob = new Blob([data as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function safeName(name: string) {
  return name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'part';
}

// The File System Access API (Chromium browsers). Typed here because the DOM
// lib does not ship it yet. Elsewhere we fall back to downloads and <input>.
interface Writable {
  write(data: BlobPart): Promise<void>;
  close(): Promise<void>;
}
export interface FileHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<Writable>;
}
type PickerTypes = { description: string; accept: Record<string, string[]> }[];
interface Pickers {
  showSaveFilePicker?: (o: { suggestedName: string; types: PickerTypes }) => Promise<FileHandle>;
  showOpenFilePicker?: (o: { types: PickerTypes }) => Promise<FileHandle[]>;
}
const pickers = globalThis as unknown as Pickers;
const SPCAD_TYPES: PickerTypes = [
  { description: 'SparrowCAD part', accept: { 'application/zip': [SPCAD_EXTENSION] } },
];
const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

async function writeTo(handle: FileHandle, data: Uint8Array | string) {
  const w = await handle.createWritable();
  await w.write(data as BlobPart);
  await w.close();
}

/**
 * Saves a file where the person chooses, or to `handle` when given. Returns
 * the handle and name, or null if they cancelled. Without the API, downloads.
 */
export async function saveFile(
  data: Uint8Array | string,
  suggested: string,
  mime: string,
  types: PickerTypes,
  handle: FileHandle | null = null,
): Promise<{ handle: FileHandle | null; name: string } | null> {
  if (!pickers.showSaveFilePicker) {
    download(data, suggested, mime);
    return { handle: null, name: suggested };
  }
  try {
    const h = handle ?? (await pickers.showSaveFilePicker({ suggestedName: suggested, types }));
    await writeTo(h, data);
    return { handle: h, name: h.name };
  } catch (e) {
    if (isAbort(e)) return null;
    throw e;
  }
}

/**
 * Saves the document. With a handle from an earlier save or open it writes
 * straight back; otherwise it asks where. Null means cancelled.
 */
export function saveDocument(
  doc: SparrowDocument,
  history: HistoryEntry[],
  handle: FileHandle | null,
) {
  return saveFile(
    writeSpcad(doc, history, 'sparrowcad-app'),
    safeName(doc.name) + SPCAD_EXTENSION,
    'application/zip',
    SPCAD_TYPES,
    handle,
  );
}

export const EXPORT_TYPES = {
  step: [{ description: 'STEP model', accept: { 'model/step': ['.step', '.stp'] } }],
  stl: [{ description: 'STL mesh', accept: { 'model/stl': ['.stl'] } }],
  '3mf': [{ description: '3MF model', accept: { 'model/3mf': ['.3mf'] } }],
  pdf: [{ description: 'PDF drawing', accept: { 'application/pdf': ['.pdf'] } }],
  dxf: [{ description: 'DXF drawing', accept: { 'image/vnd.dxf': ['.dxf'] } }],
  svg: [{ description: 'SVG drawing', accept: { 'image/svg+xml': ['.svg'] } }],
  spclass: [{ description: 'SparrowCAD class', accept: { 'application/json': ['.spclass'] } }],
  csv: [{ description: 'Spreadsheet', accept: { 'text/csv': ['.csv'] } }],
  zip: [{ description: 'Zip file', accept: { 'application/zip': ['.zip'] } }],
  gcode: [{ description: 'G-code', accept: { 'text/x.gcode': ['.gcode', '.nc'] } }],
} satisfies Record<string, PickerTypes>;

/** Opens a part. Returns its handle too where the browser gives one, so Save writes back. */
export async function pickDocument(): Promise<
  (ReturnType<typeof readSpcad> & { handle: FileHandle | null }) | null
> {
  if (pickers.showOpenFilePicker) {
    let h: FileHandle | undefined;
    try {
      [h] = await pickers.showOpenFilePicker({ types: SPCAD_TYPES });
    } catch (e) {
      if (isAbort(e)) return null;
      throw e;
    }
    if (!h) return null;
    const file = await h.getFile();
    return { ...readSpcad(new Uint8Array(await file.arrayBuffer())), handle: h };
  }
  const r = await pickWithInput();
  return r && { ...r, handle: null };
}

function pickWithInput(): Promise<ReturnType<typeof readSpcad> | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = SPCAD_EXTENSION;
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      try {
        resolve(readSpcad(new Uint8Array(await file.arrayBuffer())));
      } catch (e) {
        reject(e);
      }
    };
    input.click();
  });
}

/** Asks for one file of the given type. Null if they cancelled. */
export async function pickFile(types: PickerTypes): Promise<File | null> {
  if (pickers.showOpenFilePicker) {
    try {
      const [h] = await pickers.showOpenFilePicker({ types });
      return h ? await h.getFile() : null;
    } catch (e) {
      if (isAbort(e)) return null;
      throw e;
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = types.flatMap((t) => Object.values(t.accept).flat()).join(',');
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}
