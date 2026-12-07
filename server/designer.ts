// Dev-server routes for the Opus designer. The hosted site uses the same handlers from api/.

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { handleDesign, handleStatus, type ServerEnv } from './designHandler';

export function designerPlugin(env: ServerEnv): Plugin {
  return {
    name: 'mc-buildit-designer',
    configureServer(server) {
      server.middlewares.use('/api/status', (_req: IncomingMessage, res: ServerResponse) => handleStatus(env, res));
      server.middlewares.use('/api/design', (req: IncomingMessage, res: ServerResponse) => { void handleDesign(env, req, res); });
    },
  };
}
