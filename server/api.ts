// All /api routes, used by both the Vite dev server (server/designer.ts) and the production
// server (server/main.ts).
//
// GET  /api/status, POST /api/design        Opus designer (designHandler.ts)
// GET  /api/auth/me                         ->  { enabled, user }
// POST /api/auth/signup | signin | signout | password
// /api/library...                           the account's library (library.ts)
//
// Without DATABASE_URL there are no accounts: /api/auth/me says enabled: false and the library
// routes answer 503. Hosted, designs then refuse to run (they need a signed-in user).

import type { IncomingMessage, ServerResponse } from 'node:http';
import { AuthError, changePassword, currentUser, signIn, signOut, signUp, type User } from './auth.js';
import { getDb, type Db } from './db.js';
import { DAILY_DESIGNS, handleDesign, handleStatus, UserError, type ServerEnv } from './designHandler.js';
import { getFile, LibraryError, listItems, markDeleted, MAX_FILE, putFile, putMeta } from './library.js';

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readRaw(req: IncomingMessage, limit: number): Promise<Buffer> {
  const len = Number(req.headers['content-length']);
  if (len > limit) throw new HttpError(413, 'That file is too large.');
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, 'That file is too large.');
    parts.push(chunk as Buffer);
  }
  return Buffer.concat(parts);
}

async function readJson(req: IncomingMessage, limit = 1024 * 1024): Promise<Record<string, unknown>> {
  try {
    const v = JSON.parse((await readRaw(req, limit)).toString('utf8')) as unknown;
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch (err) {
    if (err instanceof HttpError) throw err;
  }
  throw new HttpError(400, 'Bad request.');
}

/**
 * Requests that change something must come from this site. Browsers always send Origin on
 * those; together with the SameSite cookie this stops other sites acting as a signed-in user.
 */
function sameOrigin(req: IncomingMessage, behindProxy: boolean): boolean {
  const origin = req.headers.origin;
  if (!origin) return false;
  const host = (behindProxy ? req.headers['x-forwarded-host'] : undefined) ?? req.headers.host;
  try { return new URL(origin).host === host; } catch { return false; }
}

export function createApi(env: ServerEnv) {
  const behindProxy = !!env.hosted;
  const dbPromise = getDb(env.DATABASE_URL);
  dbPromise?.catch((err) => console.error('Database setup failed', err));

  const db = async (): Promise<Db> => {
    if (!dbPromise) throw new HttpError(503, 'Accounts aren\'t set up on this server.');
    try { return await dbPromise; } catch { throw new HttpError(503, 'The account database isn\'t reachable right now. Try again soon.'); }
  };
  const requireUser = async (d: Db, req: IncomingMessage): Promise<User> => {
    const user = await currentUser(d, req);
    if (!user) throw new HttpError(401, 'You\'re signed out. Sign in again.');
    return user;
  };

  /** Uses up one of the user's designs for today. */
  const designQuota = (req: IncomingMessage) => async () => {
    if (!dbPromise) {
      if (env.hosted) throw new UserError('Opus designs are turned off: accounts aren\'t set up on this server yet.');
      return undefined; // plain local use without accounts: no sign-in, no limit
    }
    const d = await db();
    const user = await currentUser(d, req);
    if (!user) throw new UserError('Sign in (top right) to use Opus designs.');
    const { rows } = await d.query<{ count: number }>(
      `insert into design_usage (user_id, day, count) values ($1, (now() at time zone 'utc')::date, 1)
       on conflict (user_id, day) do update set count = design_usage.count + 1 where design_usage.count < $2
       returning count`, [user.id, DAILY_DESIGNS]);
    if (!rows[0]) throw new UserError(`You've used all ${DAILY_DESIGNS} Opus designs for today. More are available after midnight UTC.`);
    return { used: rows[0].count, limit: DAILY_DESIGNS };
  };

  /** Handles the request if it's an /api route. Returns false otherwise. */
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname;
    if (!path.startsWith('/api/')) return false;
    const method = req.method ?? 'GET';

    try {
      if (method !== 'GET' && method !== 'HEAD' && !sameOrigin(req, behindProxy)) throw new HttpError(403, 'Requests must come from this site.');

      if (path === '/api/status') { handleStatus(env, res, !!dbPromise); return true; }
      if (path === '/api/design') {
        if (method !== 'POST') throw new HttpError(405, 'Use POST.');
        await handleDesign(env, req, res, designQuota(req));
        return true;
      }

      if (path === '/api/auth/me') {
        if (!dbPromise) { json(res, 200, { enabled: false, user: null }); return true; }
        json(res, 200, { enabled: true, user: await currentUser(await db(), req) });
        return true;
      }
      if (path.startsWith('/api/auth/')) {
        if (method !== 'POST') throw new HttpError(405, 'Use POST.');
        const d = await db();
        const action = path.slice('/api/auth/'.length);
        if (action === 'signup') { json(res, 200, { user: await signUp(d, req, res, await readJson(req), behindProxy) }); return true; }
        if (action === 'signin') { json(res, 200, { user: await signIn(d, req, res, await readJson(req), behindProxy) }); return true; }
        if (action === 'signout') { await signOut(d, req, res, behindProxy); json(res, 200, { ok: true }); return true; }
        if (action === 'password') {
          await changePassword(d, await requireUser(d, req), req, await readJson(req), behindProxy);
          json(res, 200, { ok: true });
          return true;
        }
        throw new HttpError(404, 'Not found.');
      }

      const lib = /^\/api\/library(?:\/([^/]+)(\/file)?)?$/.exec(path);
      if (lib) {
        const d = await db();
        const user = await requireUser(d, req);
        const [, id, file] = lib;
        if (!id && method === 'GET') { json(res, 200, await listItems(d, user, url.searchParams.get('after') ?? '')); return true; }
        if (id && file && method === 'PUT') { await putFile(d, user, id, await readRaw(req, MAX_FILE)); json(res, 200, { ok: true }); return true; }
        if (id && file && method === 'GET') {
          const data = await getFile(d, user, id);
          res.setHeader('content-type', 'application/zip');
          res.setHeader('cache-control', 'no-store');
          res.end(data);
          return true;
        }
        if (id && !file && method === 'PUT') { await putMeta(d, user, id, await readJson(req)); json(res, 200, { ok: true }); return true; }
        if (id && !file && method === 'DELETE') { await markDeleted(d, user, id, Number(url.searchParams.get('at'))); json(res, 200, { ok: true }); return true; }
        throw new HttpError(405, 'Not allowed.');
      }

      throw new HttpError(404, 'Not found.');
    } catch (err) {
      if (res.headersSent) { res.end(); return true; }
      if (err instanceof HttpError || err instanceof AuthError || err instanceof LibraryError) {
        json(res, err.status, { error: err.message });
      } else {
        console.error('API error', path, err);
        json(res, 500, { error: 'Something went wrong on the server. Try again.' });
      }
      return true;
    }
  };
}
