// Prompts kept as editable text files in shared/prompts/ (the mod uses them too), with {{PLACEHOLDER}}s for the app's
// limits. Read each time they're used, so edits apply to the next design without a restart.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { DESIGN_LIMITS, STAIR_HEADROOM } from '../src/build/designSchema.js';

/** Values the prompt files can use as {{NAME}}. */
export const PROMPT_CONSTANTS: Record<string, string | number> = {
  MAX_OPS: DESIGN_LIMITS.maxOps,
  MAX_SIDE: DESIGN_LIMITS.maxSide,
  MAX_HEIGHT: DESIGN_LIMITS.maxHeight,
  MAX_BLOCKS: DESIGN_LIMITS.maxBlocks,
  STAIR_HEADROOM,
};

// The files sit next to this module in the build (build-server/prompts/, copied by `npm run
// build`) and in shared/prompts/ when running from the source tree (the dev server).
function locate(name: string): string {
  const candidates = [
    fileURLToPath(new URL(`./prompts/${name}`, import.meta.url)),
    join(process.cwd(), '..', 'shared', 'prompts', name),
  ];
  for (const p of candidates) {
    try { return readFileSync(p, 'utf8'); } catch { /* try the next place */ }
  }
  throw new Error(`The prompt file ${name} is missing (looked in ${candidates.join(', ')}).`);
}

/** Fills {{NAME}} placeholders; throws on a name it doesn't know. */
export function renderPrompt(template: string, values: Record<string, string | number> = PROMPT_CONSTANTS): string {
  const text = template.replace(/<!--[\s\S]*?-->\s*/g, '').trim();
  return text.replace(/\{\{\s*([A-Z0-9_]+)\s*\}\}/g, (_, key: string) => {
    if (!(key in values)) throw new Error(`Unknown placeholder {{${key}}} in a prompt file. Known: ${Object.keys(values).join(', ')}.`);
    return String(values[key]);
  });
}

/** What's added to a request that changes the blocks already there. */
export function modifyPrompt(): string {
  return renderPrompt(locate('modify-existing.md'));
}

/** The designer's system prompt, from shared/prompts/designer-system.md. */
export function designerSystemPrompt(): string {
  return renderPrompt(locate('designer-system.md'));
}
