import './style.css';
import { Editor } from './build/editor';
import { requestWriteAccess, saveEdits } from './build/save';
import { Library } from './library/library';
import { LibrarySync } from './library/sync';
import { account } from './cloud/account';
import { AccountMenu } from './ui/account';
import { PreviewScene, renderThumbnail } from './render/preview';
import { EYE_HEIGHT, anchorOf, relDims, viewOf } from './build/box';
import { compass } from './nav';
import { Viewer } from './render/viewer';
import { BlockPanel } from './ui/blockPanel';
import { BuildPanels } from './ui/buildPanels';
import { LibraryPanel } from './ui/libraryPanel';
import { Minimap } from './ui/minimap';
import { Panel } from './ui/panel';
import { PlacesPanel } from './ui/placesPanel';
import { ICONS } from './ui/icons';
import { WorkerPool } from './worker/pool';
import { blockInfo, displayName } from './world/blocks';
import { Landmark, landmarksFromScan, landmarksFromWorld } from './world/landmarks';
import { Spots } from './world/spots';
import { WorldFiles, fromDirectoryHandle, fromDrop, fromFileList, fromUrl, fromZip, readWorldInfo, regionBlobs } from './world/source';
import { BlockPick, DIMENSIONS, DIM_LABEL, Dimension, WorldInfo } from './world/types';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

const pool = new WorkerPool();
const view = $('#view');
const viewer = new Viewer(view, pool);
const minimap = new Minimap();
const blocks = new BlockPanel();
const places = new PlacesPanel();
const tabBody = $('#tab-body');
const editor = new Editor(pool);
const library = new Library();
library.thumbnailer = (clip) => renderThumbnail(viewer.renderer, clip);
const preview = new PreviewScene(viewer.renderer.domElement, view);
const libraryPanel = new LibraryPanel(library, preview);
view.appendChild(libraryPanel.previewBar);
view.appendChild(libraryPanel.planEditor.el);
const build = new BuildPanels({
  editor, pool, viewer, library,
  dim: () => viewer.dim,
  camera: () => viewer.state(),
  save: () => saveToWorld(),
  blockNames: () => blocks.allNames(),
  worldName: () => world?.name ?? 'Unknown world',
  seed: () => world?.seed,
  flyBack: () => flyToSelection(),
  toast: (text) => showToast(text),
});
tabBody.append(places.el, blocks.el, libraryPanel.el);
blocks.el.hidden = true;
libraryPanel.setVisible(false);

// Info (where you are) is the first panel on Places, Blocks and Build, and Map follows it on Places and Blocks:
// showTab() moves them into the open tab.
// The Build tab is a column of collapsible panels: Info, editing, then the map.
const mapPanel = new Panel('map', 'Map', 'map', true);
mapPanel.body.append(minimap.el);
const infoPanel = new Panel('info', 'Info', 'info', true);
const hud = document.createElement('div');
hud.className = 'hud';
hud.innerHTML = '<div class="muted">Open a world to see where you are.</div>';
infoPanel.body.append(hud);
const column = document.createElement('div');
column.className = 'panels';
column.append(infoPanel.el, ...Object.values(build.panels).map((p) => p.el), mapPanel.el);
column.hidden = true;
tabBody.append(column);
$('#world-name').after(build.changesEl);
libraryPanel.onPreview = (on) => {
  viewer.setPreview(on ? preview : null);
  view.classList.toggle('previewing', on);
  if (on) showCard(null);
};
libraryPanel.onPlace = (id) => { setCollapsed(false); showTab('build'); build.startPlacing(id); };
libraryPanel.onSave = (from, name) => build.saveToLibrary(from, name);
build.onState = () => {
  libraryPanel.setSavable(build.savable);
  const s = build.placed;
  places.setSelection(s && {
    id: 'selection', cat: 'selection', title: 'Your selection', detail: relDims(s.box, s.facing).join(' × '),
    dim: s.dim, ...anchorOf(s.box, s.facing),
  });
};
build.onState();
// Accounts: sync starts once the library has loaded from this browser.
const sync = new LibrarySync(library);
const accountMenu = new AccountMenu(sync);
$('#account-slot').replaceWith(accountMenu.el);
sync.subscribe(() => libraryPanel.setSync(sync.state.text, sync.state.error));
account.subscribe(() => build.refreshDesigner());
void library.load();
editor.onTouched = (dim, positions) => {
  viewer.invalidateChunks(dim, positions);
  refreshMap(dim, positions);
};

/** Recolours the map under an edit (bounding box of the changed columns). */
async function refreshMap(dim: Dimension, positions: Int32Array): Promise<void> {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], z = positions[i + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  if (x0 > x1) return;
  try {
    minimap.applyPatch(await pool.mapPatch(dim, x0, z0, x1, z1));
  } catch (err) {
    console.error('Map refresh failed', err);
  }
}

const status = $('#status');
const dimSelect = $<HTMLSelectElement>('#dim');

// ---- app state ----------------------------------------------------------------

let world: WorldInfo | null = null;
/** Set when the world was opened with write access (Chrome/Edge), so edits can be saved in place. */
let worldHandle: FileSystemDirectoryHandle | null = null;
let loadId = 0;
const available: Record<Dimension, number[]> = { overworld: [], nether: [], end: [] };

/** This world's saved spots, and everything else found in it. */
let spots: Spots | null = null;
let found: Landmark[] = [];

function setLandmarks(l: Landmark[]): void {
  found = l;
  const next = [...(spots?.landmarks() ?? []), ...l];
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
  build.dimensionChanged();
  viewer.addAvailable(available[dim]);
  minimap.dim = dim;
  dimSelect.value = dim;
}

// ---- loading a world ------------------------------------------------------------

async function loadWorld(files: WorldFiles, handle: FileSystemDirectoryHandle | null = null): Promise<void> {
  const id = ++loadId;
  worldHandle = handle;
  editor.reset();
  build.reset();
  status.textContent = 'Reading world…';
  const info = await readWorldInfo(files);
  world = info;
  await pool.init(regionBlobs(files));
  if (id !== loadId) return;

  $('#welcome').hidden = true;
  $('#world-name').innerHTML = `<b>${escapeHtml(info.name)}</b> <span class="muted">${escapeHtml(info.version)}</span>`;
  document.title = `${info.name} · Rusty Build It`;

  for (const d of DIMENSIONS) available[d] = [];
  viewer.resetWorld();
  minimap.clear();
  blocks.reset();
  setCut(null);
  await pool.setView([], null);
  places.reset();
  spots = new Spots(info, localStorage);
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
  const scanned: Landmark[] = [];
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
        scanned.push(...landmarksFromScan(r.structures, r.spawners));
      } catch (err) {
        console.error(`Region ${job.dim} ${job.rx},${job.rz} failed`, err);
      }
      done++;
      status.textContent = done < total ? `Scanning regions ${done}/${total}…` : '';
      if (performance.now() - lastPublish > 600 || done === total) {
        lastPublish = performance.now();
        setLandmarks([...landmarksFromWorld(info), ...scanned]);
      }
    }
  };
  await Promise.all(Array.from({ length: pool.size }, worker));
  if (id === loadId && total === 0) status.textContent = 'No region files scanned in this world.';
}

function confirmDiscard(): boolean {
  return !editor.changedRegions.length || confirm('You have unsaved build changes. Open another world and discard them?');
}

async function guardedLoad(get: () => Promise<WorldFiles> | WorldFiles, handle: FileSystemDirectoryHandle | null = null): Promise<void> {
  if (!confirmDiscard()) return;
  try {
    await loadWorld(await get(), handle);
  } catch (err) {
    console.error(err);
    status.textContent = '';
    alert((err as Error).message || String(err));
  }
}

// ---- wiring ---------------------------------------------------------------------

// Chrome/Edge can open the folder with write access, so build changes can be saved in place.
$('#open-folder-btn').addEventListener('click', async (e) => {
  if (!window.showDirectoryPicker) return; // falls through to the plain folder input
  e.preventDefault();
  try {
    const handle = await window.showDirectoryPicker({ id: 'mc-world', mode: 'read' });
    guardedLoad(() => fromDirectoryHandle(handle), handle);
  } catch (err) {
    if ((err as Error).name !== 'AbortError') alert((err as Error).message);
  }
});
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
  if (!e.dataTransfer) return;
  const dt = e.dataTransfer, files = [...dt.files];
  if (files.some((f) => /\.nbt$/i.test(f.name))) { // structures go in the library
    setCollapsed(false);
    showTab('library');
    void libraryPanel.importFiles(files);
  } else guardedLoad(() => fromDrop(dt));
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

let currentTab = 'places';
let collapsed = false;
function showTab(tab: string): void {
  currentTab = tab;
  localStorage.setItem('mcb-tab', tab);
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.tab === tab));
  if (tab === 'library') showCard(null);
  // (Library has no Info: it parks in the hidden Build column.)
  const infoHost = tab === 'places' ? places.top : tab === 'blocks' ? blocks.top : column;
  infoHost.prepend(infoPanel.el);
  // The map sits under Info on Places and Blocks, and at the bottom of the Build column.
  if (tab === 'places' || tab === 'blocks') infoPanel.el.after(mapPanel.el);
  else column.append(mapPanel.el);
  places.el.hidden = tab !== 'places';
  blocks.el.hidden = tab !== 'blocks';
  column.hidden = tab !== 'build';
  libraryPanel.setVisible(tab === 'library');
  build.setShown(tab === 'build' && !collapsed);
  $('#help-build').hidden = tab !== 'build' || collapsed;
}
// The control at the end of the tab bar shrinks the side panel to a thin strip, and back.
const collapseBtn = $<HTMLButtonElement>('#collapse');
function setCollapsed(on: boolean): void {
  collapsed = on;
  localStorage.setItem('mcb-sidebar-collapsed', on ? '1' : '');
  $('.sidebar').classList.toggle('collapsed', on);
  collapseBtn.innerHTML = on ? ICONS.sideClosed : ICONS.sideOpen;
  collapseBtn.title = on ? 'Show the side panel' : 'Hide the side panel';
  collapseBtn.setAttribute('aria-expanded', String(!on));
  build.setShown(currentTab === 'build' && !on);
  $('#help-build').hidden = currentTab !== 'build' || on;
}
collapseBtn.addEventListener('click', () => setCollapsed(!collapsed));
document.querySelector('.tabs')!.addEventListener('click', (e) => {
  const tab = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]')?.dataset.tab;
  if (tab) showTab(tab);
});

blocks.onChange = () => applyView();
blocks.el.addEventListener('summary', () => { $('#block-summary').textContent = blocks.el.dataset.summary ?? ''; });
blocks.onUseForFill = (name) => { showTab('build'); build.useForFill(name); };
blocks.onOutline = (names) => viewer.outlines.setNames(names);
viewer.outlines.onFound = (shown, total) => blocks.setFound(shown, total);
viewer.onCounts = (c) => blocks.setCounts(c);

places.onVisible = setVisibleCats;
places.onTarget = (l) => {
  viewer.setTarget(l?.id === 'selection' ? null : l); // it has its own outline
  minimap.target = l;
};
places.onSaveSpot = (name) => {
  if (!spots) throw new Error('Open a world first.');
  let spot;
  try {
    spot = spots.add(name, viewer.state());
  } catch {
    throw new Error('Couldn\'t save the spot: this browser isn\'t letting the site store anything more.');
  }
  setLandmarks(found);
  return spot.id;
};
places.onDeleteSpot = (l) => {
  if (!confirm(`Delete the spot "${l.title}"?`)) return;
  spots?.remove(l.id);
  places.select(null);
  setLandmarks(found);
};

/** Back to the selection, a few blocks out from its front, with all of it in view. */
function flyToSelection(): void {
  const s = build.placed;
  if (viewer.previewing) return;
  if (!s) { showToast('Nothing selected to fly back to.'); return; }
  if (s.dim !== viewer.dim) setDimension(s.dim, false);
  if (cutY !== null && cutY < s.box.y) { setCut(null); applyView(); }
  const v = viewOf(s.box, s.facing);
  viewer.setView(v.x + 0.5, v.y + EYE_HEIGHT, v.z + 0.5, v.yaw, (v.pitch * Math.PI) / 180);
}

places.onFly = (l) => {
  if (l.id === 'selection') { flyToSelection(); return; }
  const spot = spots?.get(l.id);
  if (spot) { // exactly as it was saved
    if (spot.dim !== viewer.dim) setDimension(spot.dim, false);
    viewer.setView(spot.x + 0.5, spot.y + 0.5, spot.z + 0.5, spot.yaw, spot.pitch);
    return;
  }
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
    ? `<div class="props">${p.props.split(',').map((kv) => `<code>${escapeHtml(kv)}</code>`).join('')}</div>`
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

// A short message over the 3D view, for what the shortcuts do.
const toast = document.createElement('div');
toast.className = 'toast';
toast.hidden = true;
toast.setAttribute('role', 'status');
view.append(toast);
let toastTimer = 0;
function showToast(text: string): void {
  toast.textContent = text;
  toast.hidden = !text;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { toast.hidden = true; }, 3000);
}

// On the Build tab a right-click in the world places the selection; elsewhere a click shows the block.
viewer.onBlockClick = (p) => showCard(p);
viewer.onAnchorClick = (p) => { if (build.handleClick(p)) showCard(null); };
viewer.onAirClick = (p) => build.handleAirClick(p);
viewer.onKey = (e) => build.handleKey(e);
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
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape') showCard(null);
});
window.addEventListener('beforeunload', (e) => {
  if (editor.changedRegions.length) e.preventDefault();
});

// ---- saving build changes ----------------------------------------------------------

async function saveToWorld(): Promise<void> {
  if (!world || !editor.changedRegions.length) return;
  const direct = await requestWriteAccess(worldHandle);
  const ok = confirm(direct
    ? 'Save your changes into the world folder?\n\n• Close the world in Minecraft first (or it will overwrite these changes).\n• The original region files are backed up to rusty-build-it-backups/ inside the world folder.'
    : worldHandle
      ? 'Write access to the world folder wasn\'t granted, so the changed region files will download as a zip instead.\n\nClose the world in Minecraft, back up the world, then copy the zip\'s folders into it.'
      : 'Your browser can\'t write to the world folder, so the changed region files will download as a zip.\n\nClose the world in Minecraft, back up the world, then copy the zip\'s folders into it.');
  if (!ok) return;
  try {
    const r = await saveEdits(editor, pool, worldHandle, direct, world.name, (msg) => { status.textContent = msg; });
    status.textContent = '';
    const skipped = r.skipped ? `\n\n${r.skipped.toLocaleString()} changed blocks were in chunks Minecraft hasn't generated yet and weren't saved.` : '';
    alert(r.mode === 'folder'
      ? `Saved ${r.files.length} region file${r.files.length === 1 ? '' : 's'}. Backups are in ${r.backupFolder}.${skipped}`
      : `Downloaded ${r.files.length} region file${r.files.length === 1 ? '' : 's'} as a zip.${skipped}`);
  } catch (err) {
    console.error(err);
    status.textContent = '';
    alert(`Saving failed: ${(err as Error).message}. Nothing was changed in the world.`);
  }
}
document.addEventListener('pointerlockchange', () => {
  crosshair.hidden = document.pointerLockElement !== viewer.renderer.domElement;
});

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

// Restore the side panel as it was left. This runs last, once everything it touches (the block
// card, the library preview) is set up.
setCollapsed(localStorage.getItem('mcb-sidebar-collapsed') === '1');
{
  const saved = localStorage.getItem('mcb-tab');
  showTab(saved && document.querySelector(`.tabs [data-tab="${saved}"]`) ? saved : 'places');
}

// ?world=<url to a .zip> loads a world straight away (handy for testing and sharing).
const worldUrl = new URLSearchParams(location.search).get('world');
if (worldUrl) guardedLoad(() => fromUrl(worldUrl));

// Handy for debugging in the browser console during development.
if (import.meta.env.DEV) Object.assign(window, { buildit: { viewer, editor, pool, build, minimap, library, libraryPanel, preview, sync, account } });
