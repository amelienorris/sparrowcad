/**
 * Binary fields on text transports (stdio, the desktop bridge) travel as
 * { "$bytes": "<base64>", "type": "f32" | "u32" | "u8" }, little-endian.
 * decodeBinary turns them back into typed arrays. Works in browsers and Node.
 */
type Encoded = { $bytes: string; type: 'f32' | 'u32' | 'u8' };

const isEncoded = (x: unknown): x is Encoded =>
  typeof x === 'object' && x !== null && typeof (x as Encoded).$bytes === 'string';

function fromBase64(b64: string): ArrayBuffer {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}

/** Replaces every encoded binary field in a parsed message with a typed array. */
export function decodeBinary(value: unknown): unknown {
  if (isEncoded(value)) {
    const buf = fromBase64(value.$bytes);
    if (value.type === 'f32') return new Float32Array(buf);
    if (value.type === 'u32') return new Uint32Array(buf);
    return new Uint8Array(buf);
  }
  if (Array.isArray(value)) return value.map(decodeBinary);
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decodeBinary(v)]));
  return value;
}
