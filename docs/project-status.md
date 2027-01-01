# Rusty Build It: project status

Status as of 1 January 2027. Explore Minecraft worlds and build in them, from a browser (the website) or inside the game with `/gamemode build` (a NeoForge 1.21.1 mod). Both live in one GitHub repo and have the same building tools.

Rusty Build It is the new name of MC Build It. Mod releases up to 0.4.1 still have the old name; 0.4.2 is the first with the new one.

**The website and the mod are both at 0.4.4.** The website is live on Railway. The mod is a pre-release on GitHub.

### Not checked yet

- A long AI design on the live website. One took about 9 minutes when run without Railway.
- A real AI design with Thinking set to High.
- The 0.4.4 mod running alongside a large modpack.
- The mod on a server. It's only been tested in single player.

### How the repo's folders are released

- **`shared/`**: AI instructions, the block list, test cases and the feature checklist. Both versions use it.
- **`web/` → Railway**: Pushing `refactor` updates the preview. Pushing `main` updates the live site.
- **`mod/` → GitHub Releases**: A zip with the jar, a player readme and the license. Players put the jar in their `mods` folder.

## Current builds

| Build | Version | Where | Updated by |
| --- | --- | --- | --- |
| Website (live) | 0.4.4 | Railway, behind the site passcode | Pushing `main` |
| Website (preview) | 0.4.4 | Railway, behind a passcode, with its own database | Pushing `refactor` |
| Mod (pre-release) | 0.4.4 | [GitHub release](https://github.com/svdropout/rusty-build-it/releases/tag/rustybuildit-v0.4.4), for Minecraft 1.21.1 with NeoForge 21.1 | The release script, then `gh release create` |

Work happens on a branch, goes to `refactor` to try on the preview, then is merged into `main`. From 0.4 on, the same first two numbers mean the same features in both versions. The last number is for fixes and can differ.

## What it can do

### Selecting

| Feature | Mod | Website |
| --- | --- | --- |
| Right-click a block to place the box, or Alt+right-click to put its corner in the air | ✓ | ✓ |
| Resize with keys or exact Corner and Size fields; the anchor corner stays put | ✓ | ✓ |
| White outline, yellow anchor, cyan corners, inverted mouse target | ✓ | ✓ |

### Editing

| Feature | Mod | Website |
| --- | --- | --- |
| Copy, cut, clear, paste, deselect, undo and redo, with keyboard shortcuts | ✓ | ✓ |
| Paste with rotate, flip and a preview | ✓ | ✓ |
| Transform: move, rotate, flip, duplicate | ✓ | ✓ |

### Filling

| Feature | Mod | Website |
| --- | --- | --- |
| Block, with suggestions as you type and a choice of what to replace | ✓ | ✓ |
| Land: hills that join the ground around them, or flat | ✓ | ✓ |
| AI: describe a build and add up to 3 pictures | ✓ | ✓ |
| AI: update the blocks already there | ✓ up to 300,000 characters | ✓ up to 100,000 characters |
| AI: thinking level and token limit | ✓ in Settings | ✓ in the AI panel |

### Library

| Feature | Mod | Website |
| --- | --- | --- |
| Save, place, rotate, flip, rename, delete | ✓ | ✓ |
| Backup zips that work in both versions | ✓ | ✓ |
| Import and export Minecraft structure files (.nbt) | ✓ | ✓ blocks only |

### Places and Blocks

| Feature | Mod | Website |
| --- | --- | --- |
| Spawn, players, structures and dungeons, with Fly there | ✓ | ✓ |
| Saved spots for each world | ✓ | ✓ in that browser only |
| Fly back to the selection, even from another dimension | ✓ | ✓ |
| Count, search and outline block types through walls, and use one for Fill | ✓ | ✓ |

### Only in one

| Feature | Mod | Website |
| --- | --- | --- |
| Build mode in the running game | ✓ | – |
| Your own Anthropic key | ✓ | – uses the site's key |
| Accounts, with a library that follows you | – | ✓ |
| Map, directions, hiding blocks, Cut above Y | – | ✓ |
| 3D library previews and a plan editor | – previews planned in [#9](https://github.com/svdropout/rusty-build-it/issues/9) | ✓ |
| Save to a world file, with backups | – | ✓ |

The full checklist is `shared/FEATURES.md`. Update it with each feature.

## Limits to know about

### AI designs

Claude Opus 5.5, for areas 3–64 wide and deep and 3–96 tall. Thinking is Medium or High (Medium to start with), and the token limit is 32,000, 64,000 or 128,000. A design's output can cost up to $2.56. One big town of tree houses cost about $1.42.

### AI time limits

Both stop a design after 2 minutes without any data. In total, the website allows 14 minutes, because Railway ends requests at 15. The mod allows 25.

### Who pays for AI

Website designs use the site's key: sign-in is needed, and each user gets 20 a day. Mod players use their own key.

### .nbt on the website

Blocks only: no chest contents or sign text, and nothing from before Minecraft 1.13. The mod keeps contents and text. Neither keeps mobs or item frames.

### Mod versions

Minecraft 1.21.1 with NeoForge only, in single player.

### Passwords

The website has no email service, so a forgotten password can't be reset. Signed-in users can change theirs.

## Releases

| Version | Date | What changed |
| --- | --- | --- |
| [0.4.4](https://github.com/svdropout/rusty-build-it/releases/tag/rustybuildit-v0.4.4) | 1 Jan | The border under the panel's tabs no longer runs on over the world. Mod only; the website is the same as 0.4.3. |
| [0.4.3](https://github.com/svdropout/rusty-build-it/releases/tag/rustybuildit-v0.4.3) | 1 Jan | Right-click sets the anchor, and the left button only looks around. Alt+right-click puts the anchor in the air. Website and mod. |
| [0.4.2](https://github.com/svdropout/rusty-build-it/releases/tag/rustybuildit-v0.4.2) | 1 Jan | MC Build It becomes Rusty Build It. Your key, library, spots and settings carry over. Website and mod. |
| [0.4.1](https://github.com/svdropout/rusty-build-it/releases/tag/mcbuildit-v0.4.1) | 30 Dec | Big AI designs finish instead of being cut off. Choose the AI thinking level and token limit. Designs that hang are stopped. Website and mod. |
| [0.4.0](https://github.com/svdropout/rusty-build-it/releases/tag/mcbuildit-v0.4.0) | 29 Dec | The website gets the mod's selection, build tools, Library and Places, plus .nbt files and the site passcode. Version numbers now match. The mod plays the same as 0.3.2. |
| [0.3.2](https://github.com/svdropout/rusty-build-it/releases/tag/mcbuildit-v0.3.2) | 29 Dec | Keyboard shortcuts for editing, and an easier-to-see mouse target. |
| [0.3.1](https://github.com/svdropout/rusty-build-it/releases/tag/mcbuildit-v0.3.1) | 28 Dec | Heavier outlines with cyan corners and a yellow anchor. Exports go to Documents. Includes 0.3.0: .nbt import and export, and AI that updates existing blocks. |
| [0.2.2](https://github.com/svdropout/rusty-build-it/releases/tag/mcbuildit-v0.2.2) | 20 Dec | Fill → Block suggests blocks as you type. |
| [0.2.1](https://github.com/svdropout/rusty-build-it/releases/tag/mcbuildit-v0.2.1) | 20 Dec | Changing the size keeps the clicked corner where it is. |
| [0.2.0](https://github.com/svdropout/rusty-build-it/releases/tag/mcbuildit-v0.2.0) | 20 Dec | Ctrl/Cmd+B opens the panel. White outlines, block suggestions, Your selection in Places, Save Selection and Save Clipboard. |
| [0.1.0](https://github.com/svdropout/rusty-build-it/releases/tag/mcbuildit-v0.1.0) | 19 Dec | First build of the mod: Build mode, the panel, Select, Transform, Fill, Library and AI. |

## Backlog: nothing in P1, one idea to review

| Issue | Title | Status |
| --- | --- | --- |
| [#29](https://github.com/svdropout/rusty-build-it/issues/29) | Website: keep chest contents and sign text | Needs review |
| [#9](https://github.com/svdropout/rusty-build-it/issues/9) | Mod: preview Library items | P2 - soon |
| [#15](https://github.com/svdropout/rusty-build-it/issues/15) | Mod: import other build formats (.nbt is done; .schem and .litematic are left) | P2 - soon |
| [#4](https://github.com/svdropout/rusty-build-it/issues/4) | Mod: publish on CurseForge | P3 - later |
| [#5](https://github.com/svdropout/rusty-build-it/issues/5) | Mod: multiplayer support | P3 - later |
| [#23](https://github.com/svdropout/rusty-build-it/issues/23) | Mod: support other Minecraft versions, including 26.1.2 | P3 - later |

Everything else is closed. [GitHub Issues](https://github.com/svdropout/rusty-build-it/issues) is the backlog. Labels: `mod` / `website`, `bug` / `enhancement`, `P1 - next`, `P2 - soon`, `P3 - later`, `needs review`.

## Build, test and release

### Website

From the top folder, with Node 22 or later:

```bash
npm install
npm run dev      # http://localhost:5178
npm test         # 46 tests
npm run build    # what Railway runs
```

To release: push the branch to `refactor`, try the preview, then merge into `main` and push. `SETUP.md` explains hosting a copy on Railway.

### Mod

From `mod/`, with `JAVA_HOME` set to Java 21:

```bash
./gradlew build               # jar in build/libs/
./gradlew runGameTestServer   # 41 game tests
./gradlew runSelftest         # scripted run in a real game window
sh release/make-release.sh    # zip in build/dist/
```

The release script adds the top-level `LICENSE` to the zip and refuses to package anything that looks like an API key.

### Releasing the mod

Set the version in `mod/gradle.properties`, `web/package.json` and `package-lock.json`. Add "What's new" to `mod/release/README.md`. Run the release script, merge into `main`, then run `gh release create rustybuildit-vX.Y.Z` with `--target main --prerelease`.

### Self-test world

`runSelftest` needs a world at `mod/run/saves/selftest`. Results are `SELFTEST` lines in the log, and screenshots go in `mod/run/screenshots/`. Keep the mouse off the window while it runs.

---

Bugs, ideas and how changes are made: [CONTRIBUTING.md](https://github.com/svdropout/rusty-build-it/blob/main/CONTRIBUTING.md). The code is under the MIT license.

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.
