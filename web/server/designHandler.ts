// The Opus designer endpoint (routed by server/api.ts). The Anthropic API key stays on the
// server; the browser never sees it.
//
// GET  /api/status                       ->  { designer, keyConfigured, model, signInRequired }
// POST /api/design  (body: DesignRequest) ->  newline-delimited DesignEvent JSON
//
// When accounts are set up (a database), designs need a signed-in user and each one uses up one
// of that user's daily designs. The caller (api.ts) checks that and passes useQuota.

import type { IncomingMessage, ServerResponse } from 'node:http';
import Anthropic from '@anthropic-ai/sdk';
import { designerSystemPrompt, modifyPrompt } from './prompts.js';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { AI_EFFORTS, DEFAULT_TOKENS, DESIGN_LIMITS, Design, type DesignEvent, type DesignQuota, type DesignRequest, IMAGE_LIMITS, isDesignImage, MAX_EXISTING, sanitizeDesign, TOKEN_LIMITS } from '../src/build/designSchema.js';

const MODEL = 'claude-opus-5-5';

export interface ServerEnv {
  ANTHROPIC_API_KEY?: string;
  /** Postgres connection string. Without it there are no accounts. */
  DATABASE_URL?: string;
  /** True when running on a host (Railway). Hosted, designs always need accounts. */
  hosted?: boolean;
}

/** Opus designs each user can run per UTC day. */
export const DAILY_DESIGNS = 20;

/**
 * When to give up on a design: after this long with no data at all (Claude sends keep-alives while
 * it thinks), or this long in total. Railway cuts every request off at 15 minutes, so the total
 * stays under that to leave time to say what happened. The mod has the same silence limit.
 */
export const TIME_LIMITS = { silentMs: 2 * 60_000, totalMs: 14 * 60_000 };

// The system prompt is in shared/prompts/designer-system.md (see server/prompts.ts).

/** The user message (the mod's DesignRequest.describe()). */
export function describe(req: DesignRequest): string {
  const rows: string[] = [];
  for (let z = 0; z < req.d; z++) rows.push(req.terrain.slice(z * req.w, (z + 1) * req.w).join(' '));
  const side = req.facing === 'north' ? 'z = 0' : req.facing === 'south' ? `z = ${req.d - 1}` : req.facing === 'west' ? 'x = 0' : `x = ${req.w - 1}`;
  return [
    `Request: ${req.prompt}`,
    ...(req.images?.length
      ? ['', req.images.length === 1
        ? 'The player attached a reference image (above). Use it to inform the design, as described in your instructions.'
        : `The player attached ${req.images.length} reference images (above, numbered). Use them together to inform the design, as described in your instructions.`]
      : []),
    '',
    `Selected volume: width ${req.w} (x), depth ${req.d} (z), height ${req.h} (y). Dimension: ${req.dimension}.`,
    req.shape ? `Selection shape: ${req.shape}` : 'The selection is the whole box.',
    `It currently contains: ${req.contents.join(', ') || 'unknown'}.`,
    `Ground at the surface here is mostly: ${req.ground.join(', ') || 'unknown'}.`,
    `The player is looking at it from the ${req.facing}, so put any entrance on the ${req.facing} side (${side}).`,
    ...(req.existing ? ['', modifyPrompt(), req.existing] : []),
    '',
    ...(req.existing ? ['In this grid, what\'s already built counts as ground: each number is the column\'s top solid block.'] : []),
    'Terrain grid (one row per z from north to south, one number per x from west to east):',
    ...rows,
  ].join('\n');
}

/** The request body as text (reference images can make it several MB; anything over 16 MB is refused). */
async function readBody(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 16 * 1024 * 1024) throw new UserError('The request is too large.');
    parts.push(chunk as Buffer);
  }
  return Buffer.concat(parts).toString('utf8');
}

export function validRequest(r: DesignRequest): string | null {
  if (!r || typeof r.prompt !== 'string' || !r.prompt.trim()) return 'Describe what to build.';
  if (r.prompt.length > 4000) return 'The request is too long. Keep it under 4,000 characters.';
  if (!Number.isInteger(r.w) || !Number.isInteger(r.d) || !Number.isInteger(r.h)) return 'Bad build area.';
  if (r.w < 3 || r.d < 3 || r.h < 3) return 'The build area must be at least 3×3×3.';
  if (r.w > DESIGN_LIMITS.maxSide || r.d > DESIGN_LIMITS.maxSide || r.h > DESIGN_LIMITS.maxHeight) {
    return `The build area can be at most ${DESIGN_LIMITS.maxSide}×${DESIGN_LIMITS.maxSide} and ${DESIGN_LIMITS.maxHeight} tall.`;
  }
  if (!Array.isArray(r.terrain) || r.terrain.length !== r.w * r.d || !r.terrain.every(Number.isFinite)) return 'Bad terrain data.';
  for (const k of ['ground', 'contents'] as const) {
    if (!Array.isArray(r[k]) || r[k].length > 40 || !r[k].every((s) => typeof s === 'string' && s.length < 100)) return 'Bad request.';
  }
  if (typeof r.shape !== 'string' || r.shape.length > 2000 || typeof r.dimension !== 'string' || r.dimension.length > 40) return 'Bad request.';
  if (!['north', 'south', 'east', 'west'].includes(r.facing)) return 'Bad request.';
  if (r.effort !== undefined && !AI_EFFORTS.includes(r.effort)) return 'Bad request.';
  if (r.maxTokens !== undefined && !TOKEN_LIMITS.includes(r.maxTokens)) return 'Bad request.';
  if (r.existing !== undefined) {
    if (typeof r.existing !== 'string' || !/^[a-z0-9_:.,=[\]/\- \n]+$/.test(r.existing)) return 'Bad request.';
    if (r.existing.length > MAX_EXISTING) return 'There\'s too much detail in the selection to send to AI. Select a smaller part of the build.';
  }
  if (r.image !== undefined) {
    // A single picture from an older page: treat it as a one-item list.
    if (r.images !== undefined) return 'Bad request.';
    r.images = [r.image];
    delete r.image;
  }
  if (r.images !== undefined) {
    if (!Array.isArray(r.images) || r.images.length > IMAGE_LIMITS.maxImages) return `Attach at most ${IMAGE_LIMITS.maxImages} reference images.`;
    if (!r.images.every((i) => isDesignImage(i))) return 'Reference images must be JPG or PNG pictures under about 3.5 MB each.';
  }
  return null;
}

/** fetch, calling onData for every piece of the reply (the SDK doesn't pass on keep-alives). */
function watchedFetch(onData: () => void): typeof fetch {
  return async (input, init) => {
    onData();
    const res = await fetch(input, init);
    onData();
    if (!res.body) return res;
    const body = res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, out) { onData(); out.enqueue(chunk); },
    }));
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
}

export async function design(baseClient: Anthropic, system: string, req: DesignRequest, signal: AbortSignal, send: (e: DesignEvent) => void, limits = TIME_LIMITS): Promise<{ design: Design; usage: { input: number; output: number } }> {
  const started = Date.now();
  let phase: 'thinking' | 'writing' = 'thinking';
  let chars = 0;
  const tick = setInterval(() => send({ type: 'progress', phase, chars, seconds: Math.round((Date.now() - started) / 1000) }), 1000);
  // Stops the request, and the paying for it, when a time limit runs out.
  const stop = new AbortController();
  let gaveUp = '';
  const giveUp = (why: string) => { gaveUp ||= why; stop.abort(); };
  const total = setTimeout(() => giveUp('The design took too long and was stopped. Try a smaller area or a simpler request.'), limits.totalMs);
  let silent: ReturnType<typeof setTimeout> | undefined;
  const heard = () => {
    clearTimeout(silent);
    silent = setTimeout(() => giveUp('Claude stopped responding, so the design was stopped. Try again.'), limits.silentMs);
  };
  heard();
  const client = baseClient.withOptions({ fetch: watchedFetch(heard) });
  // Without the SDK's own parsing, which fails on a cut-off design before stop_reason can be checked.
  const { type, schema } = betaZodOutputFormat(Design);
  try {
    const stream = client.beta.messages.stream({
      model: MODEL,
      // Thinking counts too, so a big area needs far more than its build plan does.
      max_tokens: req.maxTokens ?? DEFAULT_TOKENS,
      thinking: { type: 'adaptive' },
      output_config: { effort: req.effort ?? 'medium', format: { type, schema } },
      // If a safety classifier declines, retry on a fallback model in the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system,
      messages: [{
        role: 'user',
        content: req.images?.length
          ? [
            ...req.images.flatMap((img, i) => [
              ...(req.images!.length > 1 ? [{ type: 'text' as const, text: `Reference image ${i + 1}:` }] : []),
              { type: 'image' as const, source: { type: 'base64' as const, media_type: img.mediaType, data: img.data } },
            ]),
            { type: 'text', text: describe(req) },
          ]
          : describe(req),
      }],
    }, { signal: AbortSignal.any([signal, stop.signal]) });
    stream.on('text', (delta) => { phase = 'writing'; chars += delta.length; });
    const msg = await stream.finalMessage();

    if (msg.stop_reason === 'refusal') throw new Error('The model declined this request. Try rewording it.');
    if (msg.stop_reason === 'max_tokens') throw new Error(`The design was too long and got cut off. Try a smaller area or a simpler request${(req.maxTokens ?? DEFAULT_TOKENS) < DEFAULT_TOKENS ? ', or raise the token limit' : ''}.`);
    const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    const parsed = Design.safeParse(JSON.parse(text));
    if (!parsed.success) throw new Error('The model returned a design in the wrong format. Try again.');
    const { design: clean } = sanitizeDesign(parsed.data, req.w, req.d, req.h);
    return { design: clean, usage: { input: msg.usage.input_tokens, output: msg.usage.output_tokens } };
  } catch (err) {
    throw gaveUp && !signal.aborted ? new Error(gaveUp) : err;
  } finally {
    clearInterval(tick);
    clearTimeout(total);
    clearTimeout(silent);
  }
}

function friendlyError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return 'The Anthropic API key was rejected. Check ANTHROPIC_API_KEY (in .env.local, or the host\'s environment settings).';
  if (err instanceof Anthropic.RateLimitError) return 'Rate limited by the Anthropic API. Wait a moment and try again.';
  if (err instanceof Anthropic.APIError) return `Anthropic API error ${err.status ?? ''}: ${err.message}`;
  if (err instanceof Error && /authentication|api key|apiKey/i.test(err.message)) {
    return 'No Anthropic API key is set up on the server. Add ANTHROPIC_API_KEY (in .env.local, or the host\'s environment settings).';
  }
  return err instanceof Error ? err.message : String(err);
}

export class UserError extends Error {}

export function handleStatus(env: ServerEnv, res: ServerResponse, accounts: boolean): void {
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify({
    designer: true,
    keyConfigured: !!env.ANTHROPIC_API_KEY,
    model: MODEL,
    signInRequired: accounts || !!env.hosted,
  }));
}

let client: Anthropic | null = null;
let clientKey: string | undefined;

/**
 * Runs one design. useQuota checks the caller may design and uses up one of today's designs; it
 * throws a UserError when they can't.
 */
export async function handleDesign(env: ServerEnv, req: IncomingMessage, res: ServerResponse,
  useQuota: () => Promise<DesignQuota | undefined>): Promise<void> {
  if (req.method !== 'POST') { res.statusCode = 405; res.end(); return; }
  res.setHeader('content-type', 'application/x-ndjson');
  res.setHeader('cache-control', 'no-store');
  const send = (e: DesignEvent) => { if (!res.writableEnded) res.write(JSON.stringify(e) + '\n'); };
  // Stop paying for the request if the browser goes away (cancel, closed tab).
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableFinished) ac.abort(); });
  try {
    const body = JSON.parse(await readBody(req)) as DesignRequest;
    const problem = validRequest(body);
    if (problem) throw new UserError(problem);
    if (!env.ANTHROPIC_API_KEY) throw new Error('authentication: no api key');
    // Read the prompt before using up a design, so a broken prompt file doesn't cost one.
    const system = designerSystemPrompt();
    const quota = await useQuota();
    if (!client || clientKey !== env.ANTHROPIC_API_KEY) {
      client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
      clientKey = env.ANTHROPIC_API_KEY;
    }
    const result = await design(client, system, body, ac.signal, send);
    send({ type: 'result', ...result, quota });
  } catch (err) {
    if (!ac.signal.aborted) send({ type: 'error', message: err instanceof UserError ? err.message : friendlyError(err) });
  }
  res.end();
}
