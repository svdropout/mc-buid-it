// Email + password accounts with server-side sessions.
//
// - Passwords are hashed with scrypt (Node's built-in crypto) and a random salt per user.
// - Signing in creates a random session token. The browser keeps it in an HttpOnly cookie (so
//   page scripts can't read it); the database only stores its SHA-256 hash.
// - Failed sign-ins and new accounts are rate limited per IP address and per email address.
// - Requests that change anything must come from this site (Origin check in api.ts), and the
//   cookie is SameSite=Lax, so other sites can't act as a signed-in user.

import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Db } from './db.js';

export interface User { id: string; email: string }

const COOKIE = 'mcb_session';
const SESSION_DAYS = 60;
const RENEW_WHEN_DAYS_LEFT = 30;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 200;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

const scrypt = (pw: string, salt: Buffer, keylen: number, opts: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => scryptCb(pw, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))));

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024 });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function checkPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const key = await scrypt(pw, Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
  return timingSafeEqual(key, expected);
}

// Compared against when the email doesn't exist, so a wrong email takes as long as a wrong password.
const dummyHash = hashPassword(randomBytes(16).toString('hex'));

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

// ---- Rate limiting (in memory; fine for one server) ----------------------------------------

export class Limiter {
  private hits = new Map<string, number[]>();
  constructor(private max: number, private windowMs: number) {}
  /** True if `key` is over the limit (doesn't count this attempt). */
  blocked(key: string): boolean {
    const now = Date.now();
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    this.hits.set(key, list);
    return list.length >= this.max;
  }
  hit(key: string): void {
    const list = this.hits.get(key) ?? [];
    list.push(Date.now());
    this.hits.set(key, list);
    if (this.hits.size > 50_000) this.hits.clear(); // keep memory bounded
  }
}

const failedByEmail = new Limiter(10, 15 * 60_000);
const failedByIp = new Limiter(30, 15 * 60_000);
const signupsByIp = new Limiter(10, 60 * 60_000);

export function clientIp(req: IncomingMessage, behindProxy: boolean): string {
  // Railway's proxy puts the real address first in X-Forwarded-For.
  const fwd = behindProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '';
  return fwd || req.socket.remoteAddress || 'unknown';
}

// ---- Cookies --------------------------------------------------------------------------------

export function readCookie(req: IncomingMessage, name: string): string | null {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export function isHttps(req: IncomingMessage, behindProxy: boolean): boolean {
  return behindProxy ? req.headers['x-forwarded-proto'] === 'https' : false;
}

function setSessionCookie(req: IncomingMessage, res: ServerResponse, token: string, behindProxy: boolean): void {
  const secure = isHttps(req, behindProxy) ? '; Secure' : '';
  res.setHeader('set-cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`);
}

function clearSessionCookie(req: IncomingMessage, res: ServerResponse, behindProxy: boolean): void {
  const secure = isHttps(req, behindProxy) ? '; Secure' : '';
  res.setHeader('set-cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
}

// ---- Sessions -------------------------------------------------------------------------------

/** The signed-in user for this request, or null. Renews sessions that are getting old. */
export async function currentUser(db: Db, req: IncomingMessage): Promise<User | null> {
  const token = readCookie(req, COOKIE);
  if (!token || token.length > 100) return null;
  const { rows } = await db.query<{ id: string; email: string; expires: Date }>(
    `select u.id, u.email, s.expires from sessions s join users u on u.id = s.user_id
     where s.token_hash = $1 and s.expires > now()`, [sha256(token)]);
  const row = rows[0];
  if (!row) return null;
  if (row.expires.getTime() - Date.now() < RENEW_WHEN_DAYS_LEFT * 86400_000) {
    await db.query(`update sessions set expires = now() + make_interval(days => $2) where token_hash = $1`, [sha256(token), SESSION_DAYS]);
  }
  return { id: row.id, email: row.email };
}

async function startSession(db: Db, req: IncomingMessage, res: ServerResponse, userId: string, behindProxy: boolean): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  await db.query(`insert into sessions (token_hash, user_id, expires) values ($1, $2, now() + make_interval(days => $3))`,
    [sha256(token), userId, SESSION_DAYS]);
  // Tidy up this user's expired sessions now and then.
  await db.query(`delete from sessions where user_id = $1 and expires < now()`, [userId]);
  setSessionCookie(req, res, token, behindProxy);
}

// ---- Handlers -------------------------------------------------------------------------------

export class AuthError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function cleanEmail(v: unknown): string {
  const email = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AuthError(400, 'That email address doesn\'t look right.');
  return email;
}

function cleanPassword(v: unknown, isNew: boolean): string {
  const pw = typeof v === 'string' ? v : '';
  if (!pw) throw new AuthError(400, 'Enter your password.');
  if (pw.length > PASSWORD_MAX) throw new AuthError(400, `Passwords can be at most ${PASSWORD_MAX} characters.`);
  if (isNew && pw.length < PASSWORD_MIN) throw new AuthError(400, `Use at least ${PASSWORD_MIN} characters for your password.`);
  return pw;
}

export async function signUp(db: Db, req: IncomingMessage, res: ServerResponse, body: Record<string, unknown>, behindProxy: boolean): Promise<User> {
  const ip = clientIp(req, behindProxy);
  if (signupsByIp.blocked(ip)) throw new AuthError(429, 'Too many new accounts from here. Try again in an hour.');
  const email = cleanEmail(body.email);
  const pw = cleanPassword(body.password, true);
  signupsByIp.hit(ip);
  const hash = await hashPassword(pw);
  const { rows } = await db.query<{ id: string }>(
    `insert into users (email, password_hash) values ($1, $2) on conflict (email) do nothing returning id`, [email, hash]);
  if (!rows[0]) throw new AuthError(409, 'There\'s already an account with that email. Sign in instead.');
  await startSession(db, req, res, rows[0].id, behindProxy);
  return { id: rows[0].id, email };
}

export async function signIn(db: Db, req: IncomingMessage, res: ServerResponse, body: Record<string, unknown>, behindProxy: boolean): Promise<User> {
  const ip = clientIp(req, behindProxy);
  const email = cleanEmail(body.email);
  const pw = cleanPassword(body.password, false);
  if (failedByIp.blocked(ip) || failedByEmail.blocked(email)) {
    throw new AuthError(429, 'Too many wrong passwords. Wait 15 minutes and try again.');
  }
  const { rows } = await db.query<{ id: string; password_hash: string }>(`select id, password_hash from users where email = $1`, [email]);
  const ok = await checkPassword(pw, rows[0]?.password_hash ?? await dummyHash);
  if (!rows[0] || !ok) {
    failedByIp.hit(ip);
    failedByEmail.hit(email);
    throw new AuthError(401, 'That email and password don\'t match an account.');
  }
  await startSession(db, req, res, rows[0].id, behindProxy);
  return { id: rows[0].id, email };
}

export async function signOut(db: Db, req: IncomingMessage, res: ServerResponse, behindProxy: boolean): Promise<void> {
  const token = readCookie(req, COOKIE);
  if (token) await db.query(`delete from sessions where token_hash = $1`, [sha256(token)]);
  clearSessionCookie(req, res, behindProxy);
}

/** Changes the password and signs out every other session. */
export async function changePassword(db: Db, user: User, req: IncomingMessage, body: Record<string, unknown>, behindProxy: boolean): Promise<void> {
  const ip = clientIp(req, behindProxy);
  if (failedByIp.blocked(ip) || failedByEmail.blocked(user.email)) throw new AuthError(429, 'Too many wrong passwords. Wait 15 minutes and try again.');
  const current = cleanPassword(body.current, false);
  const next = cleanPassword(body.password, true);
  const { rows } = await db.query<{ password_hash: string }>(`select password_hash from users where id = $1`, [user.id]);
  if (!rows[0] || !(await checkPassword(current, rows[0].password_hash))) {
    failedByIp.hit(ip);
    failedByEmail.hit(user.email);
    throw new AuthError(401, 'Your current password isn\'t right.');
  }
  await db.query(`update users set password_hash = $2 where id = $1`, [user.id, await hashPassword(next)]);
  const token = readCookie(req, COOKIE);
  await db.query(`delete from sessions where user_id = $1 and token_hash <> $2`, [user.id, sha256(token ?? '')]);
}
