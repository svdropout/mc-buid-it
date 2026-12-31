// One design request against a stand-in for the Anthropic API: what's sent, and how problems end.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import { design, validRequest } from '../server/designHandler.ts';

const req = { prompt: 'a hut', w: 5, d: 5, h: 5, terrain: Array(25).fill(-1), ground: ['dirt'], contents: ['air 100%'], shape: '', facing: 'south', dimension: 'overworld' };
const plan = JSON.stringify({ title: 'Hut', description: 'A hut.', operations: [{ kind: 'fill', x1: 0, y1: 0, z1: 0, x2: 4, y2: 0, z2: 4, block: 'minecraft:stone' }] });
const sse = (e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
const start = sse({ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
const reply = (text, stop) => start
  + sse({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  + sse({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })
  + sse({ type: 'content_block_stop', index: 0 })
  + sse({ type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 20 } })
  + sse({ type: 'message_stop' });

/** Runs one design against a server that answers with handler(res). */
async function run(handler, limits, signal = new AbortController().signal, ask = req) {
  const seen = { calls: 0, closed: false, body: null };
  const server = createServer(async (rq, res) => {
    seen.calls++;
    let body = '';
    for await (const c of rq) body += c;
    seen.body = JSON.parse(body);
    res.on('close', () => { seen.closed = true; });
    handler(res);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const client = new Anthropic({ apiKey: 'test-not-a-real-key', baseURL: `http://127.0.0.1:${server.address().port}` });
  const started = Date.now();
  try {
    return { seen, result: await design(client, 'SYSTEM', ask, signal, () => {}, limits), ms: Date.now() - started };
  } catch (error) {
    await new Promise((ok) => setTimeout(ok, 50));
    return { seen, error, ms: Date.now() - started };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
const stream = (res) => res.writeHead(200, { 'content-type': 'text/event-stream' });

test('a design comes back, asked for with medium effort and room to think', async () => {
  const { seen, result } = await run((res) => { stream(res); res.end(reply(plan, 'end_turn')); });
  assert.equal(result.design.title, 'Hut');
  assert.deepEqual(result.usage, { input: 10, output: 20 });
  assert.equal(seen.body.max_tokens, 128000);
  assert.equal(seen.body.output_config.effort, 'medium');
  assert.equal(seen.body.output_config.format.type, 'json_schema');
  assert.ok(seen.body.output_config.format.schema.properties.operations);
});

test('a cut-off design says it was too long', async () => {
  const { error } = await run((res) => { stream(res); res.end(reply(plan.slice(0, 60), 'max_tokens')); });
  assert.match(error.message, /too long and got cut off/);
});

test('no answer, or an answer that goes quiet, is stopped', async () => {
  const limits = { silentMs: 400, totalMs: 5000 };
  for (const handler of [() => {}, (res) => { stream(res); res.write(start); }]) {
    const { error, seen, ms } = await run(handler, limits);
    assert.match(error.message, /stopped responding/);
    assert.ok(ms < 2000, `took ${ms} ms`);
    assert.equal(seen.calls, 1);
    assert.ok(seen.closed, 'the request to Claude should be closed');
  }
});

test('keep-alives count as data, up to the total limit', async () => {
  let timer;
  const { error, ms } = await run((res) => {
    stream(res); res.write(start);
    timer = setInterval(() => res.write(sse({ type: 'ping' })), 100);
  }, { silentMs: 500, totalMs: 1500 });
  clearInterval(timer);
  assert.match(error.message, /took too long/);
  assert.ok(ms >= 1400 && ms < 3000, `took ${ms} ms`);
});

test('cancelling is not reported as a time limit', async () => {
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 100);
  const { error } = await run((res) => { stream(res); res.write(start); }, undefined, ac.signal);
  assert.doesNotMatch(error.message, /stopped responding|too long/);
});

test('the thinking level and token limit are used, and only the listed ones are accepted', async () => {
  const ask = { ...req, effort: 'high', maxTokens: 32000 };
  const { seen } = await run((res) => { stream(res); res.end(reply(plan, 'end_turn')); }, undefined, undefined, ask);
  assert.equal(seen.body.max_tokens, 32000);
  assert.equal(seen.body.output_config.effort, 'high');
  const { error } = await run((res) => { stream(res); res.end(reply(plan.slice(0, 60), 'max_tokens')); }, undefined, undefined, ask);
  assert.match(error.message, /raise the token limit/);
  assert.equal(validRequest(structuredClone(ask)), null);
  assert.equal(validRequest(structuredClone(req)), null);
  for (const bad of [{ effort: 'max' }, { effort: null }, { maxTokens: 999999 }, { maxTokens: '32000' }]) assert.equal(validRequest({ ...req, ...bad }), 'Bad request.');
});
