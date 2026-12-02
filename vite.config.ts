import { defineConfig } from 'vite';

export default defineConfig({
  worker: { format: 'es' },
  server: { port: 5178 },
  build: { chunkSizeWarningLimit: 800 }, // three.js alone is ~550 kB
});
