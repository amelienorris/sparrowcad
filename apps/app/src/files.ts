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

/** Downloads the document and returns the file name it was saved as. */
export function saveDocument(doc: SparrowDocument, history: HistoryEntry[]): string {
  const name = safeName(doc.name) + SPCAD_EXTENSION;
  download(writeSpcad(doc, history, 'sparrowcad-app'), name, 'application/zip');
  return name;
}

export function pickDocument(): Promise<ReturnType<typeof readSpcad> | null> {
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
