# MC Buildit

A browser tool for exploring Minecraft **Java Edition** worlds: fly around in 3D,
choose which block types to show, see where you are, and get directions to
landmarks such as spawn, fortresses, strongholds, monuments, dungeons and ancient cities.

Everything runs locally in the browser. World files are never uploaded.

## Run it

```bash
npm install
npm run dev        # http://localhost:5178
```

Click **Open world folder** and pick a save folder (the one containing `level.dat`):

- macOS: `~/Library/Application Support/minecraft/saves/<world>`
- Windows: `%appdata%\.minecraft\saves\<world>`

You can also drag a world folder or a `.zip` of one onto the page, or load a zip
by URL: `http://localhost:5178/?world=/path/to/world.zip`.

### Test world

`npm run test-world` writes a small synthetic world to `public/test-world.zip`
(terrain, caves, ores, a dungeon, stronghold, monument, ancient city, village and
a Nether fortress). Open `http://localhost:5178/?world=/test-world.zip`.

## Controls

| Action | Keys |
| --- | --- |
| Move | W A S D (or arrows) |
| Up / down | Space / Shift (or E / Q) |
| Move faster | hold Ctrl (or R) |
| Look | drag with the mouse; double-click to capture the mouse, Esc to release |
| Change speed | scroll wheel |

- **Places** tab: landmarks sorted by distance, with an arrow showing which way to
  turn. Pick one to get step-by-step directions (including Nether shortcuts and
  Overworld/Nether coordinate conversion), a beacon in 3D, and a route line on the map.
  **Fly there** moves the camera; for underground targets it also cuts away the
  ground above.
- **Blocks** tab: toggle any block type. Shift-click a row to show only that block.
  Presets: *Hide terrain* and *Ores only* (x-ray).
- **Cut above Y**: removes every block above a height, giving a cross-section.
- **Map**: drag to pan, scroll to zoom, click to move there, click a marker to select it.

## Build mode

Open the **Build** tab. The switch at the top decides what a click in the 3D view does:
**Select** or **Place**.

**Selecting.** Pick a shape (Rectangle, Sphere, Cone, Pyramid, Cylinder) and click a block
to place it. Set its corner and X/Y/Z size in the panel. Add more shapes with **Add**,
**Subtract** or **Intersect** to carve the selection (e.g. a box minus a sphere). The
"Clicked block is the shape's…" setting chooses whether the shape is centered on the block,
sits on top of it ("floor"), or digs down from it ("top").

**With a selection you can:**
- **Remove blocks:** set everything selected to air.
- **Copy:** put the selected blocks on the clipboard.
- **Move, rotate, flip:** shift the blocks by X/Y/Z, rotate 90/180/270° around the
  selection's center, and/or mirror them. Stairs, doors, logs and other oriented blocks are
  turned to match.
- **Save to library:** keep the selected blocks as a library item (see below).
- **Place (paste or library):** choose the clipboard or a library item, and rotation/flip.
  In **Place** mode, click a block: the item's anchor goes on it (the gold box), with a
  colored preview of the result. Adjust the anchor point if needed, then **Place**.
- **Fill**, in one of three ways:
  - **Block:** fill with any block (e.g. `stone`, `oak_planks`, `glass`). It can replace
    everything, only empty space, or only solid blocks.
  - **Land:** fill like natural ground: grass (or sand, snow…) where it meets the sky, a few
    layers of dirt, then stone (deepslate below Y 0). "Match surroundings" picks the material
    from the ground nearby. By default it only fills empty space, so it's handy for filling
    holes.
  - **Opus 5.5:** describe what to make (house, tower, cave, garden, or anything else).
    Claude Opus 5.5 designs it to fit the selected volume, the terrain and what's in there now,
    and only places blocks inside the selection's shape. To build on the ground, use a
    Rectangle with "floor" and click the ground; for a cave, select a volume underground.
    **Try another design** swaps in a new one.

Everything can be undone (Ctrl+Z / Ctrl+Shift+Z).

## Library

Save builds once and place them in any world.

1. **Save:** in the Build tab, select the build, type a name under "Selected blocks" and press
   **Save to library**. Empty (air) layers around it are trimmed.
2. **Preview:** open the **Library** tab and click an item. The 3D view switches to the item on
   its own: drag to orbit, right-drag to pan, scroll to zoom. **← Back to world** returns.
3. **Anchor:** the gold block is the anchor. When placing, the anchor goes on the block you
   click, and the rest is laid out along the axes shown (+X east, +Y up, +Z south). The grid
   is the ground the anchor sits on. It starts at the middle of the bottom layer; change it
   with the X/Y/Z fields, the presets, or **Pick anchor in preview** and click a block. For
   example, set Y to 1 to sink a one-block foundation into the ground.
4. **Place:** press **Place in world** (or pick the item in the Build tab's Place list), click a
   block in the world, rotate/flip if you like, then **Place**.

Library items are stored in this browser (IndexedDB), separately from any world. They're
lost if you clear this site's data, and they don't carry over to another browser, so back
them up:

- **Export library** (top of the Library tab) downloads every item as one zip, e.g.
  `mc-buildit-library-2026-12-02.zip`. **Export** on an open item downloads just that one,
  handy for sharing a build.
- **Import…** adds the items from a backup zip. Items already in the library are skipped, so
  importing the same backup twice doesn't create duplicates.

Inside the zip: `manifest.json` (names, sizes, anchors, thumbnails) and, per item,
`items/<id>/palette.json`, `positions.bin` and `blocks.bin` (the blocks, little-endian).

### Opus 5.5 setup

Fill with Opus needs an Anthropic API key on the dev server. The key stays on the server and
is never sent to the browser. Create `.env.local` in the project folder:

```
ANTHROPIC_API_KEY=sk-ant-...
```

Then restart `npm run dev`. Step-by-step instructions are in [API-KEY.md](API-KEY.md). Each
design is one Opus 5.5 request (high effort, adaptive thinking, structured JSON output).

### Saving to your world

Edits stay in the app until you click **Save to world…**. **Close the world in Minecraft
first**, or the game will overwrite your changes when it saves.

- **Chrome / Edge:** opening the world with **Open world folder** lets the app write back
  into it. The first save asks for permission. Before overwriting, the original region files
  are copied to `mcbuildit-backups/<date>/` inside the world folder.
- **Other browsers (or worlds opened from a .zip):** the changed region files download as a
  zip that you copy into the world folder yourself.

Only blocks are changed. Lighting and heightmaps of edited chunks are marked for Minecraft
to recompute. Chests or spawners whose block was replaced lose their contents, and pasted
chests are empty. Edits in chunks Minecraft has never generated aren't saved.

## What it can find, and what it can't

Landmarks come from data saved in the world, so only **areas that have been
generated in-game** are known. Structures are found slightly beyond explored
terrain, because Minecraft records structure locations in partly generated chunks
around the explored area. Predicting structures from the seed is not implemented yet.

- Structures (fortress, stronghold, monument, ancient city, villages, etc.) come from
  chunk `structures.starts`. A stronghold's location is its end portal room when known.
- Dungeons are monster spawners with zombie, skeleton or spider mobs.
- Spawn and player positions come from `level.dat` (or `playerdata/` on servers).

Supported formats: Java Edition 1.16+ (best on 1.18+). Not supported yet: Bedrock
worlds, pre-1.16 worlds, LZ4-compressed chunks, and oversized `.mcc` chunks.

## Code map

| Path | What it does |
| --- | --- |
| `src/world/nbt.ts` | NBT reader |
| `src/world/region.ts` | `.mca` region files |
| `src/world/chunk.ts` | Chunk sections, structures, spawners |
| `src/world/blocks.ts` | Block colors and shapes (edit here to tune the look) |
| `src/world/source.ts` | Opening folders/zips, reading `level.dat` |
| `src/world/landmarks.ts` | Landmark categories |
| `src/worker/world.worker.ts` | Background scanning (map, landmarks) and chunk meshing |
| `src/render/viewer.ts` | three.js scene, camera, chunk streaming |
| `src/ui/*` | Places, Blocks, Build, Library and Map panels |
| `src/nav.ts` | Directions and Nether conversion |
| `src/build/*` | Selection shapes, edit history/clipboard, Opus design format, saving |
| `src/library/library.ts` | Library storage (IndexedDB), cropping, anchors |
| `src/library/backup.ts` | Library export/import zips |
| `src/render/preview.ts` | Library item preview (orbit view, anchor, axes) and thumbnails |
| `src/world/chunkWrite.ts` | Writing edited blocks back into chunk NBT |
| `server/designer.ts` | Dev-server endpoint that calls Claude Opus 5.5 |
