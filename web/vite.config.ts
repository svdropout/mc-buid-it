import { defineConfig, loadEnv } from 'vite';
import { fileURLToPath } from 'node:url';
import { designerPlugin } from './server/designer.js';

export default defineConfig(({ mode, isSsrBuild }) => {
  // Settings come from .env.local at the top of the repo or the environment (e.g. `railway run npm run dev`).
  // ANTHROPIC_API_KEY and the database URL stay on the server (no VITE_ prefix).
  const envDir = fileURLToPath(new URL('..', import.meta.url));
  const env = loadEnv(mode, envDir, '');
  return {
    plugins: [designerPlugin({
      ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY,
      // Railway's internal DATABASE_URL only works inside Railway; locally use the public one.
      DATABASE_URL: env.DATABASE_PUBLIC_URL || env.DATABASE_URL,
    })],
    envDir,
    worker: { format: 'es' },
    server: { port: 5178 },
    build: isSsrBuild
      // `vite build --ssr server/main.ts`: the production server, with node_modules left external.
      ? { outDir: 'build-server', copyPublicDir: false, emptyOutDir: true }
      : { chunkSizeWarningLimit: 800 },
  };
});
