// Library tab: saved builds, a 3D preview of the chosen one (gold marks its lowest north-west
// corner), and "Place in world", which opens the item in Build → Fill →
// Library. The open item's details are in the Item info panel; Import / Export is a panel above
// the list. (Items still carry an `anchor` in storage and backups; it isn't used any more.) Items made by Opus also show the
// request and open their plan in the plan editor (planEditor.ts).

import { backupName, downloadBlob, exportLibrary, readBackup } from '../library/backup';
import { defaultAnchor, type Library, type LibraryMeta } from '../library/library';
import { nameFromFile, readStructure, structureId, structureName, writeStructure } from '../library/structure';
import type { PreviewScene } from '../render/preview';
import { Panel } from './panel';
import { PlanEditor } from './planEditor';

/** Items are shown from their lowest north-west corner. */
const CORNER = { x: 0, y: 0, z: 0 };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export class LibraryPanel {
  readonly el: HTMLDivElement;
  /** Overlay for the 3D view while previewing (name, controls, back button). */
  readonly previewBar: HTMLDivElement;
  /** The plan editor drawer (goes over the 3D view, beside the preview). */
  readonly planEditor: PlanEditor;
  /** The column of panels above the list (the Info panel is added here too). */
  readonly top: HTMLDivElement;
  private itemPanel = new Panel('lib-item', 'Item info', 'info', true);
  private ioPanel = new Panel('lib-io', 'Import / Export', 'importExport', true);
  private list: HTMLDivElement;
  private selected: string | null = null;
  private visible = false;
  private loadToken = 0;
  private message = '';

  /** Called when the view should switch between the preview (true) and the world (false). */
  onPreview?: (on: boolean) => void;
  /** Called with an item id when "Place in world" is pressed. */
  onPlace?: (id: string) => void;

  constructor(private library: Library, private preview: PreviewScene) {
    this.el = document.createElement('div');
    this.el.className = 'panel library';
    this.el.innerHTML = `<div class="tab-panels"></div><div class="list lib-list"></div>`;
    this.top = this.el.querySelector('.tab-panels')!;
    this.ioPanel.body.innerHTML = `
      <div class="row">
        <button data-act="export-all" title="Download every library item as one backup file">Export library</button>
        <label class="file-btn" title="Add library backups (.zip, from here or the mod) and Minecraft structures (.nbt)">Import…<input type="file" name="lib-import" accept=".zip,.nbt,application/zip" multiple hidden /></label>
      </div>
      <div class="lib-status cap" hidden></div>
      <div class="lib-sync cap" hidden></div>`;
    this.itemPanel.el.hidden = true;
    this.top.append(this.itemPanel.el, this.ioPanel.el);
    this.list = this.el.querySelector('.lib-list')!;

    this.previewBar = document.createElement('div');
    this.previewBar.className = 'preview-bar';
    this.previewBar.hidden = true;
    this.planEditor = new PlanEditor(library, preview);

    library.subscribe(() => this.render());
    this.bind();
    this.render();
  }

  // ---- public ---------------------------------------------------------------------

  setVisible(on: boolean): void {
    this.visible = on;
    this.el.hidden = !on;
    this.planEditor.setShown(on && this.planEditor.itemId === this.selected);
    this.updatePreview();
  }

  /** Opens an item (e.g. right after saving it). */
  async select(id: string | null): Promise<void> {
    // Leaving an item whose plan is open: close the plan (it asks first if there are unsaved edits).
    if (this.planEditor.itemId && this.planEditor.itemId !== id && !this.planEditor.close()) return;
    this.selected = id;
    this.message = '';
    const token = ++this.loadToken;
    const item = id ? this.library.get(id) : undefined;
    if (item) {
      try {
        const clip = await this.library.clip(item.id);
        if (token !== this.loadToken) return;
        this.preview.setItem(clip, CORNER);
      } catch (err) {
        this.message = (err as Error).message;
      }
    }
    this.render();
    this.updatePreview();
  }

  /** Shows the account sync status under the Export/Import buttons. */
  setSync(text: string, bad: boolean): void {
    const el = this.el.querySelector<HTMLElement>('.lib-sync')!;
    el.textContent = text;
    el.hidden = !text;
    el.classList.toggle('bad', bad);
  }

  // ---- internals ------------------------------------------------------------------

  private item(): LibraryMeta | undefined {
    return this.selected ? this.library.get(this.selected) : undefined;
  }

  private updatePreview(): void {
    const on = this.visible && !!this.item() && !this.message;
    this.previewBar.hidden = !on;
    this.onPreview?.(on);
  }

  private bind(): void {
    this.el.addEventListener('click', async (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-id], [data-act]');
      if (!t) return;
      if (t.dataset.id) { void this.select(t.dataset.id === this.selected ? null : t.dataset.id); return; }
      if (t.dataset.act === 'export-all') { void this.exportItems(this.library.items, 'library'); return; }
      const item = this.item();
      if (!item) return;
      switch (t.dataset.act) {
        case 'frame': this.preview.frame(); break;
        case 'place': this.onPlace?.(item.id); break;
        case 'plan': void this.planEditor.open(item.id); break;
        case 'export': void this.exportItems([item], item.name); break;
        case 'export-nbt': void this.exportNbt(item); break;
        case 'close': void this.select(null); break;
        case 'delete':
          if (confirm(`Delete "${item.name}" from the library? This can't be undone.`)) {
            await this.library.remove(item.id);
            void this.select(null);
          }
          break;
      }
    });
    this.previewBar.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'close') void this.select(null);
      if (act === 'frame') this.preview.frame();
    });
    this.el.addEventListener('change', (e) => {
      const el = e.target as HTMLInputElement;
      if (el.name !== 'lib-import' || !el.files?.length) return;
      const files = [...el.files];
      el.value = '';
      void this.importFiles(files);
    });
    this.el.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      const item = this.item();
      if (!item) return;
      if (el.name === 'lib-name') {
        const name = el.value.trim();
        if (name) void this.library.update(item.id, { name });
      }
    });
  }

  private status(text: string): void {
    const el = this.el.querySelector<HTMLElement>('.lib-status')!;
    el.textContent = text;
    el.hidden = !text;
  }

  private async exportItems(items: LibraryMeta[], label: string): Promise<void> {
    if (!items.length) { this.status('Nothing to export yet.'); return; }
    try {
      this.status('Exporting…');
      const full = await Promise.all(items.map(async (meta) => ({ meta, clip: await this.library.clip(meta.id) })));
      downloadBlob(exportLibrary(full), backupName(label));
      this.status(`Exported ${items.length} item${items.length === 1 ? '' : 's'}.`);
    } catch (err) {
      console.error(err);
      this.status(`Export failed: ${(err as Error).message}`);
    }
  }

  private async exportNbt(item: LibraryMeta): Promise<void> {
    try {
      this.status('Exporting…');
      const file = structureName(item.name);
      downloadBlob(new Blob([writeStructure(await this.library.clip(item.id)) as BlobPart], { type: 'application/octet-stream' }), file);
      this.status(`Exported ${file}.`);
    } catch (err) {
      console.error(err);
      this.status(`Export failed: ${(err as Error).message}`);
    }
  }

  /** Imports backup zips (from here or the mod) and .nbt structures, picked or dropped. */
  async importFiles(files: File[]): Promise<void> {
    this.status('Importing…');
    let added = 0, skipped = 0, contents = 0, entities = 0;
    const damaged: string[] = [], mods = new Set<string>(), problems: string[] = [];
    let open = '';
    for (const file of files) {
      try {
        const data = new Uint8Array(await file.arrayBuffer());
        if (/\.nbt$/i.test(file.name)) {
          const s = readStructure(data);
          const { sx, sy, sz } = s.clip, now = Date.now(), id = await structureId(data);
          const r = await this.library.importItems([{
            meta: {
              id, name: nameFromFile(file.name), created: now, modified: now, blocksAt: now,
              sx, sy, sz, count: s.count, anchor: defaultAnchor(sx, sz), thumb: '',
            },
            clip: s.clip,
          }]);
          added += r.added; skipped += r.skipped;
          if (!r.added) continue;
          contents += s.contents; entities += s.entities;
          for (const m of s.mods) mods.add(m);
          open = id;
        } else {
          const { items, damaged: bad } = readBackup(data);
          const r = await this.library.importItems(items);
          added += r.added; skipped += r.skipped;
          damaged.push(...bad);
        }
      } catch (err) {
        console.warn(`Couldn't import ${file.name}`, err);
        problems.push(files.length > 1 ? `${file.name}: ${(err as Error).message}` : (err as Error).message);
      }
    }
    const parts: string[] = [];
    if (added || !problems.length) parts.push(`Added ${added} item${added === 1 ? '' : 's'}.`);
    if (skipped) parts.push(`${skipped} already in the library.`);
    if (mods.size) parts.push(`Has blocks from mods (${[...mods].join(', ')}): Minecraft drops them from a world without those mods.`);
    if (contents) parts.push(`Left out what ${contents.toLocaleString()} block${contents === 1 ? '' : 's'} held (chest contents, sign text…).`);
    if (entities) parts.push(`Left out ${entities.toLocaleString()} ${entities === 1 ? 'entity' : 'entities'} (item frames, mobs…).`);
    if (damaged.length) parts.push(`Skipped damaged: ${damaged.join(', ')}.`);
    if (open && files.length === 1) await this.select(open); // ready to place
    this.status([...parts, ...problems].join(' '));
  }

  private render(): void {
    const items = this.library.items;
    const item = this.item();
    if (this.selected && !item) {
      // The open item was removed (here or by sync): leave the preview.
      this.selected = null;
      this.planEditor.close(true);
      queueMicrotask(() => this.updatePreview());
    }

    this.list.innerHTML = items.length
      ? items.map((it) => `
        <div class="lib-row${it.id === this.selected ? ' sel' : ''}" data-id="${it.id}">
          ${it.thumb ? `<img src="${it.thumb}" alt="" />` : '<div class="no-thumb"></div>'}
          <div class="info">
            <div class="title">${esc(it.name)}${it.plan ? ' <span class="ai-tag" title="Made by Opus; the request and plan are saved with it">AI</span>' : ''}</div>
            <div class="sub">${it.sx}×${it.sy}×${it.sz} · ${it.count.toLocaleString()} blocks</div>
            <div class="sub">${new Date(it.created).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</div>
          </div>
        </div>`).join('')
      : `<div class="empty">Your library is empty.<br /><br />
          To add a build: open the <b>Build</b> tab, select it, then in <b>Select</b> tick <b>Copy to library</b> and press <b>Copy</b>.
          Everything you make with <b>Fill → AI</b> is added here automatically, with your request and Opus's plan.<br /><br />
          Saved builds stay in this browser (and in your account, if you sign in) and can be placed into any world.
          Use <b>Export library</b> to back them up, and <b>Import…</b> to restore a backup
          or add a Minecraft structure (.nbt).</div>`;

    this.itemPanel.el.hidden = !item;
    if (item) this.renderDetail(item);

    if (item) {
      this.previewBar.innerHTML = `
        <div><b>${esc(item.name)}</b> <span class="muted">${item.sx}×${item.sy}×${item.sz}</span></div>
        <div class="muted">Drag to orbit · right-drag to pan · scroll to zoom</div>
        <div class="row"><button data-act="frame">Reset view</button><button data-act="close">← Back to world</button></div>`;
    }
  }

  private renderDetail(item: LibraryMeta): void {
    const focused = document.activeElement;
    const info = this.itemPanel.body;
    // Don't rebuild while the user is renaming (it would drop their cursor).
    if (focused instanceof HTMLInputElement && info.contains(focused)) return;
    const src = item.source ? `Saved from ${esc(item.source.world)} at ${item.source.x}, ${item.source.y}, ${item.source.z}` : '';
    info.innerHTML = `
      <input class="text lib-name" name="lib-name" value="${esc(item.name)}" title="Rename" />
      <div class="cap">${item.sx}×${item.sy}×${item.sz} blocks (W×H×D) · ${item.count.toLocaleString()} blocks${src ? `<br />${src}` : ''}<br />
        The gold block is its lowest north-west corner. When placed, it starts at the selection's yellow corner and grows away from you.</div>
      ${this.message ? `<div class="note">${esc(this.message)}</div>` : ''}
      ${item.plan ? `
      <div class="lbl">Made by Opus</div>
      <div class="lib-prompt" data-plan-prompt>…</div>
      <div class="row"><button data-act="plan" title="See and edit the plan Opus wrote">View / edit plan</button></div>` : ''}
      <hr class="rule" />
      <div class="row">
        <button data-act="place" class="primary">Place in world</button>
        <button data-act="close">Close</button>
        <span class="spacer"></span>
        <button data-act="delete" class="danger">Delete</button>
      </div>
      <div class="row">
        <button data-act="export" title="Download this item as a backup file, for this site or the mod">Export .zip</button>
        <button data-act="export-nbt" title="Download this item as a Minecraft structure file, for structure blocks, /place template and other tools">Export .nbt</button>
      </div>`;
    if (item.plan) {
      void this.library.plan(item.id).then((plan) => {
        const el = info.querySelector('[data-plan-prompt]');
        if (el) el.textContent = plan?.prompt ? `“${plan.prompt}”` : '(no request saved)';
      });
    }
  }
}
