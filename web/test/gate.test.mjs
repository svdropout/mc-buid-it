import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import { createGate } from '../server/gate.ts';

const open = [];
after(() => open.forEach((s) => s.close()));

/** A server that says "in" to anyone the gate lets through. */
async function site(passcode, { secret = 'db', now } = {}) {
  const gate = createGate(passcode, secret, now);
  const server = createServer(async (req, res) => { if (!(await gate(req, res))) res.end('in'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  open.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (path = '/', headers = {}, init = {}) => fetch(base + path, { redirect: 'manual', headers, ...init });
  const enter = (code, path = '/', headers = {}) => get(path, headers, { method: 'POST', body: new URLSearchParams({ passcode: code }) });
  return { get, enter };
}
const cookieOf = (res) => res.headers.get('set-cookie')?.split(';')[0];

test('everything is locked except the health check', async () => {
  const s = await site('open sesame');
  for (const path of ['/', '/?world=x', '/assets/index.js', '/anything']) {
    const r = await s.get(path);
    assert.equal(r.status, 401);
    assert.match(await r.text(), /Enter the passcode/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  }
  for (const [path, method] of [['/api/auth/me', 'GET'], ['/api/auth/signup', 'POST'], ['/api/design', 'POST'], ['/api/library', 'GET']]) {
    const r = await s.get(path, {}, { method });
    assert.equal(r.status, 403);
    assert.match((await r.json()).error, /passcode/);
  }
  assert.equal(await (await s.get('/api/status')).text(), 'in');
});

test('the passcode lets you in until the browser closes', async () => {
  const s = await site(' open sesame ');
  const r = await s.enter('open sesame', '/?a=1', { 'x-forwarded-proto': 'https' });
  assert.deepEqual([r.status, r.headers.get('location')], [303, '/?a=1']);
  const set = r.headers.get('set-cookie');
  assert.match(set, /; HttpOnly; SameSite=Lax; Secure$/);
  assert.doesNotMatch(set, /Max-Age|Expires|sesame/i);
  for (const path of ['/', '/api/library', '/assets/index.js']) assert.equal(await (await s.get(path, { cookie: `other=%; ${cookieOf(r)}` })).text(), 'in');
});

test('never redirects to another site', async () => {
  const s = await site('x');
  assert.equal((await s.enter('x', '//evil.example/a?b')).headers.get('location'), '/?b');
});

test('wrong passcodes and made-up cookies don\'t work', async () => {
  const s = await site('right');
  const r = await s.enter('wrong');
  assert.equal(r.status, 401);
  assert.match(await r.text(), /isn't right/);
  assert.equal(cookieOf(r), undefined);
  assert.equal((await s.enter('x'.repeat(5000))).status, 401);
  const good = cookieOf(await s.enter('right')), [, mac] = good.split('.');
  for (const c of ['mcb_gate=', 'mcb_gate=9999999999999', 'mcb_gate=9999999999999.abc', `mcb_gate=9999999999999.${mac}`, 'mcb_gate=%']) {
    assert.equal((await s.get('/', { cookie: c })).status, 401, c);
  }
});

test('it lasts 24 hours at most', async () => {
  let t = 1e12;
  const s = await site('x', { now: () => t });
  const cookie = cookieOf(await s.enter('x'));
  t += 23 * 3600_000;
  assert.equal((await s.get('/', { cookie })).status, 200);
  t += 2 * 3600_000;
  assert.equal((await s.get('/', { cookie })).status, 401);
});

test('a restart keeps you in; a new passcode doesn\'t', async () => {
  const cookie = cookieOf(await (await site('one')).enter('one'));
  assert.equal((await (await site('one')).get('/', { cookie })).status, 200);
  assert.equal((await (await site('two')).get('/', { cookie })).status, 401);
});

test('too many wrong passcodes are stopped, per address', async () => {
  const s = await site('right');
  const from = (ip) => ({ 'x-forwarded-for': ip });
  for (let i = 0; i < 20; i++) assert.equal((await s.enter('no', '/', from('1.1.1.1'))).status, 401);
  assert.equal((await s.enter('right', '/', from('1.1.1.1'))).status, 429);
  assert.equal((await s.enter('right', '/', from('2.2.2.2'))).status, 303);
});

test('without a passcode the site stays locked', async () => {
  for (const none of [undefined, '', '  ']) {
    const s = await site(none);
    const r = await s.get('/');
    assert.equal(r.status, 503);
    assert.match(await r.text(), /SITE_PASSCODE/);
    assert.equal((await s.enter('')).status, 503);
    assert.equal((await s.get('/api/library')).status, 403);
    assert.equal((await s.get('/api/status')).status, 200);
  }
});
