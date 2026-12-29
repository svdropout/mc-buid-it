// Lists block types with show/hide toggles, outlines through walls, and quick presets.

import { blockInfo, displayName } from '../world/blocks';
import { ICONS } from './icons';
import { isLoot, isOre, outlineColor } from '../world/outline';
import { Panel } from './panel';

const TERRAIN = [
  'stone', 'deepslate', 'dirt', 'grass_block', 'sand', 'sandstone', 'gravel', 'granite', 'diorite',
  'andesite', 'tuff', 'calcite', 'netherrack', 'basalt', 'blackstone', 'end_stone', 'water', 'lava',
  'bedrock', 'clay', 'coarse_dirt', 'podzol', 'mud', 'red_sand', 'red_sandstone', 'terracotta',
  'soul_sand', 'soul_soil', 'smooth_basalt', 'dripstone_block', 'snow_block', 'powder_snow', 'ice',
  'packed_ice', 'moss_block', 'rooted_dirt', 'magma_block', 'crimson_nylium', 'warped_nylium',
].map((n) => 'minecraft:' + n);
const KEEP_FOR_ORES = /(_ore$|ancient_debris|spawner|chest|amethyst|raw_.*_block)/;

export class BlockPanel {
  readonly el: HTMLDivElement;
  /** The column of panels above the block list (the Info panel is added here too). */
  readonly top: HTMLDivElement;
  readonly viewPanel = new Panel('blocks-view', 'View', 'view', true);
  private list: HTMLDivElement;
  private search: HTMLInputElement;
  private names = new Set<string>();
  private counts: Record<string, number> = {};
  hidden = new Set<string>();
  onChange?: (hidden: Set<string>) => void;
  /** Block types outlined through walls. */
  outlined = new Set<string>();
  onOutline?: (outlined: Set<string>) => void;
  /** Called with the block to use for Fill → Block. */
  onUseForFill?: (name: string) => void;
  private renderQueued = false;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'panel blocks';
    this.el.innerHTML = `<div class="tab-panels"></div><div class="list"></div>`;
    this.top = this.el.querySelector('.tab-panels')!;
    this.viewPanel.body.innerHTML = `
      <input type="search" placeholder="Search blocks…" class="text search" />
      <div class="presets">
        <button data-p="all">Show all</button>
        <button data-p="terrain" title="Hide stone, dirt, water and other natural ground">Hide terrain</button>
        <button data-p="ores" title="Hide everything except ores, spawners and chests">Ores only</button>
      </div>
      <div class="presets outline-presets">
        <span class="lbl">Outline</span>
        <button data-o="ores" title="Outline every ore (and ancient debris) through walls">Ores</button>
        <button data-o="chests" title="Outline chests, barrels, shulker boxes, spawners and vaults through walls">Chests</button>
        <button data-o="clear" title="Stop outlining everything">Clear</button>
      </div>
      <div class="cap outline-info"></div>
      <div class="cap">Counts are for the area loaded around you. Click a block to show or hide it; shift-click to show only that block. At the end of a row, the checkered button uses the block for Fill, and the square outlines it through walls.</div>`;
    this.top.append(this.viewPanel.el);
    this.list = this.el.querySelector('.list')!;
    this.search = this.viewPanel.body.querySelector('.search')!;
    this.search.addEventListener('input', () => this.render());
    this.viewPanel.body.querySelector('.outline-presets')!.addEventListener('click', (e) => {
      const o = (e.target as HTMLElement).dataset.o;
      if (!o) return;
      if (o === 'clear') this.outlined.clear();
      else {
        const which = [...this.names].filter(o === 'ores' ? isOre : isLoot);
        for (const n of which) this.outlined.add(n);
        if (!which.length) { this.info('None in this world.'); return; }
      }
      this.outlineChanged();
    });
    this.viewPanel.body.querySelector('.presets')!.addEventListener('click', (e) => {
      const p = (e.target as HTMLElement).dataset.p;
      if (!p) return;
      if (p === 'all') this.hidden.clear();
      if (p === 'terrain') for (const n of TERRAIN) this.hidden.add(n);
      if (p === 'ores') this.hidden = new Set([...this.names].filter((n) => !KEEP_FOR_ORES.test(n)));
      this.changed();
    });
    this.list.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('.row');
      if (!row) return;
      const name = row.dataset.name!;
      if ((e.target as HTMLElement).closest('.fill-btn')) { this.onUseForFill?.(name); return; }
      if ((e.target as HTMLElement).closest('.outline-btn')) {
        if (!this.outlined.delete(name)) this.outlined.add(name);
        this.outlineChanged();
        return;
      }
      if ((e as MouseEvent).shiftKey) {
        this.hidden = new Set([...this.names].filter((n) => n !== name));
      } else if (this.hidden.has(name)) this.hidden.delete(name);
      else this.hidden.add(name);
      this.changed();
    });
  }

  addNames(names: Iterable<string>): void {
    for (const n of names) this.names.add(n);
    this.queueRender();
  }

  setCounts(counts: Record<string, number>): void {
    this.counts = counts;
    for (const n of Object.keys(counts)) this.names.add(n);
    this.queueRender();
  }

  /** Every block name seen in the world so far. */
  allNames(): string[] {
    return [...this.names];
  }

  /** How many of this block are in the loaded area. */
  count(name: string): number {
    return this.counts[name] ?? 0;
  }

  hide(name: string): void {
    this.hidden.add(name);
    this.changed();
  }

  /** Hide every block type except this one. */
  solo(name: string): void {
    this.names.add(name);
    this.hidden = new Set([...this.names].filter((n) => n !== name));
    this.changed();
  }

  reset(): void {
    this.names.clear();
    this.counts = {};
    this.hidden.clear();
    this.outlined.clear();
    this.outlineChanged();
  }

  /** How many blocks are outlined, and how many there were to choose from. */
  setFound(shown: number, total: number): void {
    const n = this.outlined.size, types = `(${n} type${n === 1 ? '' : 's'})`;
    this.info(!n ? '' : !total ? `None of those within 4 chunks of you ${types}.`
      : total > shown ? `Outlining the nearest ${shown.toLocaleString()} of ${total.toLocaleString()} ${types}.`
        : `Outlining ${total.toLocaleString()} ${types}.`);
  }

  private info(text: string): void {
    const el = this.viewPanel.body.querySelector<HTMLElement>('.outline-info')!;
    el.textContent = text;
    el.hidden = !text;
  }

  private outlineChanged(): void {
    this.render();
    this.setFound(0, 0);
    if (this.outlined.size) this.info('Looking…');
    this.onOutline?.(this.outlined);
  }

  private changed(): void {
    this.render();
    this.onChange?.(this.hidden);
  }

  private queueRender(): void {
    if (this.renderQueued) return;
    this.renderQueued = true;
    setTimeout(() => { this.renderQueued = false; this.render(); }, 150);
  }

  private render(): void {
    const q = this.search.value.trim().toLowerCase().replace(/\s+/g, '_');
    const rows = [...this.names]
      .filter((n) => !q || n.includes(q))
      .sort((a, b) => (this.counts[b] ?? 0) - (this.counts[a] ?? 0) || a.localeCompare(b));
    const hiddenCount = [...this.hidden].filter((n) => this.names.has(n)).length;
    const html = rows.map((n) => {
      const [r, g, b] = blockInfo(n).color;
      const off = this.hidden.has(n);
      const c = this.counts[n], on = this.outlined.has(n);
      const line = on ? outlineColor(n, [r, g, b]).map((v) => Math.round(v * 255)).join(',') : '';
      return `<div class="row${off ? ' off' : ''}" data-name="${n}">
        <span class="check">${off ? '' : '✓'}</span>
        <span class="swatch" style="background:rgb(${r},${g},${b})"></span>
        <span class="name">${displayName(n)}</span>
        <span class="count">${c ? c.toLocaleString() : ''}</span>
        <button class="fill-btn" aria-label="Use ${displayName(n)} for Fill" title="Use for Fill: makes this the block for Build → Fill → Block">${ICONS.fill}</button>
        <button class="outline-btn${on ? ' on' : ''}"${on ? ` style="--c:rgb(${line})"` : ''} aria-pressed="${on}" aria-label="Outline ${displayName(n)}" title="${on ? 'Stop outlining' : 'Outline through walls'}"></button>
      </div>`;
    }).join('');
    this.list.innerHTML = html || '<div class="empty">No blocks yet. Open a world to begin.</div>';
    this.el.dataset.summary = hiddenCount ? `${this.names.size - hiddenCount}/${this.names.size}` : '';
    this.el.dispatchEvent(new CustomEvent('summary'));
  }
}
