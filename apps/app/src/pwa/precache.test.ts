import { describe, expect, it } from 'vitest';
import { cacheVersion, precacheList, serviceWorkerSource } from './precache';

describe('precache', () => {
  const files = [
    'index.html',
    'assets/index-abc.js',
    'assets/occt-wasm-1.wasm',
    'assets/inter-400.woff2',
    'assets/inter-400.woff',
    'assets/index-abc.js.map',
    'sw.js',
  ];

  it('keeps the app shell and drops what the app never loads', () => {
    expect(precacheList(files)).toEqual([
      './',
      'assets/index-abc.js',
      'assets/inter-400.woff2',
      'assets/occt-wasm-1.wasm',
      'index.html',
    ]);
  });

  it('gives each build its own cache name', () => {
    expect(cacheVersion(['a'])).toBe(cacheVersion(['a']));
    expect(cacheVersion(['a'])).not.toBe(cacheVersion(['b']));
  });

  it('writes a worker that only handles its own origin', () => {
    const src = serviceWorkerSource(files);
    expect(src).toContain('"assets/occt-wasm-1.wasm"');
    expect(src).toContain('self.location.origin');
    expect(() => new Function(src)).not.toThrow();
  });
});
