# Rusty Build It (NeoForge mod)

Build mode for Minecraft Java 1.21.1 on NeoForge. [MIT licensed](../LICENSE).

- `/gamemode build` (or `/gamemode build <player>`): Spectator-style flying plus the Rusty Build It
  tools. Any other `/gamemode` (or F3+N / F3+F4) leaves Build mode. Needs cheats / operator, like
  vanilla `/gamemode`.
- **Selecting:** with the panel closed you fly as in Spectator. Outlines are white (the block
  you're aiming at, the selection) on a faint dark edge. The block you're aiming at also has its
  colors inverted under a see-through white, unless it's within 2 blocks of you. The selection's corners are see-through cyan blocks and the anchor (the corner you
  clicked) a yellow one, which also show faintly through blocks. **Right-click** a block: the
  block in front of the face you clicked becomes the selection's lower front right corner (seen
  from where you're facing), and the box grows to your left, up and away from you. **Numpad
  7/4, 8/5, 9/6** make it wider/narrower, taller/shorter, deeper/shallower (Shift: 5 at a time);
  the corner stays put. **Alt+right-click** puts the corner in the air. The left button never
  selects, so it can be held while looking around. These keys can be rebound under Controls → Rusty Build It.
- **Editing keys**, with the panel open or closed (Cmd instead of Ctrl on a Mac): **Ctrl+X / C / V**
  cut, copy and paste at the selection's corner, **Del** or **Backspace** clears, **Ctrl+Shift+D**
  (**Cmd+D** on a Mac) deselects, **Ctrl+Z / Ctrl+Y** undo and redo. They only work in Build mode.
- **Ctrl+B** (**Cmd+B** on a Mac) opens the Build panel (rebind under Options → Controls → MC
  Rusty Build It; players coming from 0.1 are moved from plain B once). While it's open
  you can still fly (WASD, Space/Shift, Ctrl), right-click the world beside the panel to select
  (Alt+right-click: corner in the air), left-drag to look around and scroll over the world for fly
  speed. The **?** button lists every control.
- **Places tab:** the world spawn, players, your bed, where you last died, and the structures
  and dungeons found so far (villages, strongholds' portal rooms, fortresses, trial chambers…),
  nearest first with distance and an arrow pointing the way. Structures are recorded as their
  chunks load and saved with the world, so the list grows as you explore. **Fly there**
  teleports you, also to another dimension. **Your selection** is pinned at the top: Fly there
  takes you back to it (a few blocks out, facing it, even from another dimension); **Numpad 0**
  does the same without the panel. **Save spot** remembers where you are; spots live in
  `~/.rustybuildit/spots`, one file per world.
- **Blocks tab:** every block type in the 13×13 chunks around you with counts, and a search
  that suggests any block in the game as you type (blocks from other mods show their mod's
  name); picking one that isn't nearby lists it with 0 so you can still outline it or fill with it.
  Tick a block (or press **Ores** / **Chests**) to outline it through walls, the nearest 2,000
  in 9×9 chunks; the outlines stay while the panel is closed and work with Sodium/Embeddium.
  **Use for Fill** makes it the block for Fill → Block.
- **Build tab:** Select (Corner = the clicked corner, Size grows away from it, with ▲ ▼ buttons, Deselect, Copy, Cut, Clear, and
  Paste with Rotate / Flip / Don't change empty space: it places what you copied at the
  selection's corner, gold outline), Transform (move, rotate around the center, flip, duplicate;
  blue outline shows where it goes) and Fill (Block, with the same type-ahead as the Blocks search; Land; AI). Land generates rolling hills
  that join the ground around the selection, or
  fills it flat; Ground picks grass, sand, snow… or matches the surroundings. Undo / Redo / ? at
  the bottom.
- **Fill → AI:** describe what to build and press **Build**. AI (Claude Opus 5.5) designs it inside the
  selection (3–64 wide and deep, 3–96 tall), looking at the ground and what's already there and
  putting any entrance on the side you're looking from. Drop up to 3 images (JPG/PNG) on the
  window to show it what you mean. It takes a minute or two; **Cancel** stops it. The result is
  one Undo step, **Retry** undoes it and asks for a different design, and every design is saved
  to the Library with its plan (the website can import it). Uses your own key, so each design
  costs a little on your Anthropic account. Tick **Update existing blocks** to have AI change what's in
  the selection instead: it gets every block there with its position (up to about 300,000 characters
  of text; more detail costs more), returns only the changes, and the rest stays as it is. The
  whole modified build is then saved to the Library. The design instructions are the same file the website
  uses (`shared/prompts/designer-system.md`).
- **Library tab:** **Save Selection** stores the blocks in the selection; **Save Clipboard**
  stores what you last copied or cut (as copied). Both take the name from the box below them
  (it asks in red if it's empty), and the empty space around the blocks is trimmed. Pick an item, set Rotate / Flip / Skip air, and **Place at the selection** puts it at
  the selection's corner (gold outline), growing the way the selection does; the selection then
  covers it, so Undo, Transform and Copy work on it. Items live in `~/.rustybuildit/library`, shared
  by every Minecraft instance. **Export all** writes a .zip the website can import;
  **Export .nbt** saves the chosen item as a Minecraft structure file (structure blocks,
  `/place template`, other tools). Both go to `~/Documents`, or your home folder if there's no
  Documents. **Import…**, or dropping files on the game window, adds library
  .zip backups and .nbt structures. Entities in a structure (item frames, mobs) are left out, and
  blocks the game doesn't have become air. Chest contents and sign text are kept
  (the website ignores that part).
- **Settings** (Mods → Rusty Build It → Config, or **Settings…** at the top of Fill → AI): Info
  panel on/off, and your Anthropic
  API key for AI designs.

## Your Anthropic key

The mod never ships with a key. Each player pastes their own in Settings; it is saved at
`~/.rustybuildit/anthropic-key` (readable only by you), outside the game folder, so modpack exports
never include it. It is never logged or sent anywhere but api.anthropic.com. If no key is saved,
the `ANTHROPIC_API_KEY` environment variable is used.

## Building

Needs JDK 21.

```
./gradlew build              # jar in build/libs/
./gradlew runClient          # a dev game with the mod
./gradlew runGameTestServer  # automated in-game tests (src/gametest)
./gradlew runSelftest        # scripted dev client: needs a world at run/saves/selftest,
                             # saves screenshots to run/screenshots
release/make-release.sh      # build/dist/rustybuildit-<version>-neoforge-1.21.1.zip for players:
                             # the jar, release/README.md and the top-level LICENSE
```

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.
