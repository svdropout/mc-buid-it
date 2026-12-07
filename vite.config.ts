import { defineConfig, loadEnv } from 'vite';
import { designerPlugin } from './server/designer';

export default defineConfig(({ mode }) => {
  // ANTHROPIC_API_KEY comes from .env.local and stays on the server (no VITE_ prefix).
  // VITE_SUPABASE_* are public and also reach the browser.
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [designerPlugin({
      ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY,
      VITE_SUPABASE_URL: env.VITE_SUPABASE_URL,
      VITE_SUPABASE_PUBLISHABLE_KEY: env.VITE_SUPABASE_PUBLISHABLE_KEY,
    })],
    worker: { format: 'es' },
    server: { port: 5178 },
    build: { chunkSizeWarningLimit: 1100 }, // three.js (~550 kB) + supabase-js (~200 kB)
  };
});
