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
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { DESIGN_LIMITS, STAIR_HEADROOM, Design, type DesignEvent, type DesignQuota, type DesignRequest, sanitizeDesign } from '../src/build/designSchema.js';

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

const SYSTEM = `You are an expert Minecraft (Java Edition) builder. You design one thing at a time
inside a volume the player selected, and describe it as a list of shape operations.
It might be a building, a cave, a garden, a ruin, a sculpture: whatever the request says.

Coordinates are relative to the selected volume's bounding box:
- x runs west -> east (0 .. width-1), z runs north -> south (0 .. depth-1),
  y runs bottom -> top (0 .. height-1). Nothing outside these ranges is placed.
- If the selection isn't a plain box, only blocks inside its shape are placed; the rest are ignored.
- The terrain grid gives, per column, the y of the top ground block relative to the volume's
  bottom. -1 means the ground is just below the volume (a good floor level is y = 0); 3 means the
  ground surface is at y = 3 inside the volume; a value >= height means that column is buried
  (solid ground fills it, unless the contents say otherwise). Below the surface the ground is
  solid: dirt near the top, then stone (deepslate below y = 0 in world height).
- Every block you don't place stays exactly as it is now.

Operations are applied in order, later ones overwrite earlier ones. Each covers the inclusive box
(x1,y1,z1)-(x2,y2,z2):
- fill: every block in the box
- hollow: the box's six faces; the inside becomes air (good for rooms)
- walls: only the four vertical sides (no floor/ceiling); inside untouched
- outline: only the 12 edges (frames, corner pillars, beams)
- clear: sets the box to air
- ellipsoid: the ellipsoid that fits the box (use minecraft:air to carve rounded spaces)
- cylinder: the vertical cylinder that fits the box (towers, wells, pillars, round rooms)
- stairs: a walkable flight of stairs (see "Stairs between levels" below)

Building well:
- Buildings: clear the space they occupy above ground (plants, trees, bumps), put the floor at
  ground level, and add a foundation down to the terrain so nothing floats.
- Stairs between levels: always use a stairs operation for any staircase people walk on; don't
  build flights out of single fill blocks. The code lays out the steps, so you only choose where
  the flight starts and the level it must reach:
  - block: a stairs block whose facing is the direction you climb, e.g.
    minecraft:oak_stairs[facing=east,half=bottom,shape=straight] climbs toward the east.
  - y1 = the first step = one above the lower floor's blocks. y2 = the top step = the SAME y as
    the upper floor's blocks, so the top step is flush with the floor you step onto.
    Example: ground floor blocks at y = 0 and upper floor blocks at y = 5 -> y1 = 1, y2 = 5, which
    is 5 steps. Stopping at y2 = 4 would leave a full-block step at the top: the classic mistake.
  - The flight starts at the low end of the box (the west edge x1 for facing=east, the east edge x2
    for facing=west, the north edge z1 for facing=south, the south edge z2 for facing=north) and
    moves one block per step, so it needs y2 - y1 + 1 blocks of run in that direction: make sure
    that fits inside the room and lands on the upper floor, not in a wall.
  - The box's other horizontal axis is the flight's width (1-3 blocks).
  - Flights are placed after every other operation and get ${STAIR_HEADROOM} blocks of air cleared above
    each step, which also cuts the stairwell opening in the floor above. Don't cover them later.
  - Optionally fill the space under a flight (or leave it open), and add a railing on the open side.
  - For a turning or switchback stair, use two flights joined by a landing at the turn.
  - Roofs, trims and decoration that only look like stairs should still use fill with stairs
    blocks; the stairs operation is for walkable flights.
- Caves and underground spaces: carve with overlapping air ellipsoids and cylinders of different
  sizes so it looks natural, not boxy; leave a rock shell; add details like pointed_dripstone,
  glow_lichen, moss, water pools, ore patches in the walls, and some light.
- Use real Minecraft block ids with block states where orientation matters, e.g.
  minecraft:oak_stairs[facing=east,half=bottom,shape=straight], minecraft:spruce_log[axis=y],
  minecraft:oak_door[facing=south,half=lower,hinge=left] and the matching half=upper block above it,
  minecraft:glass_pane, minecraft:lantern[hanging=false], minecraft:oak_slab[type=bottom].
  Stairs "facing" is the direction the stair's tall back side faces.
- Give it depth and character: contrasting frames or trims, windows, a pitched roof with stairs,
  slabs and an overhang, a door with a path to it, light sources, interior or natural details.
  Match the local materials when it helps.
- Put the main entrance on the side the player is facing from.
- Use as many operations as the design needs (but under ${DESIGN_LIMITS.maxOps}).`;

function describe(req: DesignRequest): string {
  const rows: string[] = [];
  for (let z = 0; z < req.d; z++) rows.push(req.terrain.slice(z * req.w, (z + 1) * req.w).join(' '));
  const side = req.facing === 'north' ? 'z = 0' : req.facing === 'south' ? `z = ${req.d - 1}` : req.facing === 'west' ? 'x = 0' : `x = ${req.w - 1}`;
  return [
    `Request: ${req.prompt}`,
    '',
    `Selected volume: width ${req.w} (x), depth ${req.d} (z), height ${req.h} (y). Dimension: ${req.dimension}.`,
    req.shape ? `Selection shape: ${req.shape}` : 'The selection is the whole box.',
    `It currently contains: ${req.contents.join(', ') || 'unknown'}.`,
    `Ground at the surface here is mostly: ${req.ground.join(', ') || 'unknown'}.`,
    `The player is looking at it from the ${req.facing}, so put any entrance on the ${req.facing} side (${side}).`,
    '',
    'Terrain grid (one row per z from north to south, one number per x from west to east):',
    ...rows,
  ].join('\n');
}

/** The request body as text (designs are small; anything over 1 MB is refused). */
async function readBody(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 1024 * 1024) throw new UserError('The request is too large.');
    parts.push(chunk as Buffer);
  }
  return Buffer.concat(parts).toString('utf8');
}

function validRequest(r: DesignRequest): string | null {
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
  return null;
}

async function design(client: Anthropic, req: DesignRequest, signal: AbortSignal, send: (e: DesignEvent) => void): Promise<{ design: Design; usage: { input: number; output: number } }> {
  const started = Date.now();
  let phase: 'thinking' | 'writing' = 'thinking';
  let chars = 0;
  const tick = setInterval(() => send({ type: 'progress', phase, chars, seconds: Math.round((Date.now() - started) / 1000) }), 1000);
  try {
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high', format: betaZodOutputFormat(Design) },
      // If a safety classifier declines, retry on a fallback model in the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{ role: 'user', content: describe(req) }],
    }, { signal });
    stream.on('text', (delta) => { phase = 'writing'; chars += delta.length; });
    const msg = await stream.finalMessage();

    if (msg.stop_reason === 'refusal') throw new Error('The model declined this request. Try rewording it.');
    if (msg.stop_reason === 'max_tokens') throw new Error('The design was too long and got cut off. Try a smaller area or a simpler request.');
    const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    const parsed = Design.safeParse(JSON.parse(text));
    if (!parsed.success) throw new Error('The model returned a design in the wrong format. Try again.');
    const { design: clean } = sanitizeDesign(parsed.data, req.w, req.d, req.h);
    return { design: clean, usage: { input: msg.usage.input_tokens, output: msg.usage.output_tokens } };
  } finally {
    clearInterval(tick);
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
    const quota = await useQuota();
    if (!client || clientKey !== env.ANTHROPIC_API_KEY) {
      client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
      clientKey = env.ANTHROPIC_API_KEY;
    }
    const result = await design(client, body, ac.signal, send);
    send({ type: 'result', ...result, quota });
  } catch (err) {
    if (!ac.signal.aborted) send({ type: 'error', message: err instanceof UserError ? err.message : friendlyError(err) });
  }
  res.end();
}
