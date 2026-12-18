import { FeaError, type FeaInput, type FeaResult } from '@sparrowcad/core';

/** Solves in a worker; rejects with FeaError. A new run stops the last one. */
let current: Worker | null = null;
export function runFea(input: FeaInput): Promise<FeaResult> {
  current?.terminate();
  const w = new Worker(new URL('./fea.worker.ts', import.meta.url), { type: 'module' });
  current = w;
  return new Promise((resolve, reject) => {
    w.onmessage = (
      e: MessageEvent<{ ok?: FeaResult; error?: { message: string; hint: string } }>,
    ) => {
      w.terminate();
      if (current === w) current = null;
      if (e.data.ok) resolve(e.data.ok);
      else reject(new FeaError(e.data.error!.message, e.data.error!.hint));
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new FeaError('The strength check stopped.', e.message || 'Try again.'));
    };
    w.postMessage(input);
  });
}

export function cancelFea() {
  current?.terminate();
  current = null;
}

/** Blue (low) to red (at `top`), per vertex. */
export function stressColors(stress: Float32Array, top: number): Float32Array {
  const out = new Float32Array(stress.length * 3);
  const stops: [number, number, number][] = [
    [0.23, 0.42, 0.86],
    [0.2, 0.75, 0.6],
    [0.95, 0.8, 0.25],
    [0.86, 0.24, 0.2],
  ];
  for (let i = 0; i < stress.length; i++) {
    const t = Math.min(1, stress[i]! / top) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(t));
    const f = t - k;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = stops[k]![c]! * (1 - f) + stops[k + 1]![c]! * f;
  }
  return out;
}
