// The plan drawer over the 3D view (Library tab): shows what was asked of Opus and the plan it
// wrote for an AI-generated library item, and lets you edit the plan. "Preview" re-renders the
// item in the 3D view without saving; "Save to library" re-renders it and saves it (and syncs it).

import { imageUrl } from '../build/refImage';
import type { Library } from '../library/library';
import { opsToText, renderPlan, textToOps, type SavedPlan } from '../library/plan';
import type { PreviewScene } from '../render/preview';
import { ICONS } from './icons';

const when = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export class PlanEditor {
  readonly el: HTMLDivElement;
  /** The item open in the editor, or null. */
  itemId: string | null = null;
  private plan: SavedPlan | null = null;
  /** The text as loaded or last saved, to tell whether there are unsaved changes. */
  private saved = { title: '', description: '', ops: '' };
  private busy = false;
  private previewing = false;

  constructor(private library: Library, private preview: PreviewScene) {
    this.el = document.createElement('div');
    this.el.className = 'plan-editor';
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="pe-head">
        <b>Plan</b><span class="pe-sub muted"></span><span class="spacer"></span>
        <button type="button" class="pe-close" data-act="close" title="Close" aria-label="Close">${ICONS.close}</button>
      </div>
      <div class="pe-body">
        <label class="pe-lbl">Request</label>
        <div class="pe-prompt"></div>
        <div class="pe-refs" hidden></div>
        <div class="pe-meta muted"></div>
        <label class="pe-lbl" for="pe-title">Title</label>
        <input id="pe-title" name="pe-title" class="text" maxlength="200" />
        <label class="pe-lbl" for="pe-desc">Description</label>
        <textarea id="pe-desc" name="pe-desc" class="text" rows="2" maxlength="2000"></textarea>
        <label class="pe-lbl" for="pe-ops">Operations <span class="pe-count muted"></span></label>
        <div class="pe-help muted"></div>
        <textarea id="pe-ops" name="pe-ops" class="text pe-ops" spellcheck="false" wrap="off"></textarea>
        <div class="pe-msg" hidden></div>
      </div>
      <div class="pe-foot">
        <span class="pe-line muted"></span><span class="spacer"></span>
        <button type="button" data-act="revert" title="Undo your edits since the last save">Revert</button>
        <button type="button" data-act="preview" title="Show the edited plan in the 3D view without saving">Preview</button>
        <button type="button" data-act="save" class="primary">Save to library</button>
      </div>`;

    this.el.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'close') this.close();
      if (act === 'revert') void this.revert();
      if (act === 'preview') this.showPreview();
      if (act === 'save') void this.save();
    });
    this.el.addEventListener('input', () => this.updateState());
    const ops = this.field('pe-ops');
    for (const ev of ['keyup', 'click', 'select']) ops.addEventListener(ev, () => this.updateLine());
  }

  get dirty(): boolean {
    return !!this.plan && (this.field('pe-title').value !== this.saved.title
      || this.field('pe-desc').value !== this.saved.description
      || this.field('pe-ops').value !== this.saved.ops);
  }

  /** Opens an item's plan. */
  async open(id: string): Promise<void> {
    if (this.itemId === id && this.plan) { this.el.hidden = false; return; }
    if (!this.confirmDiscard()) return;
    const plan = await this.library.plan(id);
    if (!plan) return;
    this.itemId = id;
    this.load(plan);
    this.el.hidden = false;
    this.field('pe-ops').scrollTop = 0;
  }

  /** Closes the drawer; asks first if there are unsaved edits (unless forced). */
  close(force = false): boolean {
    if (!this.itemId) return true;
    if (!force && !this.confirmDiscard()) return false;
    if (this.previewing) void this.restorePreview();
    this.itemId = null;
    this.plan = null;
    this.el.hidden = true;
    return true;
  }

  /** Hides or shows the drawer without closing it (e.g. while another tab is showing). */
  setShown(on: boolean): void {
    this.el.hidden = !on || !this.itemId;
  }

  // ---- internals ---------------------------------------------------------------------

  private field<T extends HTMLInputElement | HTMLTextAreaElement = HTMLTextAreaElement>(name: string): T {
    return this.el.querySelector<T>(`[name="${name}"]`)!;
  }

  private confirmDiscard(): boolean {
    return !this.dirty || confirm('Discard your unsaved changes to the plan?');
  }

  private load(plan: SavedPlan): void {
    this.plan = plan;
    this.saved = { title: plan.design.title, description: plan.design.description, ops: opsToText(plan.design.operations) };
    this.field<HTMLInputElement>('pe-title').value = this.saved.title;
    this.field('pe-desc').value = this.saved.description;
    this.field('pe-ops').value = this.saved.ops;
    this.el.querySelector('.pe-prompt')!.textContent = plan.prompt || '(no request saved)';
    const refs = this.el.querySelector<HTMLElement>('.pe-refs')!;
    const images = plan.images ?? [];
    refs.hidden = !images.length;
    refs.classList.toggle('many', images.length > 1);
    refs.innerHTML = images.map((img, i) =>
      `<div class="pe-ref"><img src="${imageUrl(img)}" alt="Reference image ${i + 1}" title="Reference image ${i + 1}, sent with the request" />${images.length > 1 ? `<span>${i + 1}</span>` : ''}</div>`).join('');
    const meta = [plan.model && `Designed by ${plan.model}`, `on ${when(plan.created)}`, plan.edited && `· edited ${when(plan.edited)}`].filter(Boolean).join(' ');
    this.el.querySelector('.pe-meta')!.textContent = meta;
    this.el.querySelector('.pe-help')!.innerHTML =
      `One per line: <code>kind x1 y1 z1 x2 y2 z2 block</code>, applied top to bottom (later lines overwrite earlier ones).
       Kinds: fill, hollow, walls, outline, clear, ellipsoid, cylinder, stairs. The area is
       x 0–${plan.w - 1} (west→east), y 0–${plan.h - 1} (up), z 0–${plan.d - 1} (north→south)${plan.mask ? '; only blocks inside the selected shape are placed' : ''}.
       Lines starting with # are notes.`;
    this.message('');
    this.updateState();
  }

  private updateState(): void {
    const sub = this.el.querySelector('.pe-sub')!;
    sub.textContent = this.plan ? `${this.plan.w}×${this.plan.h}×${this.plan.d} area (W×H×D)${this.dirty ? ' · unsaved changes' : ''}` : '';
    const lines = this.field('pe-ops').value.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).length;
    this.el.querySelector('.pe-count')!.textContent = `(${lines.toLocaleString()})`;
    for (const b of this.el.querySelectorAll<HTMLButtonElement>('[data-act="save"], [data-act="revert"]')) b.disabled = this.busy || !this.dirty;
    this.el.querySelector<HTMLButtonElement>('[data-act="preview"]')!.disabled = this.busy;
    this.updateLine();
  }

  private updateLine(): void {
    const ta = this.field('pe-ops');
    const line = ta.value.slice(0, ta.selectionStart).split('\n').length;
    this.el.querySelector('.pe-line')!.textContent = document.activeElement === ta ? `Line ${line}` : '';
  }

  private message(text: string, bad = false): void {
    const el = this.el.querySelector<HTMLElement>('.pe-msg')!;
    el.textContent = text;
    el.hidden = !text;
    el.classList.toggle('bad', bad);
  }

  /** The edited plan, or throws with what's wrong (and selects the first bad line). */
  private edited(): SavedPlan {
    const plan = this.plan!;
    const ta = this.field('pe-ops');
    let operations;
    try {
      operations = textToOps(ta.value, plan.w, plan.d, plan.h);
    } catch (err) {
      const m = /^Line (\d+)/.exec((err as Error).message);
      if (m) {
        const n = Number(m[1]);
        const lines = ta.value.split('\n');
        const start = lines.slice(0, n - 1).reduce((a, l) => a + l.length + 1, 0);
        ta.focus();
        ta.setSelectionRange(start, start + lines[n - 1].length);
        ta.scrollTop = Math.max(0, (n - 4) * parseFloat(getComputedStyle(ta).lineHeight || '16'));
        this.updateLine();
      }
      throw err;
    }
    const title = this.field<HTMLInputElement>('pe-title').value.trim() || plan.design.title;
    return { ...plan, design: { title, description: this.field('pe-desc').value.trim(), operations } };
  }

  private showPreview(): void {
    try {
      const { clip, count } = renderPlan(this.edited());
      const item = this.itemId ? this.library.get(this.itemId) : undefined;
      if (!item) return;
      const a = item.anchor;
      this.preview.setItem(clip, { x: Math.min(a.x, clip.sx - 1), y: Math.min(a.y, clip.sy - 1), z: Math.min(a.z, clip.sz - 1) }, false);
      this.previewing = true;
      this.message(`Previewing the edited plan: ${count.toLocaleString()} blocks. Not saved yet.`);
    } catch (err) {
      this.message((err as Error).message, true);
    }
  }

  /** Puts the saved item back in the 3D view after a preview. */
  private async restorePreview(): Promise<void> {
    this.previewing = false;
    const id = this.itemId;
    const item = id ? this.library.get(id) : undefined;
    if (!id || !item) return;
    this.preview.setItem(await this.library.clip(id), item.anchor, false);
  }

  private async revert(): Promise<void> {
    if (!this.plan) return;
    this.load(this.plan);
    if (this.previewing) await this.restorePreview();
  }

  private async save(): Promise<void> {
    const id = this.itemId;
    if (!id || !this.plan || this.busy) return;
    let plan: SavedPlan;
    try { plan = { ...this.edited(), edited: Date.now() }; } catch (err) { this.message((err as Error).message, true); return; }
    this.busy = true;
    this.updateState();
    try {
      const item = this.library.get(id);
      const { clip, count } = renderPlan(plan);
      // Keep the item's name in step with the title, unless it was renamed to something else.
      if (item && item.name === this.plan.design.title && plan.design.title !== item.name) await this.library.update(id, { name: plan.design.title });
      await this.library.replaceBlocks(id, clip, count, plan);
      this.previewing = false;
      this.preview.setItem(clip, this.library.get(id)!.anchor, false);
      this.load(plan);
      this.message(`Saved: ${plan.design.operations.length.toLocaleString()} operations, ${count.toLocaleString()} blocks.`);
    } catch (err) {
      this.message(`Couldn't save: ${(err as Error).message}`, true);
    } finally {
      this.busy = false;
      this.updateState();
    }
  }
}
