MC Build It 0.1.0
=================

A Build mode for Minecraft Java Edition. Type `/gamemode build` and fly through your world like
in Spectator, select areas, copy and move them, fill them with blocks or rolling hills, keep a
library of your builds, find places and blocks around you, and have AI design a build for you.

Requirements
------------

- Minecraft Java Edition 1.21.1
- NeoForge 21.1 (tested with 21.1.234)
- Single player, or a world where you can use cheats (Build mode, like `/gamemode`, needs them).
  This version has been tested in single player only.
- For AI designs only: your own Anthropic API key (see "AI designs and your API key" below).

Install
-------

1. Make sure you have a Minecraft 1.21.1 profile with NeoForge installed. In the CurseForge app,
   any NeoForge 1.21.1 modpack or a new NeoForge 1.21.1 profile works.
2. Copy `mcbuildit-neoforge-1.21.1-0.1.0.jar` into that profile's `mods` folder.
   In CurseForge: right-click the profile, choose **Open Folder**, then open `mods`.
3. Start the game. **MC Build It** should appear in the Mods list.

To remove it, delete the jar from the `mods` folder.

Getting started
---------------

1. Open a world with cheats on (or open it to LAN with cheats allowed).
2. Type `/gamemode build`. You can now fly (WASD, Space, Shift, Ctrl to go faster).
3. **Left-click** a block to start a selection there. It grows to your left, up and away from
   you. **Numpad 7/4, 8/5, 9/6** change its width, height and depth (hold Shift for 5 at a time).
   **Right-click** puts the corner in the air in front of you.
4. Press **B** to open the Build It panel. You can still fly and select while it's open.
5. Press **?** on the panel at any time for the full list of controls.

Any other game mode (`/gamemode creative`, F3+N, F3+F4) leaves Build mode. All keys can be
changed under Options → Controls → MC Build It.

The panel
---------

- **Places**: world spawn, players, your bed, where you last died, and the villages, strongholds,
  fortresses, dungeons and other structures found so far, nearest first, with the distance and an
  arrow pointing the way. Structures are added as you fly near them, so the list grows as you
  explore. **Fly there** teleports you, even to another dimension. **Save spot** remembers where
  you are.
- **Blocks**: every block type around you with counts, and a search. Tick a block, or press
  **Ores** or **Chests**, to outline it through walls. **Use for Fill** makes it the block for
  Fill.
- **Build**:
  - **Select**: set the corner and size exactly, deselect, copy, cut, clear.
  - **Transform**: move, rotate, flip, duplicate.
  - **Fill**: a block, land (hills or flat ground that blends into the area around it), paste
    what you copied, or AI. Everything can be undone (Ctrl+Z) and redone (Ctrl+Shift+Z).
- **Library**: save the selection under a name and place it again anywhere, rotated or flipped.
  The library is shared by all your Minecraft profiles. **Export all** makes a .zip, and you can
  drop a library .zip on the game window to import it.

AI designs and your API key
---------------------------

Build → Fill → **AI**: describe what you want ("a small stone watchtower with a spiral stair")
and press **Build**. Claude designs it to fit the selection, looking at the ground and what's
already there. You can drop up to 3 pictures on the game window to show what you mean. A design
takes a minute or two and becomes one Undo step.

AI designs use **your own Anthropic API key**, and each design costs a little on your Anthropic
account (usually a few cents). MC Build It never comes with a key.

1. Make an account at https://platform.claude.com and add credits.
2. Recommended: make a separate workspace just for MC Build It with a monthly spend limit
   (see "Keeping your key safe" below), and create the key in that workspace.
3. In Minecraft: **Mods → MC Build It → Config**, paste the key, and save. Settings then shows
   only the first and last few characters.

The key is saved in your user folder (`~/.mcbuildit/anthropic-key` on Mac and Linux,
`C:\Users\<you>\.mcbuildit\anthropic-key` on Windows), not in the Minecraft profile. That way it
is never included when you export or share a modpack. On Mac and Linux only your user account can
read the file. MC Build It never writes the key to logs and only ever sends it to
api.anthropic.com.

### Keeping your key safe

Minecraft mods all run inside the same program, and Java gives mods no protection from each
other. A malicious mod in the same profile could read your key. No mod can fully prevent that, so:

- Use a key made only for MC Build It, in its own workspace with a **low monthly spend limit**
  (Console → Spending → Spend limits). If it were ever stolen, that limit is the most it could
  cost you.
- Only install mods from sources you trust.
- If you think a key leaked, delete it in the Console and make a new one.

Settings
--------

**Mods → MC Build It → Config**:

- **Info panel**: position, facing and speed in the corner while in Build mode.
- **Mini map**: reserved for the map that's coming in a later version.
- **Anthropic API key**: add, replace or remove your key.

Where things are saved
----------------------

All in the `.mcbuildit` folder in your user folder, shared by every Minecraft profile:

- `anthropic-key`: your API key
- `library/`: your saved builds
- `spots/`: saved spots from the Places tab, one file per world

Places found in a world (structures, dungeons) are saved inside that world.

Known limits
------------

- Minecraft 1.21.1 with NeoForge only.
- Tested in single player. Servers aren't supported yet.
- Shader packs (Iris/Oculus) may hide or change the through-wall block outlines.

License
-------

MIT. See LICENSE.
