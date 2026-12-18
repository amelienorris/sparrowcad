import { readSpcad, writeSpcad, type SparrowDocument } from '@sparrowcad/core';

/**
 * Share links carry the whole part in the URL fragment, which browsers never
 * send to the server. Nothing is uploaded: whoever opens the link gets the
 * part from the link itself. The command log is left out to keep links short.
 */
const PREFIX = '#part=';

export function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** A link to this app that opens `doc`. `base` is the app's address without a fragment. */
export function shareLink(doc: SparrowDocument, base: string): string {
  return base.replace(/#.*$/, '') + PREFIX + toBase64Url(writeSpcad(doc, [], 'sparrowcad-share'));
}

export const hasSharedPart = (hash: string) => hash.startsWith(PREFIX);

/** The part in a share link's fragment. Throws if the link is damaged. */
export function readSharedPart(hash: string): SparrowDocument {
  try {
    return readSpcad(fromBase64Url(hash.slice(PREFIX.length))).doc;
  } catch (e) {
    if (e instanceof Error && e.message.includes('newer'))
      throw new Error('This part was made by a newer SparrowCAD. Update to open it.');
    throw new Error('This share link is damaged. Ask for a new one.');
  }
}

/** The desktop shell has no web address to share. */
export const canShare = () => typeof window !== 'undefined' && !('__TAURI_INTERNALS__' in window);
