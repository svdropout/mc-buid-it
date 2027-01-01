// The site passcode: one shared code every visitor enters before the server shows them anything.
// It keeps passers-by out; it isn't an account, and doesn't replace signing in.
//
// - SITE_PASSCODE holds the code. A hosted site without one stays locked for everyone.
// - Entering it sets a cookie that lasts until the browser closes, and 24 hours at most (some
//   browsers bring cookies back when they reopen your tabs).
// - The cookie is an expiry time signed with a key made from the passcode and a server secret, so
//   changing the passcode locks everyone out again, and a copied cookie can't be used to guess it.
// - Wrong codes are rate limited per IP address.
// - Only /api/status stays open, for the host's health check.

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { clientIp, isHttps, Limiter, readCookie } from './auth.js';

const COOKIE = 'mcb_gate';
const HOURS = 24;
const MAX_BODY = 4096;

/**
 * Makes the check that runs before everything else. It answers the request itself and returns
 * true when the visitor hasn't entered the passcode. `secret` should be the same after a restart,
 * or everyone has to enter it again.
 */
export function createGate(passcode: string | undefined, secret: string | undefined, now = Date.now) {
  const code = passcode?.trim() ?? '';
  const key = createHmac('sha256', secret || randomBytes(32)).update('mcb-gate:' + code).digest();
  const failed = new Limiter(20, 15 * 60_000);
  const sign = (expires: string) => createHmac('sha256', key).update(expires).digest('base64url');

  const unlocked = (req: IncomingMessage): boolean => {
    let value: string | null = null;
    try { value = readCookie(req, COOKIE); } catch { /* a malformed cookie */ }
    const [expires = '', mac = ''] = (value ?? '').split('.');
    return /^\d{1,15}$/.test(expires) && same(mac, sign(expires)) && Number(expires) > now();
  };

  return async function gate(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/api/status') return false;
    const isApi = url.pathname.startsWith('/api/');
    const entering = !isApi && req.method === 'POST';
    if (code && !entering && unlocked(req)) return false;

    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-robots-tag', 'noindex');
    if (isApi) {
      // Not 401: that means "signed out of your account" to the app.
      res.statusCode = 403;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ error: 'The site needs its passcode again. Open it in a new tab and enter the passcode, then try again here.' }));
      return true;
    }
    if (!code) return page(req, res, 503, '');
    if (!entering) return page(req, res, 401, '');

    const ip = clientIp(req, true);
    if (failed.blocked(ip)) return page(req, res, 429, 'Too many wrong passcodes. Wait 15 minutes and try again.');
    const given = new URLSearchParams(await readBody(req)).get('passcode')?.trim() ?? '';
    if (!same(given, code)) {
      failed.hit(ip);
      return page(req, res, 401, given ? 'That passcode isn\'t right.' : 'Enter the passcode.');
    }
    const expires = String(now() + HOURS * 3600_000);
    // No Max-Age: the browser drops it when it closes.
    res.setHeader('set-cookie', `${COOKIE}=${expires}.${sign(expires)}; Path=/; HttpOnly; SameSite=Lax${isHttps(req, true) ? '; Secure' : ''}`);
    res.statusCode = 303;
    res.setHeader('location', '/' + url.search); // the app only uses "/", so nothing else is worth keeping
    res.end();
    return true;
  };
}

/** Compares without giving away how much matched. */
function same(a: string, b: string): boolean {
  const hash = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(hash(a), hash(b));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) return '';
    parts.push(chunk as Buffer);
  }
  return Buffer.concat(parts).toString('utf8');
}

/** The passcode page (or, with 503, a note that the site has no passcode yet). Uses nothing but itself. */
function page(req: IncomingMessage, res: ServerResponse, status: number, error: string): true {
  res.statusCode = status;
  res.setHeader('content-type', 'text/html; charset=utf-8');
  const body = status === 503
    ? '<p>This site isn\'t open yet. Its owner needs to set a passcode (<code>SITE_PASSCODE</code>) on the server.</p>'
    : `<p>Enter the passcode to continue.</p>
      <form method="post">
        <input type="password" name="passcode" aria-label="Passcode" maxlength="200" autocomplete="off" autocapitalize="off" spellcheck="false" autofocus required${error ? ' aria-describedby="error"' : ''} />
        <button>Continue</button>
      </form>
      ${error ? `<p class="error" id="error" role="alert">${error}</p>` : ''}`;
  const notice = 'NOT AN OFFICIAL MINECRAFT SERVICE. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.';
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>Rusty Build It</title>
    <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><rect width='16' height='16' fill='%236aa84f'/><rect y='10' width='16' height='6' fill='%238b5e3c'/></svg>" />
    <style>
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #111318; color: #e6e8ee; font: 15px/1.5 system-ui, sans-serif; }
      main { box-sizing: border-box; width: min(360px, 100vw - 32px); padding: 24px; background: #1a1d24; border: 1px solid #2d3240; border-radius: 10px; }
      h1 { margin: 0; font-size: 20px; }
      p { margin: 8px 0 16px; color: #a9afbd; }
      form { display: flex; gap: 8px; }
      input, button { font: inherit; padding: 8px 12px; border-radius: 6px; border: 1px solid #2d3240; }
      input { flex: 1; min-width: 0; background: #111318; color: inherit; }
      button { background: #6aa84f; border-color: #6aa84f; color: #0d1209; font-weight: 600; cursor: pointer; }
      :focus-visible { outline: 2px solid #e6e8ee; outline-offset: 2px; }
      .notice { margin: 20px 0 0; font-size: 12px; }
      .error { margin: 12px 0 0; color: #f0a0a0; }
    </style>
  </head>
  <body><main><h1>Rusty Build It</h1>${body}<p class="notice">${notice}</p></main></body>
</html>
`;
  res.end(req.method === 'HEAD' ? undefined : html);
  return true;
}
