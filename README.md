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
| `src/ui/*` | Places, Blocks and Map panels |
| `src/nav.ts` | Directions and Nether conversion |
