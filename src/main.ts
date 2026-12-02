import './style.css';
import { compass } from './nav';
import { Viewer } from './render/viewer';
import { BlockPanel } from './ui/blockPanel';
import { Minimap } from './ui/minimap';
import { PlacesPanel } from './ui/placesPanel';
import { WorkerPool } from './worker/pool';
import { blockInfo, displayName } from './world/blocks';
import { Landmark, landmarksFromScan, landmarksFromWorld } from './world/landmarks';
import { WorldFiles, fromDrop, fromFileList, fromUrl, fromZip, readWorldInfo, regionBlobs } from './world/source';
import { BlockPick, DIMENSIONS, DIM_LABEL, Dimension, WorldInfo } from './world/types';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

const pool = new WorkerPool();
const view = $('#view');
const viewer = new Viewer(view, pool);
const minimap = new Minimap();
view.appendChild(minimap.el);
const blocks = new BlockPanel();
const places = new PlacesPanel();
const tabBody = $('#tab-body');
tabBody.append(places.el, blocks.el);
blocks.el.hidden = true;

const status = $('#status');
const hud = $('#hud');
const dimSelect = $<HTMLSelectElement>('#dim');

// ---- app state ----------------------------------------------------------------

let world: WorldInfo | null = null;
let loadId = 0;
const available: Record<Dimension, number[]> = { overworld: [], nether: [], end: [] };

function setLandmarks(next: Landmark[]): void {
  viewer.landmarks = next;
  minimap.landmarks = next;
  places.setLandmarks(next);
}

function setVisibleCats(cats: Set<string>): void {
  viewer.visibleCats = cats;
  minimap.visibleCats = cats;
}
setVisibleCats(places.visible);

function setDimension(dim: Dimension, convertPosition = true): void {
  const prev = viewer.dim;
  if (convertPosition && prev !== dim) {
    const p = viewer.state();
    const f = prev === 'overworld' && dim === 'nether' ? 1 / 8 : prev === 'nether' && dim === 'overworld' ? 8 : 1;
    if (dim === 'end' || prev === 'end') viewer.setPosition(0, 80, 0);
    else viewer.setPosition(p.x * f, dim === 'nether' ? 70 : Math.max(p.y, 64), p.z * f);
  }
  viewer.setDimension(dim);
  showCard(null);
  viewer.addAvailable(available[dim]);
  minimap.dim = dim;
  dimSelect.value = dim;
}

// ---- loading a world ------------------------------------------------------------

async function loadWorld(files: WorldFiles): Promise<void> {
  const id = ++loadId;
  status.textContent = 'Reading world…';
  const info = await readWorldInfo(files);
  world = info;
  await pool.init(regionBlobs(files));
  if (id !== loadId) return;

  $('#welcome').hidden = true;
  hud.hidden = false;
  $('#world-name').innerHTML = `<b>${escapeHtml(info.name)}</b> <span class="muted">${escapeHtml(info.version)}</span>`;
  document.title = `${info.name} · MC Buildit`;

  for (const d of DIMENSIONS) available[d] = [];
  viewer.resetWorld();
  minimap.clear();
  blocks.reset();
  setCut(null);
  await pool.setView([], null);
  places.select(null);
  setLandmarks(landmarksFromWorld(info));

  // Start above the player (or spawn), facing the way they were facing.
  const player = info.players[0];
  const start = player ?? { ...info.spawn, yaw: 0 };
  setDimension(start.dim, false);
  viewer.yaw = (((start.yaw + 180) % 360) + 360) % 360; // Minecraft yaw 0 = south
  viewer.pitch = -0.45;
  viewer.setPosition(start.x, start.y + 18, start.z);

  await scanAll(info, id, start);
}

async function scanAll(info: WorldInfo, id: number, near: { x: number; z: number; dim: Dimension }): Promise<void> {
  // Scan the starting dimension first, nearest regions first.
  const jobs: { dim: Dimension; rx: number; rz: number; d: number }[] = [];
  for (const dim of DIMENSIONS) {
    for (const key of info.regions[dim]) {
      const [rx, rz] = key.split(',').map(Number);
      const f = dim === 'nether' && near.dim === 'overworld' ? 8 : 1;
      const d = Math.hypot(rx * 512 * f + 256 - near.x, rz * 512 * f + 256 - near.z) + (dim === near.dim ? 0 : 1e9);
      jobs.push({ dim, rx, rz, d });
    }
  }
  jobs.sort((a, b) => a.d - b.d);
  const total = jobs.length;
  let done = 0;
  const found: Landmark[] = [];
  let lastPublish = 0;

  const worker = async () => {
    for (;;) {
      const job = jobs.shift();
      if (!job || id !== loadId) return;
      try {
        const r = await pool.scan(job.dim, job.rx, job.rz);
        if (id !== loadId) return;
        available[r.dim].push(...r.chunks);
        if (r.dim === viewer.dim) viewer.addAvailable(r.chunks);
        if (r.map) minimap.addTile(r.dim, r.rx, r.rz, r.map, r.heights);
        blocks.addNames(r.blockNames);
        found.push(...landmarksFromScan(r.structures, r.spawners));
      } catch (err) {
        console.error(`Region ${job.dim} ${job.rx},${job.rz} failed`, err);
      }
      done++;
      status.textContent = done < total ? `Scanning regions ${done}/${total}…` : '';
      if (performance.now() - lastPublish > 600 || done === total) {
        lastPublish = performance.now();
        setLandmarks([...landmarksFromWorld(info), ...found]);
      }
    }
  };
  await Promise.all(Array.from({ length: pool.size }, worker));
  if (id === loadId && total === 0) status.textContent = 'No region files found in this world.';
}

async function guardedLoad(get: () => Promise<WorldFiles> | WorldFiles): Promise<void> {
  try {
    await loadWorld(await get());
  } catch (err) {
    console.error(err);
    status.textContent = '';
    alert((err as Error).message || String(err));
  }
}

// ---- wiring ---------------------------------------------------------------------

$<HTMLInputElement>('#open-folder').addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement;
  if (input.files?.length) guardedLoad(() => fromFileList(input.files!));
  input.value = '';
});
$<HTMLInputElement>('#open-zip').addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  if (f) guardedLoad(async () => fromZip(await f.arrayBuffer()));
  input.value = '';
});

const drop = $('#drop');
window.addEventListener('dragover', (e) => { e.preventDefault(); drop.hidden = false; });
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) drop.hidden = true; });
window.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.hidden = true;
  if (e.dataTransfer) { const dt = e.dataTransfer; guardedLoad(() => fromDrop(dt)); }
});

dimSelect.addEventListener('change', () => setDimension(dimSelect.value as Dimension));

const rd = $<HTMLInputElement>('#render-dist');
rd.addEventListener('input', () => {
  viewer.setRenderDistance(Number(rd.value));
  $('#render-dist-val').textContent = rd.value;
});

// Cross-section: leave out every block above a height. Rebuilding meshes is
// debounced so dragging the slider stays smooth.
const cut = $<HTMLInputElement>('#cut-y');
let cutY: number | null = null;
let viewTimer = 0;
function applyView(): void {
  clearTimeout(viewTimer);
  viewTimer = window.setTimeout(async () => {
    await pool.setView([...blocks.hidden], cutY);
    viewer.invalidateMeshes();
  }, 120);
}
function setCut(y: number | null): void {
  cutY = y;
  cut.value = String(y ?? 321);
  $('#cut-y-val').textContent = y === null ? 'off' : String(y);
}
cut.addEventListener('input', () => {
  const v = Number(cut.value);
  setCut(v > 320 ? null : v);
  applyView();
});

document.querySelector('.tabs')!.addEventListener('click', (e) => {
  const tab = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]')?.dataset.tab;
  if (!tab) return;
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.tab === tab));
  places.el.hidden = tab !== 'places';
  blocks.el.hidden = tab !== 'blocks';
});

blocks.onChange = () => applyView();
blocks.el.addEventListener('summary', () => { $('#block-summary').textContent = blocks.el.dataset.summary ?? ''; });
viewer.onCounts = (c) => blocks.setCounts(c);

places.onVisible = setVisibleCats;
places.onTarget = (l) => {
  viewer.setTarget(l);
  minimap.target = l;
};
places.onFly = (l) => {
  if (l.dim !== viewer.dim) setDimension(l.dim, false);
  minimap.dim = l.dim;
  const surface = l.dim === 'overworld' ? minimap.heightAt(l.x, l.z) : null;
  if (surface !== null && l.y < surface - 8) {
    // Underground: cut the ground away above it so it's visible from the air.
    setCut(l.y + 6);
    applyView();
    viewer.flyTo(l.x, l.y, l.z, l.y + 34);
  } else {
    if (cutY !== null && cutY < l.y) { setCut(null); applyView(); }
    viewer.flyTo(l.x, l.y, l.z);
  }
};
minimap.onSelect = (l) => places.select(l);
minimap.onPick = (x, z) => {
  const p = viewer.state();
  viewer.setPosition(x, p.y, z);
};

viewer.onProgress = (ready, wanted) => {
  if (!world || status.textContent?.startsWith('Scanning')) return;
  status.textContent = ready < wanted ? `Loading chunks ${ready}/${wanted}` : '';
};

let lastHud = 0;
viewer.onFrame = (s) => {
  minimap.cam = s;
  places.update(s);
  const now = performance.now();
  if (now - lastHud < 100 || !world) return;
  lastHud = now;
  const f = compass(s.yaw);
  hud.innerHTML = `
    <div><b>${DIM_LABEL[s.dim]}</b></div>
    <div class="xyz">X ${Math.floor(s.x)} &nbsp;Y ${Math.floor(s.y)} &nbsp;Z ${Math.floor(s.z)}</div>
    <div>Facing <b>${f}</b> · chunk ${Math.floor(s.x / 16)}, ${Math.floor(s.z / 16)}</div>
    <div class="muted">Speed ${Math.round(viewer.speed)} blocks/s</div>`;
};

// ---- block under the cursor ---------------------------------------------------

const tip = document.createElement('div');
tip.className = 'block-tip';
tip.hidden = true;
const card = document.createElement('div');
card.className = 'block-card';
card.hidden = true;
const crosshair = document.createElement('div');
crosshair.className = 'crosshair';
crosshair.hidden = true;
view.append(tip, card, crosshair);

function swatch(name: string): string {
  const [r, g, b] = blockInfo(name).color;
  return `<span class="swatch" style="background:rgb(${r},${g},${b})"></span>`;
}

viewer.onHover = (p, sx, sy) => {
  if (!p) { tip.hidden = true; return; }
  tip.hidden = false;
  tip.innerHTML = `${swatch(p.name)}<b>${escapeHtml(displayName(p.name))}</b><span class="muted">${p.x}, ${p.y}, ${p.z}</span>`;
  // Keep the tooltip inside the view.
  const x = Math.min(sx + 16, view.clientWidth - tip.offsetWidth - 8);
  const y = Math.min(sy + 18, view.clientHeight - tip.offsetHeight - 8);
  tip.style.transform = `translate(${x}px, ${y}px)`;
};

let shown: BlockPick | null = null;
function showCard(p: BlockPick | null): void {
  shown = p;
  viewer.setSelected(p);
  if (!p) { card.hidden = true; return; }
  const count = blocks.count(p.name);
  const props = p.props
    ? `<div class="props">${p.props.split(', ').map((kv) => `<code>${escapeHtml(kv)}</code>`).join('')}</div>`
    : '';
  card.hidden = false;
  card.innerHTML = `
    <button class="close" data-act="close" title="Close">×</button>
    <div class="card-head">${swatch(p.name)}<b>${escapeHtml(displayName(p.name))}</b></div>
    <div class="muted id">${escapeHtml(p.name)}</div>
    ${props}
    <dl>
      <dt>Position</dt><dd>X ${p.x} · Y ${p.y} · Z ${p.z}</dd>
      <dt>Distance</dt><dd>${Math.round(p.distance)} blocks</dd>
      <dt>Nearby</dt><dd>${count ? count.toLocaleString() + ' in the loaded area' : '—'}</dd>
    </dl>
    <div class="card-actions">
      <button data-act="hide">Hide this block</button>
      <button data-act="solo">Show only this</button>
      <button data-act="copy">Copy coordinates</button>
    </div>`;
}

viewer.onBlockClick = (p) => showCard(p);
card.addEventListener('click', async (e) => {
  const act = (e.target as HTMLElement).dataset.act;
  if (!act || !shown) return;
  if (act === 'close') showCard(null);
  if (act === 'hide') { blocks.hide(shown.name); showCard(null); }
  if (act === 'solo') blocks.solo(shown.name);
  if (act === 'copy') {
    const btn = e.target as HTMLButtonElement;
    try {
      await navigator.clipboard.writeText(`${shown.x} ${shown.y} ${shown.z}`);
      btn.textContent = 'Copied';
    } catch {
      btn.textContent = `${shown.x} ${shown.y} ${shown.z}`;
    }
  }
});
window.addEventListener('keydown', (e) => { if (e.code === 'Escape') showCard(null); });
document.addEventListener('pointerlockchange', () => {
  crosshair.hidden = document.pointerLockElement !== viewer.renderer.domElement;
});

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

// ?world=<url to a .zip> loads a world straight away (handy for testing and sharing).
const worldUrl = new URLSearchParams(location.search).get('world');
if (worldUrl) guardedLoad(() => fromUrl(worldUrl));
