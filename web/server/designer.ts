// Dev-server routes: the Vite dev server answers /api/* with the same handlers as production.

import type { Plugin } from 'vite';
import { createApi } from './api.js';
import type { ServerEnv } from './designHandler.js';

export function designerPlugin(env: ServerEnv): Plugin {
  return {
    name: 'rusty-build-it-api',
    configureServer(server) {
      const api = createApi(env);
      server.middlewares.use((req, res, next) => {
        api(req, res).then((handled) => { if (!handled) next(); }, next);
      });
    },
  };
}
