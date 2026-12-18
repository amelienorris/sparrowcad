import { checkClassPack, type ClassPack } from '@sparrowcad/core';
import { useCallback, useState } from 'react';
import { fromBase64Url, toBase64Url } from './share';

/**
 * Class links carry the pack in the URL fragment, like share links: nothing
 * is uploaded and there are no accounts. The joined class stays on this device.
 */
const PREFIX = '#class=';
const KEY = 'sparrowcad.class.v1';
export const CLASS_EXTENSION = '.spclass';

export function classLink(pack: ClassPack, base: string): string {
  return (
    base.replace(/#.*$/, '') + PREFIX + toBase64Url(new TextEncoder().encode(JSON.stringify(pack)))
  );
}

export const hasClassLink = (hash: string) => hash.startsWith(PREFIX);

/** The pack in a class link. Throws with a message to show if it is damaged. */
export function readClassLink(hash: string): ClassPack {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(fromBase64Url(hash.slice(PREFIX.length))));
  } catch {
    throw new Error('This class link is damaged. Ask your teacher for a new one.');
  }
  return checkClassPack(raw);
}

export function readClassFile(text: string): ClassPack {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('This class file is damaged. Ask your teacher for a new one.');
  }
  return checkClassPack(raw);
}

function load(): ClassPack | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? checkClassPack(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** The class this learner joined, if any. */
export function useJoinedClass() {
  const [pack, setPack] = useState<ClassPack | null>(load);
  const join = useCallback((p: ClassPack | null) => {
    try {
      if (p) localStorage.setItem(KEY, JSON.stringify(p));
      else localStorage.removeItem(KEY);
    } catch {
      // Lasts the session.
    }
    setPack(p);
  }, []);
  return [pack, join] as const;
}
