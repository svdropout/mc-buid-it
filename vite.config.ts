import { defineConfig, loadEnv } from 'vite';
import { designerPlugin } from './server/designer';

export default defineConfig(({ mode }) => {
  // ANTHROPIC_API_KEY comes from .env.local (never sent to the browser: no VITE_ prefix).
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [designerPlugin(env.ANTHROPIC_API_KEY)],
    worker: { format: 'es' },
    server: { port: 5178 },
    build: { chunkSizeWarningLimit: 800 }, // three.js alone is ~550 kB
  };
});
