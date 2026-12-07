// Hosted (Vercel) version of the dev server's /api/status route.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleStatus } from '../server/designHandler.js';

export default function handler(_req: IncomingMessage, res: ServerResponse): void {
  handleStatus(process.env, res);
}
