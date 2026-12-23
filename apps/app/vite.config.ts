import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readdirSync } from 'node:fs';
import { serviceWorkerSource } from './src/pwa/precache.ts';

/** Writes sw.js for the browser app, listing every file this build produced. */
function serviceWorker(): Plugin {
  return {
    name: 'sparrowcad-service-worker',
    apply: 'build',
    // Run after Vite drops the empty JS chunks left by CSS-only imports, so sw.js
    // never lists a file that isn't in dist.
    enforce: 'post',
    generateBundle(_, bundle) {
      const publicFiles = readdirSync(new URL('./public', import.meta.url));
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: serviceWorkerSource([...Object.keys(bundle), ...publicFiles]),
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  // The desktop shell loads files from disk, so keep asset paths relative.
  base: './',
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['occt-wasm'] },
  build: { target: 'es2023', chunkSizeWarningLimit: 2000 },
});
