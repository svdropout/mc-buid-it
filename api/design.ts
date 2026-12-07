// Hosted (Vercel) version of the dev server's /api/design route.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleDesign } from '../server/designHandler.js';

export default function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  return handleDesign(process.env, req, res);
}
