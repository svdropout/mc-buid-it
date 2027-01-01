// Production server (Railway): serves the built site from dist/ and the /api routes.
//
//   npm run build && npm start
//
// Settings come from environment variables: SITE_PASSCODE, ANTHROPIC_API_KEY, DATABASE_URL, PORT.

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { createGzip } from 'node:zlib';
import { createApi } from './api.js';
import { createGate } from './gate.js';

const root = resolve(process.env.STATIC_DIR ?? 'dist');
const port = Number(process.env.PORT) || 8080;

const api = createApi({
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
  DATABASE_URL: process.env.DATABASE_URL,
  hosted: true,
});

// Visitors enter the site passcode first. The database URL is a secret that stays the same between
// deploys, so a deploy doesn't ask everyone for the passcode again.
const gate = createGate(process.env.SITE_PASSCODE, process.env.DATABASE_URL);

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
  '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8',
};
const COMPRESS = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt']);

async function serveStatic(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; res.end(); return; }
  let path: string;
  try { path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname); } catch { res.statusCode = 400; res.end(); return; }
  let file = normalize(join(root, path));
  if (file !== root && !file.startsWith(root + sep)) { res.statusCode = 404; res.end(); return; }
  let info = await stat(file).catch(() => null);
  if (info?.isDirectory()) { file = join(file, 'index.html'); info = await stat(file).catch(() => null); }
  if (!info?.isFile()) {
    // Unknown paths get the app (it reads everything else from the query string).
    if (extname(path)) { res.statusCode = 404; res.end('Not found'); return; }
    file = join(root, 'index.html');
    info = await stat(file).catch(() => null);
    if (!info) { res.statusCode = 500; res.end('The site hasn\'t been built (run npm run build).'); return; }
  }
  const ext = extname(file);
  res.setHeader('content-type', TYPES[ext] ?? 'application/octet-stream');
  // Vite puts a content hash in asset names, so those never change.
  res.setHeader('cache-control', file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
  const gzip = COMPRESS.has(ext) && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
  res.setHeader('vary', 'accept-encoding');
  if (gzip) res.setHeader('content-encoding', 'gzip'); else res.setHeader('content-length', info.size);
  if (req.method === 'HEAD') { res.end(); return; }
  const stream = createReadStream(file);
  stream.on('error', () => res.destroy());
  if (gzip) stream.pipe(createGzip()).pipe(res); else stream.pipe(res);
}

const server = createServer((req, res) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
  res.setHeader('x-frame-options', 'SAMEORIGIN');
  gate(req, res)
    .then(async (locked) => { if (!locked && !(await api(req, res))) await serveStatic(req, res); })
    .catch((err) => { console.error(err); if (!res.headersSent) res.statusCode = 500; res.end(); });
});
// Opus designs can take several minutes: don't let Node cut long requests off.
server.requestTimeout = 0;
server.headersTimeout = 60_000;
server.keepAliveTimeout = 65_000;
server.listen(port, () => console.log(`Rusty Build It listening on port ${port}${process.env.DATABASE_URL ? '' : ' (no DATABASE_URL: accounts are off)'}${process.env.SITE_PASSCODE?.trim() ? '' : ' (no SITE_PASSCODE: the site is locked)'}`));

const stop = () => server.close(() => process.exit(0));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
