Rusty Build It 0.4.4
====================

A Build mode for Minecraft Java Edition. Type `/gamemode build` and fly through your world like
in Spectator, select areas, copy and move them, fill them with blocks or rolling hills, keep a
library of your builds, find places and blocks around you, and have AI design a build for you.

What's new in 0.4.4
-------------------

- Fixed: the border under the panel's tabs ran on past the panel, over the world and the info text.

What's new in 0.4.3
-------------------

- **Right-click** a block to set the selection's corner; left-click used to do that. The left mouse
  button now never selects, so holding it while you look around can't move your selection.
- **Alt+right-click** puts the corner in the air in front of you (it was right-click).
- With the panel open, drag with the **left** button to look around (it was the right), and the
  block under the mouse is highlighted.

What's new in 0.4.2
-------------------

- **MC Build It is now called Rusty Build It.** Delete the old `mcbuildit-….jar` when you update.
  Your API key, library, saved spots, settings and keys are copied over the first time you start
  the game. See "Updating from MC Build It" below.
- Building works the same as in 0.4.1.

What's new in 0.4.1
-------------------

- Fill → AI can finish big, detailed designs that used to stop with "The design was too long".
- New in Settings: how much AI thinks (**Medium** or **High**) and the most tokens a design may use,
  with what that can cost. Designs now use Medium unless you change it; before, it was always High.
- A design that hangs is stopped: after 2 minutes without any data, or 25 minutes in total.

What's new in 0.4.0
-------------------

- The number now matches the website version of Rusty Build It: 0.4 of each has the same building
  tools. The mod plays the same as 0.3.2.

What's new in 0.3.2
-------------------

- The block you're aiming at is easier to see: its colors are inverted under a see-through white,
  with the same heavy white outline as the selection. Within 2 blocks of you it's only outlined.
- Keyboard shortcuts for cut, copy, paste, clear, deselect, undo and redo, with the panel open or
  closed. See "Getting started" below.

What's new in 0.3.1
-------------------

- The selection is easier to see: a heavier outline, see-through **cyan** blocks at its corners,
  and a see-through **yellow** block on the anchor (the corner you clicked). The corners and
  anchor also show faintly through blocks.
- Library exports go to your **Documents** folder instead of a hidden one.
- Fill → AI: the checkbox is now called **Update existing blocks**.

What's new in 0.3.0
-------------------

- **Minecraft structure files (.nbt)**: the Library can import them, and export any item as one.
- **Import…** button in the Library, for .nbt structures and library .zip backups.
- Fill → AI: **Update existing blocks** has AI change what's already in the selection instead of
  building something new.
- Fixed: in Transform, **Move** stays set after Apply, so pressing Apply again moves the blocks again.

What's new in 0.2.2
-------------------

- Build → Fill → **Block** suggests blocks as you type, like the Blocks search. Pick one with
  Enter, Tab or a click and its id goes in the box.

What's new in 0.2.1
-------------------

- Changing **Size** X, Y or Z in Build → Select keeps the corner you clicked where it is; the box
  grows or shrinks away from it. The **Corner** fields now show that clicked corner.

What's new in 0.2.0
-------------------

- The panel opens with **Ctrl+B** (**Cmd+B** on a Mac) instead of B, to avoid clashing with
  other mods. Your old B binding is moved over once.
- Outlines are white, heavier, and sit on a faint dark edge, so they're easy to see on any block.
- **Paste** moved from Fill to Select, right under Copy / Cut / Clear.
- Library: **Save Selection** and **Save Clipboard**, above the name box.
- Places: **Your selection** to fly back to it, also **Numpad 0**.
- Blocks: the search suggests any block in the game as you type.
- Fill → AI: **Settings…** is now above the prompt.
- The unused Mini Map setting is gone.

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
2. Copy `rustybuildit-neoforge-1.21.1-0.4.4.jar` into that profile's `mods` folder.
   In CurseForge: right-click the profile, choose **Open Folder**, then open `mods`.
3. Start the game. **Rusty Build It** should appear in the Mods list.

To remove it, delete the jar from the `mods` folder.

Updating from MC Build It
-------------------------

Rusty Build It is the new name of MC Build It (0.4.1 and earlier). **Delete the old
`mcbuildit-….jar` from the `mods` folder**, or both will load.

The first time you start the game, Rusty Build It copies your API key, library, saved spots,
settings and keys from the old mod, and keeps the places found in each world. The old files stay
where they are, in the `.mcbuildit` folder in your user folder; you can delete that folder once
everything looks right. Removing your key in Settings deletes the old copy too. Old library
backups can still be imported, but MC Build It can't import backups made by Rusty Build It.

Getting started
---------------

1. Open a world with cheats on (or open it to LAN with cheats allowed).
2. Type `/gamemode build`. You can now fly (WASD, Space, Shift, Ctrl to go faster).
3. **Right-click** a block to start a selection there. It grows to your left, up and away from
   you. **Numpad 7/4, 8/5, 9/6** change its width, height and depth (hold Shift for 5 at a time).
   **Alt+right-click** puts the corner in the air in front of you. The left mouse button never
   selects, so you can hold it while you look around; with the panel open, drag with it to look.
4. Press **Ctrl+B** (**Cmd+B** on a Mac) to open the Rusty Build It panel. You can still fly and
   select while it's open. (Coming from 0.1, where it was plain B? You're moved to the new key
   automatically once.)
5. Edit with the keyboard, with the panel open or closed (use **Cmd** instead of Ctrl on a Mac):

   | Keys | What they do |
   |---|---|
   | Ctrl+X, Ctrl+C, Ctrl+V | Cut, copy, paste at the selection's corner |
   | Del or Backspace | Clear the selection |
   | Ctrl+Shift+D (**Cmd+D** on a Mac) | Deselect |
   | Ctrl+Z, Ctrl+Y | Undo, redo |

6. Press **?** on the panel at any time for the full list of controls.

Any other game mode (`/gamemode creative`, F3+N, F3+F4) leaves Build mode. All keys can be
changed under Options → Controls → Rusty Build It.

The panel
---------

- **Places**: world spawn, players, your bed, where you last died, and the villages, strongholds,
  fortresses, dungeons and other structures found so far, nearest first, with the distance and an
  arrow pointing the way. Structures are added as you fly near them, so the list grows as you
  explore. **Fly there** teleports you, even to another dimension. **Your selection** is pinned
  at the top to fly back to it after you wander off (or press **Numpad 0**). **Save spot**
  remembers where you are.
- **Blocks**: every block type around you with counts, and a search that suggests any block in
  the game as you type (including other mods' blocks, with the mod's name). Tick a block, or
  press **Ores** or **Chests**, to outline it through walls. **Use for Fill** makes it the block
  for Fill.
- **Build**:
  - **Select**: set the corner and size exactly, deselect, copy, cut, clear, and **Paste** what
    you copied (rotated or flipped if you like) at the selection's corner.
  - **Transform**: move, rotate, flip, duplicate.
  - **Fill**: a block (type its name and pick it from the suggestions), land (hills or flat ground that blends into the area around it), or AI.
    Everything can be undone (Ctrl+Z) and redone (Ctrl+Y).
- **Library**: type a name, then **Save Selection** (the blocks in the selection) or **Save
  Clipboard** (what you last copied or cut), and place it again anywhere, rotated or flipped.
  The library is shared by all your Minecraft profiles. **Export all** makes a .zip backup in
  your Documents folder.
- **Import and export .nbt**: **Export .nbt** saves the chosen item as a Minecraft structure file
  in your Documents folder, and **Import…** brings in .nbt structures and library .zip backups. You can also drop the files
  on the game window. Item frames, mobs and other entities in a structure are left out.

AI designs and your API key
---------------------------

Build → Fill → **AI**: describe what you want ("a small stone watchtower with a spiral stair")
and press **Build**. Claude designs it to fit the selection, looking at the ground and what's
already there. You can drop up to 3 pictures on the game window to show what you mean. A small
design takes a minute or two, a big, detailed one can take 10 minutes or more. It becomes one Undo step.

Tick **Update existing blocks** to improve something that's already there ("add a second floor",
"swap the roof for dark oak"). AI then sees the blocks in the selection and changes only what you
ask for. Sending a big, detailed build costs more than starting fresh.

AI designs use **your own Anthropic API key**, and each design costs a little on your Anthropic
account: usually a few cents for something small, and a dollar or more for a big, detailed area. Rusty Build It never comes with a key.

1. Make an account at https://platform.claude.com and add credits.
2. Recommended: make a separate workspace just for Rusty Build It with a monthly spend limit
   (see "Keeping your key safe" below), and create the key in that workspace.
3. In Minecraft: **Mods → Rusty Build It → Config** (or **Settings…** at the top of Fill → AI),
   paste the key, and save. Settings then shows
   only the first and last few characters.

The same screen has two settings for AI designs:

- **Thinking**: Medium or High. High can give better designs, but takes longer and costs more.
- **Token Limit**: the most AI may think and write for one design (32,000, 64,000 or 128,000). It
  shows what that can cost. A design that reaches the limit fails and is still billed, and big,
  detailed areas need 128,000.

The key is saved in your user folder (`~/.rustybuildit/anthropic-key` on Mac and Linux,
`C:\Users\<you>\.rustybuildit\anthropic-key` on Windows), not in the Minecraft profile. That way it
is never included when you export or share a modpack. On Mac and Linux only your user account can
read the file. Rusty Build It never writes the key to logs and only ever sends it to
api.anthropic.com.

### Keeping your key safe

Minecraft mods all run inside the same program, and Java gives mods no protection from each
other. A malicious mod in the same profile could read your key. No mod can fully prevent that, so:

- Use a key made only for Rusty Build It, in its own workspace with a **low monthly spend limit**
  (Console → Spending → Spend limits). If it were ever stolen, that limit is the most it could
  cost you.
- Only install mods from sources you trust.
- If you think a key leaked, delete it in the Console and make a new one.

Settings
--------

**Mods → Rusty Build It → Config**:

- **Info panel**: position, facing and speed in the corner while in Build mode.
- **Anthropic API key**: add, replace or remove your key.

Where things are saved
----------------------

All in the `.rustybuildit` folder in your user folder, shared by every Minecraft profile:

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

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.
