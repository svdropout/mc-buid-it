// Your selection, saved spots and landmarks, with category filters, distances, and directions to a
// chosen target.

import { bearing, compass, convert, directions, horizontalDistance } from '../nav';
import type { CameraState } from '../render/viewer';
import { CATEGORIES, CATEGORY, Landmark } from '../world/landmarks';
import { DIM_LABEL } from '../world/types';
import { Panel } from './panel';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export class PlacesPanel {
  readonly el: HTMLDivElement;
  /** The column of panels above the results (the Info panel is added here too). */
  readonly top: HTMLDivElement;
  readonly filterPanel = new Panel('places-filter', 'Filter', 'filter', true);
  readonly spotPanel = new Panel('places-spot', 'Save a spot', 'anchor', true);
  private cats: HTMLDivElement;
  private list: HTMLDivElement;
  private route: HTMLDivElement;
  landmarks: Landmark[] = [];
  visible = new Set(CATEGORIES.filter((c) => c.on).map((c) => c.id));
  target: Landmark | null = null;
  /** The build selection, pinned at the top of the list. */
  private selection: Landmark | null = null;
  private cam: CameraState | null = null;
  private lastRender = 0;

  onTarget?: (l: Landmark | null) => void;
  onFly?: (l: Landmark) => void;
  onVisible?: (cats: Set<string>) => void;
  /** Saves where you are; returns the new place's id. Throws if it can't. */
  onSaveSpot?: (name: string) => string;
  onDeleteSpot?: (l: Landmark) => void;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'panel places';
    this.el.innerHTML = `<div class="tab-panels"></div><div class="route"></div><div class="list"></div>`;
    this.top = this.el.querySelector('.tab-panels')!;
    this.filterPanel.body.innerHTML = '<div class="cats"></div>';
    this.spotPanel.body.innerHTML = `
      <div class="row save-spot">
        <input class="text" name="spot-name" placeholder="Name this spot" maxlength="80" autocomplete="off" aria-label="Spot name" />
        <button class="primary" data-act="save-spot" title="Saves where you are and which way you're looking, for this world">Save spot</button>
      </div>
      <div class="pmsg" hidden></div>`;
    this.top.append(this.filterPanel.el, this.spotPanel.el);
    const name = this.spotPanel.body.querySelector('input')!;
    this.spotPanel.body.querySelector('button')!.addEventListener('click', () => this.saveSpot(name));
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.saveSpot(name); });
    this.route = this.el.querySelector('.route')!;
    this.cats = this.filterPanel.body.querySelector('.cats')!;
    this.list = this.el.querySelector('.list')!;

    this.cats.addEventListener('click', (e) => {
      const chip = (e.target as HTMLElement).closest<HTMLElement>('.chip');
      if (!chip) return;
      const id = chip.dataset.cat!;
      if (this.visible.has(id)) this.visible.delete(id); else this.visible.add(id);
      this.onVisible?.(this.visible);
      this.render(true);
    });
    this.list.addEventListener('pointerdown', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('.row');
      if (!row) return;
      const l = row.dataset.id === 'selection' ? this.selection : this.landmarks.find((x) => x.id === row.dataset.id);
      if (l) this.select(l);
    });
    this.route.addEventListener('pointerdown', (e) => {
      const act = (e.target as HTMLElement).dataset.act;
      if (act === 'fly' && this.target) this.onFly?.(this.target);
      if (act === 'clear') this.select(null);
      if (act === 'delete' && this.target) this.onDeleteSpot?.(this.target);
    });
  }

  private saveSpot(name: HTMLInputElement): void {
    const msg = this.spotPanel.body.querySelector<HTMLElement>('.pmsg')!;
    try {
      const id = this.onSaveSpot?.(name.value);
      const l = this.landmarks.find((x) => x.id === id);
      if (!l) return;
      name.value = '';
      msg.textContent = `Saved "${l.title}" at ${l.x}, ${l.y}, ${l.z}.`;
      this.select(l);
    } catch (err) {
      msg.textContent = (err as Error).message;
    }
    msg.hidden = false;
  }

  /** Another world is open. */
  reset(): void {
    this.spotPanel.body.querySelector<HTMLElement>('.pmsg')!.hidden = true;
    this.select(null);
  }

  /** The build selection, or null for none. */
  setSelection(l: Landmark | null): void {
    if (JSON.stringify(l) === JSON.stringify(this.selection)) return;
    this.selection = l;
    if (this.target?.id === 'selection') this.select(l);
    else this.render(true);
  }

  select(l: Landmark | null): void {
    this.target = l;
    this.onTarget?.(l);
    this.render(true);
  }

  setLandmarks(l: Landmark[]): void {
    this.landmarks = l;
    if (this.target && this.target.id !== 'selection') this.target = l.find((x) => x.id === this.target!.id) ?? null;
    this.render(true);
  }

  update(cam: CameraState): void {
    this.cam = cam;
    this.render(false);
  }

  private render(force: boolean): void {
    const now = performance.now();
    if (!force && now - this.lastRender < 400) return;
    this.lastRender = now;
    const cam = this.cam;

    // Category chips with counts.
    const counts: Record<string, number> = {};
    for (const l of this.landmarks) counts[l.cat] = (counts[l.cat] ?? 0) + 1;
    this.cats.innerHTML = CATEGORIES.filter((c) => counts[c.id] || c.on).map((c) =>
      `<span class="chip${this.visible.has(c.id) ? ' on' : ''}" data-cat="${c.id}" style="--c:${c.color}">
        <b>${c.glyph}</b> ${c.label} <em>${counts[c.id] ?? 0}</em></span>`).join('');

    // Rows, nearest first.
    const place = (l: Landmark) => {
      if (!cam) return { l, d: 0, rel: 0, dir: '' };
      const here = convert(cam, l.dim);
      const d = horizontalDistance(here, l);
      const b = bearing(l.x - here.x, l.z - here.z);
      return { l, d, rel: b - cam.yaw, dir: compass(b) };
    };
    const rows = this.landmarks
      .filter((l) => this.visible.has(l.cat) || l.id === this.target?.id)
      .map(place)
      .sort((a, b) => (a.l.dim === cam?.dim ? 0 : 1) - (b.l.dim === cam?.dim ? 0 : 1) || a.d - b.d)
      .slice(0, 300);
    if (this.selection) rows.unshift(place(this.selection));

    this.list.innerHTML = rows.map(({ l, d, rel, dir }) => {
      const c = CATEGORY[l.cat];
      const other = cam && l.dim !== cam.dim ? `<span class="dimtag">${DIM_LABEL[l.dim]}</span>` : '';
      return `<div class="row${l.id === this.target?.id ? ' sel' : ''}" data-id="${l.id}">
        <span class="glyph" style="background:${c?.color}">${c?.glyph ?? '?'}</span>
        <span class="info"><span class="title">${esc(l.title)}${other}</span>
          <span class="sub">${l.detail ? esc(l.detail) + ' · ' : ''}${l.x}, ${l.y}, ${l.z}</span></span>
        <span class="dist"><span class="arrow" style="transform:rotate(${rel}deg)">↑</span>
          ${Math.round(d).toLocaleString()}m<small>${dir}</small></span>
      </div>`;
    }).join('') || '<div class="empty">No places found yet. Landmarks appear once the world is scanned; only areas that have been generated in-game are known.</div>';

    // Directions to the target.
    const t = this.target;
    if (!t || !cam) {
      this.route.innerHTML = '';
      this.route.hidden = true;
      return;
    }
    this.route.hidden = false;
    const steps = directions(cam, t);
    this.route.innerHTML = `
      <div class="route-head">
        <span class="glyph" style="background:${CATEGORY[t.cat]?.color}">${CATEGORY[t.cat]?.glyph}</span>
        <b>${esc(t.title)}</b><span class="muted">${DIM_LABEL[t.dim]}</span>
      </div>
      <ol>${steps.map((s) => `<li>${s}</li>`).join('')}</ol>
      <div class="route-actions"><button data-act="fly">Fly there</button><button data-act="clear">Clear</button>${t.cat === 'spot' ? '<button data-act="delete" class="danger">Delete spot</button>' : ''}</div>`;
  }
}
