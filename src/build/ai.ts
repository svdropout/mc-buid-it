// Browser side of the Opus designer: calls the server's /api/design endpoint
// (the dev server locally, a Vercel function when hosted).

import { account } from '../cloud/supabase';
import type { Design, DesignEvent, DesignQuota, DesignRequest } from './design';

export interface DesignerStatus {
  available: boolean;
  keyConfigured: boolean;
  /** Designs need a signed-in user (accounts are set up). */
  signInRequired: boolean;
  model?: string;
}

export async function designerStatus(): Promise<DesignerStatus> {
  try {
    const res = await fetch('/api/status');
    if (!res.ok) return { available: false, keyConfigured: false, signInRequired: false };
    const j = await res.json();
    return { available: !!j.designer, keyConfigured: !!j.keyConfigured, signInRequired: !!j.signInRequired, model: j.model };
  } catch {
    return { available: false, keyConfigured: false, signInRequired: false };
  }
}

/** Streams progress events, resolves with the finished design. */
export async function requestDesign(
  req: DesignRequest,
  onProgress: (e: Extract<DesignEvent, { type: 'progress' }>) => void,
  signal?: AbortSignal,
): Promise<{ design: Design; usage: { input: number; output: number }; quota?: DesignQuota }> {
  const token = await account.token();
  const res = await fetch('/api/design', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(req),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`The designer isn't available right now (HTTP ${res.status}).`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += value;
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const e = JSON.parse(line) as DesignEvent;
      if (e.type === 'progress') onProgress(e);
      else if (e.type === 'error') throw new Error(e.message);
      else return { design: e.design, usage: e.usage, quota: e.quota };
    }
    if (done) break;
  }
  throw new Error('The designer stopped without returning a design.');
}
