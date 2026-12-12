import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // The desktop shell loads files from disk, so keep asset paths relative.
  base: './',
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['occt-wasm'] },
  build: { target: 'es2023', chunkSizeWarningLimit: 2000 },
});
