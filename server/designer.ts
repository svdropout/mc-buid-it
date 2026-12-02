// Dev-server endpoint that asks Claude Opus 5.5 to design a structure.
// The API key stays on this server (read from .env.local); the browser never sees it.
//
// POST /api/design  (body: DesignRequest)  ->  newline-delimited DesignEvent JSON

import type { IncomingMessage, ServerResponse } from 'node:http';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { Plugin } from 'vite';
import { DESIGN_LIMITS, Design, DesignEvent, DesignRequest, sanitizeDesign } from '../src/build/design';

const MODEL = 'claude-opus-5-5';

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

Building well:
- Buildings: clear the space they occupy above ground (plants, trees, bumps), put the floor at
  ground level, and add a foundation down to the terrain so nothing floats.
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

async function readBody(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const chunk of req) parts.push(chunk as Buffer);
  return Buffer.concat(parts).toString('utf8');
}

function validRequest(r: DesignRequest): string | null {
  if (!r || typeof r.prompt !== 'string' || !r.prompt.trim()) return 'Describe what to build.';
  if (r.w < 3 || r.d < 3 || r.h < 3) return 'The build area must be at least 3×3×3.';
  if (r.w > DESIGN_LIMITS.maxSide || r.d > DESIGN_LIMITS.maxSide || r.h > DESIGN_LIMITS.maxHeight) {
    return `The build area can be at most ${DESIGN_LIMITS.maxSide}×${DESIGN_LIMITS.maxSide} and ${DESIGN_LIMITS.maxHeight} tall.`;
  }
  if (!Array.isArray(r.terrain) || r.terrain.length !== r.w * r.d) return 'Bad terrain data.';
  return null;
}

async function design(client: Anthropic, req: DesignRequest, send: (e: DesignEvent) => void): Promise<void> {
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
    });
    stream.on('text', (delta) => { phase = 'writing'; chars += delta.length; });
    const msg = await stream.finalMessage();

    if (msg.stop_reason === 'refusal') throw new Error('The model declined this request. Try rewording it.');
    if (msg.stop_reason === 'max_tokens') throw new Error('The design was too long and got cut off. Try a smaller area or a simpler request.');
    const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    const parsed = Design.safeParse(JSON.parse(text));
    if (!parsed.success) throw new Error('The model returned a design in the wrong format. Try again.');
    const { design: clean } = sanitizeDesign(parsed.data, req.w, req.d, req.h);
    send({ type: 'result', design: clean, usage: { input: msg.usage.input_tokens, output: msg.usage.output_tokens } });
  } finally {
    clearInterval(tick);
  }
}

function friendlyError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return 'The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in .env.local.';
  if (err instanceof Anthropic.RateLimitError) return 'Rate limited by the Anthropic API. Wait a moment and try again.';
  if (err instanceof Anthropic.APIError) return `Anthropic API error ${err.status ?? ''}: ${err.message}`;
  if (err instanceof Error && /authentication|api key|apiKey/i.test(err.message)) {
    return 'No Anthropic API key found. Add ANTHROPIC_API_KEY=... to .env.local and restart `npm run dev`.';
  }
  return err instanceof Error ? err.message : String(err);
}

export function designerPlugin(apiKey: string | undefined): Plugin {
  let client: Anthropic | null = null;
  const getClient = () => (client ??= apiKey ? new Anthropic({ apiKey }) : new Anthropic());

  return {
    name: 'mc-buildit-designer',
    configureServer(server) {
      server.middlewares.use('/api/status', (_req: IncomingMessage, res: ServerResponse) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ designer: true, keyConfigured: !!apiKey || !!process.env.ANTHROPIC_API_KEY, model: MODEL }));
      });
      server.middlewares.use('/api/design', async (req: IncomingMessage, res: ServerResponse) => {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return; }
        res.setHeader('content-type', 'application/x-ndjson');
        const send = (e: DesignEvent) => res.write(JSON.stringify(e) + '\n');
        try {
          const body = JSON.parse(await readBody(req)) as DesignRequest;
          const problem = validRequest(body);
          if (problem) send({ type: 'error', message: problem });
          else await design(getClient(), body, send);
        } catch (err) {
          send({ type: 'error', message: friendlyError(err) });
        }
        res.end();
      });
    },
  };
}
