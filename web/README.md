# Rusty Build It (website)

A browser tool for exploring Minecraft **Java Edition** worlds: fly around in 3D,
choose which block types to show, see where you are, and get directions to
landmarks such as spawn, fortresses, strongholds, monuments, dungeons and ancient cities.

Everything runs in the browser and world files are never uploaded. Signing in (optional) keeps
your saved library items in your account; see [Accounts and hosting](#accounts-and-hosting).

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

- **Info** is the first panel on Places, Blocks and Build: your dimension, position, facing and speed. Each
  tab's tools are in collapsible panels under it (click a header to open or close it).
- **Places** tab: the **Filter** panel picks which kinds of place to list. **Save a spot** keeps
  where you are and which way you're looking; spots are listed with the rest, kept in this browser
  per world (by its name and seed), and deleted with **Delete spot**. Your build selection is
  always at the top. Below are the places sorted by distance, with an arrow showing which way to
  turn. Pick one to get step-by-step directions (including Nether shortcuts and
  Overworld/Nether coordinate conversion), a beacon in 3D, and a route line on the map.
  **Fly there** moves the camera; for underground targets it also cuts away the
  ground above.
- **Blocks** tab: the **View** panel has the search and the presets (*Show all*, *Hide
  terrain*, *Ores only* for x-ray). Below it, click any block type to show or hide it;
  shift-click to show only that block. At the end of a row, the checkered button makes that
  block the one for **Build → Fill → Block**, and the square outlines it through walls; **Ores** and **Chests** outline all of those, and **Clear** stops. Outlines cover the
  nearest 2,000 within 4 chunks of you.
- **Cut above Y**: removes every block above a height, giving a cross-section.
- **Map** panel (under Info on Places and Blocks, at the bottom of Build): drag to pan, scroll to zoom, click to move there, click a
  marker to select it.

## Building

Editing happens in the **Build** tab of the side panel: a column of panels between the Info
panel (at the top) and the Map. Click a panel's header to open or close it; the app remembers
which are open, except Select, which starts closed each time. The
arrow at the right of the tabs shrinks the side panel to a thin strip to give the 3D view more
room; click it again to bring the panel back.

- **Select** is always available. While the Build tab is shown, right-clicks in the 3D view
  place the selection (a tap on a touch screen) and the left button only looks around; on the other tabs a click shows the block's details.
- **Transform** and **Fill** are greyed out until a region is selected.

**Select** is one box, placed the way the mod does it. Right-click a block and the box's corner (the
yellow anchor) goes on it; the box grows to your left, up and away from you. Alt+right-click puts
the corner in the air, 4 blocks out or just before a wall. **Corner** and **Size** set it exactly;
resizing leaves the anchor where it is. **Deselect** removes it. The selection stays in its
dimension when you switch to another, and can be edited again once you're back.

| Key (Build tab) | What it does |
| --- | --- |
| Numpad 7/4, 8/5, 9/6 | Wider/narrower, taller/shorter, deeper/shallower (Shift: 5 blocks) |
| Numpad 1 | Switches those keys to moving the corner, and back |
| Cmd/Ctrl+X, C, V | Cut, copy, paste at the anchor |
| Delete or Backspace | Clear |
| Cmd+D on a Mac, Ctrl+Shift+D elsewhere | Deselect |
| Numpad 0 | Fly back to the selection, from any dimension (on every tab; **Places → Your selection** does the same) |
| Cmd/Ctrl+Z, Cmd/Ctrl+Y | Undo, redo (on every tab) |

Below that:
- **Copy:** put the selected blocks on the clipboard.
- **Cut:** copy, then clear.
- **Clear:** set everything selected to air.
- **Paste:** place the clipboard. It starts at the yellow corner and grows the same way as the
  selection, with a preview in the world (a gold box alone for very big ones). Rotate or flip it
  first if needed. **Preview** shows or hides the preview.

**Transform:** move the selected blocks by X/Y/Z, rotate them 90/180/270° around the
selection's center, and/or flip them east–west or north–south. Stairs, doors, logs and other
oriented blocks are turned to match. **Duplicate** leaves the original where it is and
transforms a copy. A blue box shows where the blocks will go. **Don't change empty space** (off
to start with) keeps air from overwriting what's at the destination. The selection follows the
blocks.

**Fill** fills the selection with **Block**, **Land** or **AI**, or places an item from
the **Library**:
- **Block:** fill with any block (e.g. `stone`, `oak_planks`, `glass`). Matching blocks are
  suggested as you type: every block in Minecraft 1.21.1, plus the ones in the open world. Another
  name still works, with a warning, since a block your game doesn't have turns into air. It can
  replace everything, only empty space (air, water, lava, tall grass; torches, rails and flowers
  stay), or only solid blocks.
- **Land:** make natural ground: grass (or sand, snow…) on top, a few layers of dirt, then stone
  (deepslate below Y 0). **Hills** rolls up and down and joins the ground around the selection;
  it's the same hills the mod makes there. **Flat** fills the whole selection. "Match
  surroundings" picks the material from the ground nearby. By default it only fills empty space,
  so it's handy for filling holes.
- **AI:** describe what to make (house, tower, cave, garden, or anything else). Claude Opus
  5.5 designs it to fit the selected volume, the terrain and what's in there now, and only
  places blocks inside the selection. To build on the ground, right-click the ground; for
  a cave, set the corner underground. **Try another design** swaps in a new one.
  Tick **Update existing blocks** to change what's already there: Opus sees every block in the
  selection and changes only what you ask for. The blocks are sent as text, up to 100,000
  characters; past that, select a smaller part. It counts as one design.
  **Thinking** (Medium or High) and **Token limit** (32,000, 64,000 or 128,000, thinking included)
  are remembered in your browser. High takes longer and costs more; a design that reaches the
  token limit fails and still counts.
- **Library:** place a library item (choose it under **Item**), the same way as Paste. Click a
  block to change where, then press **Place**.

Everything can be undone with ↶ / ↷ in the top bar (or Cmd/Ctrl+Z and Cmd/Ctrl+Y).

## Library

Save builds once and place them in any world.

1. **Save:** select the build, then in the **Library** tab type a name and press **Save
   Selection**, or **Save Clipboard** for what you last copied. Empty (air) layers around it are trimmed.
2. **Preview:** open the **Library** tab and click an item. Its **Item info** (name, size,
   request and plan for AI builds) opens above the list. The 3D view switches to the item on
   its own: drag to orbit, right-drag to pan, scroll to zoom. **← Back to world** returns.
3. **Corner:** the gold block is the item's lowest corner (its bottom north-west block, with +X east,
   +Y up, +Z south). When placed, the item starts at the selection's yellow corner.
4. **Place:** press **Place in world** (or choose the item in **Fill → Library** in the Build
   tab). Right-click a block in the world to put the selection there; the item starts at the
   selection's yellow corner. Rotate/flip if you like, then **Place**.

**Reference images.** In **Fill → AI**, press **Add reference images…** (or drop pictures on
the AI pane) to give Opus up to 3 JPGs or PNGs to take inspiration from: photos, sketches or
screenshots. They're numbered, so your request can refer to them ("the roof from 2, the colors
from 3"). Each is shrunk in the browser (longest side 1568 px) and sent with your request, and
with **Try another design** too, until you remove it (✕ on its thumbnail). Smaller copies are
saved with the plan in the library and shown in **View / edit plan**. How Opus uses it is described in
`shared/prompts/designer-system.md`.

**AI builds.** Everything made with **Fill → AI** is added to the library automatically (marked
**AI**), together with your request and the plan Opus wrote. The item is the whole area the
design was made for, including the air it carves, so placing it reproduces the design. With
**Update existing blocks**, the item is the whole changed selection instead, with no plan. Open the
item and press **View / edit plan** to see the request and the plan: one operation per line
(`kind x1 y1 z1 x2 y2 z2 block`, applied top to bottom). Edit it, press **Preview** to see the
result in the 3D view, and **Save to library** to re-render the item's blocks from the edited
plan. Mistakes are reported by line number and nothing is saved until the plan is valid.

Library items are stored in this browser (IndexedDB), separately from any world. They're
lost if you clear this site's data, and they don't carry over to another browser, so back
them up:

- **Export library** (in the **Import / Export** panel of the Library tab) downloads every item as one zip, e.g.
  `rusty-build-it-library-2026-12-02.zip`. **Export .zip** on an open item downloads just that one,
  handy for sharing a build.
- **Export .nbt** on an open item downloads it as a Minecraft structure file (for 1.21.1 or
  later), for structure blocks, `/place template` and other tools.
- **Import…**, or dropping .nbt files on the page, adds library backups (.zip, from here or the
  mod) and structures (.nbt). Items already in the library are skipped, so importing the same
  file twice doesn't create duplicates.

A structure keeps its blocks and their states, including blocks from mods. Chest contents, sign
text and entities (item frames, mobs) are left out, and the import message says so. Files from
before Minecraft 1.13 are refused; the mod can import those. The limit is 512 blocks per side and
2 million in all, as in the mod.

Inside the zip: `manifest.json` (names, sizes, anchors, thumbnails) and, per item,
`items/<id>/palette.json`, `positions.bin` and `blocks.bin` (the blocks, little-endian), plus
`plan.json` (request and plan) for AI builds.

### Opus 5.5 setup

Fill with Opus needs an Anthropic API key on the server (on Railway, the service's Variables).
The key stays on the server and is never sent to the browser. Locally, create `.env.local` in
the project folder:

```
ANTHROPIC_API_KEY=sk-ant-...
```

Then restart `npm run dev`. Step-by-step instructions are in [API-KEY.md](API-KEY.md). Each
design is one Opus 5.5 request (adaptive thinking, structured JSON output). Each user picks
the effort (medium unless changed) and token limit (at most 128,000), so one design's output can cost
the site up to $2.56. A design is stopped after 2 minutes without any data, or 14
minutes in total (Railway ends every request at 15). See `TIME_LIMITS` in `server/designHandler.ts`.

When accounts are set up (a `DATABASE_URL`, see below), designs need a signed-in user and each
user gets **20 per day**. Without a database (plain local use) there's no sign-in and no limit.
To change the limit, change `DAILY_DESIGNS` in `server/designHandler.ts`.

### Saving to your world

Edits stay in the app until you click **Save to world…**. **Close the world in Minecraft
first**, or the game will overwrite your changes when it saves.

- **Chrome / Edge:** opening the world with **Open world folder** lets the app write back
  into it. The first save asks for permission. Before overwriting, the original region files
  are copied to `rusty-build-it-backups/<date>/` inside the world folder.
- **Other browsers (or worlds opened from a .zip):** the changed region files download as a
  zip that you copy into the world folder yourself.

Only blocks are changed. Lighting and heightmaps of edited chunks are marked for Minecraft
to recompute. Chests or spawners whose block was replaced lose their contents, and pasted
chests are empty. Edits in chunks Minecraft has never generated aren't saved.

## Accounts and hosting

To host your own copy step by step, see [SETUP.md](../SETUP.md). This section is how it works.

The site runs on **Railway**: one Node server (`server/main.ts`) serves the built app and the
`/api` routes, and a Railway **Postgres** database holds accounts, the cloud library and the
daily design counts. Nothing else is needed, so it can move to any host that runs Node and
Postgres.

```
npm run build   # the app into dist/, the server into build-server/
npm start       # node build-server/main.js (reads PORT, SITE_PASSCODE, DATABASE_URL, ANTHROPIC_API_KEY)
```

**The site passcode** (`SITE_PASSCODE`, `server/gate.ts`) is one shared code that every visitor
enters before the server sends them anything, signed in or not. It's remembered in a signed cookie
until the browser closes, for 24 hours at most. Without the variable, a hosted site stays locked.
`npm run dev` has no passcode. `/api/status` stays open for the host's health check.

**Signing in** uses an email and password. Signed out, everything works as before and the
library stays in this browser. Signed in:

- The library syncs with the account: items only in this browser are uploaded, items only
  in the account are downloaded, and renames and deletes go both ways (the
  newest change wins). This browser's copy (IndexedDB) is always the working copy, so it
  keeps working offline and catches up later.
- Signing out keeps the library in this browser. If a different account signs in on the same
  browser, the first account's items are removed from the browser (they stay in that account).
- Opus designs are allowed, up to the daily limit.
- There's no password reset by email (there's no email service). Signed in, you can change
  your password from the account menu.

How accounts are protected (`server/auth.ts`): passwords are hashed with scrypt; the session is
a random token in an HttpOnly, SameSite=Lax cookie and only its hash is stored; requests that
change anything must come from the site itself (Origin check); failed sign-ins and new
accounts are rate limited; every library query is limited to the signed-in user's rows.

**Settings** (`.env.local` locally; the Railway service's Variables when hosted):

| Name | What | Secret? |
| --- | --- | --- |
| `SITE_PASSCODE` | The code visitors enter to open the site | Shared with visitors |
| `ANTHROPIC_API_KEY` | Used only by the server to call Opus | **Yes** |
| `DATABASE_URL` | Postgres connection string (on Railway: `${{Postgres.DATABASE_URL}}`) | **Yes** |

Nothing is sent to the browser except what the API returns, so no setting needs a `VITE_`
prefix. The Railway database has no public address, so local development uses its own
Postgres (put its `DATABASE_URL` in `.env.local`) or runs without accounts. If you ever enable
a public TCP proxy on the database, set `DATABASE_PUBLIC_URL` and `npm run dev` will use it.

**Database**: the server creates its tables when it starts (`server/db.ts`): `users`,
`sessions`, `library_items` (one row per item), `library_files` (one zip per item, in the same
format as an exported backup) and `design_usage`.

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
| `src/ui/*` | Places, Blocks and Library tabs; the left column of panels (`panel.ts`, `buildPanels.ts`, `minimap.ts`) |
| `src/nav.ts` | Directions and Nether conversion |
| `src/build/*` | Selection shapes, edit history/clipboard, Opus design format, saving |
| `src/library/library.ts` | Library storage (IndexedDB), cropping, anchors |
| `src/library/backup.ts` | Library export/import zips |
| `src/library/structure.ts` | Minecraft structure files (.nbt), in and out |
| `src/library/sync.ts` | Keeps the library in step with the signed-in account |
| `src/library/cloudStore.ts` | The account's copy of the library (calls `/api/library`) |
| `src/cloud/account.ts` | Sign-in state and calls to `/api/auth` |
| `src/ui/account.ts` | Header account menu |
| `src/render/preview.ts` | Library item preview (orbit view, corner block, axes) and thumbnails |
| `src/world/chunkWrite.ts` | Writing edited blocks back into chunk NBT |
| `server/main.ts` | Production server: the built app plus the API |
| `server/api.ts` | All `/api` routes (shared by the dev server and production) |
| `server/gate.ts` | The site passcode |
| `server/auth.ts` | Accounts: passwords, sessions, rate limits |
| `server/library.ts` | The account's library (Postgres) |
| `server/db.ts` | Database connection and tables |
| `server/designHandler.ts` | The Opus designer endpoint (calls Claude Opus 5.5) |
| `shared/prompts/designer-system.md` | Opus's instructions for designs: edit this to change how it builds (no code changes; `{{MAX_OPS}}`-style placeholders are filled from the app's limits) |
| `server/prompts.ts` | Reads the prompt files and fills in the placeholders |
| `server/designer.ts` | Serves the API from the Vite dev server |

NOT AN OFFICIAL MINECRAFT SERVICE. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.
