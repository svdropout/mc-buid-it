# Build mode as a Minecraft mod: research and tradeoffs

Status: research only, nothing built. Mockups are on the **Mod concept** page of the Figma file
(https://www.figma.com/design/lwSsFuLOj7rvLAnIYW0IRk/MC-Build-It), frames M1–M9.

## Recommendation in one paragraph

Build it as a **Java mod for Fabric and NeoForge from one shared codebase**, targeting the current
release (Java Edition 26.3, Java 25). Publish it on CurseForge and Modrinth. Make **Build a mode that
sits on top of Creative**, not a brand-new entry in Minecraft's internal game mode list. The player gets
a real fifth game mode: it's in the F3 + F4 switcher, in `/gamemode build` and in Create New World. But
under the hood the game still sees Creative, so worlds stay safe if the mod is removed, other mods keep
working, and multiplayer is far less fragile. Opus designs go through the existing MC Buildit server
(the Railway app) with the player's account, so no API key ships inside the mod. Rough size: **3–4
months** for one experienced developer to a solid first release, plus upkeep every Minecraft update.

## 1. What already exists (prior art)

| Mod | What it does | Lesson for us |
|---|---|---|
| **Axiom** (Fabric, CurseForge + Modrinth) | "Builder Mode" layered on vanilla Creative (context menu, hotbar swapper, fly-speed slider) plus a separate Editor Mode with 3D-software camera, sculpting and painting. Has its own EULA and paid commercial licence. | Closest competitor. It also chose "enhance Creative" over a real new game mode. Our angle: simpler, game-mode-native, synced library with the web app, and Opus designs. |
| **WorldEdit** | Command-driven selections, shapes, fill, copy/paste, schematics. | Players already know `.schem`. Export to it so builds move between tools. |
| **Litematica** | Ghost previews of schematics to build from. | The ghost-preview placement (M3) is a familiar pattern. |
| **AI builder mods** (AIbuilder, BuildAI, Gemini Building and others on CurseForge) | Generate builds from prompts, usually with the player's own API key stored in a config file. | AI mods are allowed on CurseForge. Most ask users to paste keys; ours avoids that by going through the MC Buildit account. |

## 2. Platform: game version and mod loader

- **Minecraft version.** Java Edition 26.3 (released 15 Sept 2026) is current and needs Java 25. Mojang
  now ships several "drops" a year, and each one can break mods. Pick one version to launch on. Many
  modpacks stay on an older long-lived version, so a backport could follow if people ask.
- **Loaders.** CurseForge hosts Forge, NeoForge, Fabric and Quilt mods. Each jar only works on the loader
  and game version it was built for.
  - **Fabric:** lightweight and quick to update to new versions. Strong for client-heavy mods like this
    one (HUD, ghost previews, menus). Has an official enum-extension tool (class tweakers).
  - **NeoForge:** where most big modpacks live. 26.3 builds were still labelled beta in late Nov 2026.
  - **Forge (legacy):** still updated, but most new development moved to NeoForge after the 2023 split.
    Skip it.
- **One codebase, two jars.** Use the MultiLoader-Template (no extra runtime libraries) or Architectury
  (Gradle tooling plus an optional API library). Put about 85% of the code in a shared module, with thin
  Fabric and NeoForge layers. **Ship Fabric first**, then add NeoForge once the core is stable.

## 3. How to add a "Build" game mode: three options

Minecraft stores the game mode as an enum (`GameType`: Survival, Creative, Adventure, Spectator). It's
sent to clients as a number, saved in `level.dat` and player data as a number, and checked all over the
game's code.

| | A. True new game mode | B. Build as a layer on Creative (recommended) | C. Just a tool toggle |
|---|---|---|---|
| How | Add a `BUILD` value to `GameType` with enum extension (Fabric class tweakers; NeoForge only if the enum is marked extensible, which I couldn't confirm for `GameType`). | The player's real mode is Creative. The mod keeps a per-player "build" flag (saved with the player) and shows it as a fifth mode everywhere players see modes. | No game mode. Press a key to turn tools on, like Axiom or WorldEdit. |
| Player experience | Fifth mode everywhere. | Fifth mode everywhere: F3 + F4 (M1), `/gamemode build` (M4), Create New World (M9), HUD (M2). | Not a game mode, so not what you asked for. |
| Remove the mod | Worlds and players hold an unknown mode number; the game falls back or errors. | Players simply become Creative. Safe. | Safe. |
| Other mods and plugins | Any code that checks "is Creative?" or switches over modes misses Build (flight, instant break, spectator checks, advancements). Many subtle bugs. | Everyone sees Creative, so it behaves correctly. | Fine. |
| Multiplayer | Client and server must both have the mod or the connection breaks on the unknown number. | Both still need it for the tools. A vanilla client on a modded server just plays Creative. | Same as B. |
| Upkeep each update | High: enum extension and every vanilla switch need re-checking. | Medium: a few small hooks (switcher screen, command, world screen). | Low. |

**Why B:** it delivers what you described (switch between Creative, Survival, Spectator and Build) without
the riskiest part of modding: changing a core enum that's saved to disk and sent over the network.

**Adventure mode:** vanilla's switcher also has Adventure. The mockups keep it (five slots). If you'd
rather show only Creative, Survival, Spectator and Build, that's a small change.

## 4. What carries over from the web app

The web app is TypeScript in a browser; a mod is Java inside the game. **Code doesn't carry over, but the
design and the server do.**

| Web app feature | In the mod | Difficulty |
|---|---|---|
| Selection shapes (box, sphere, cylinder, cone, pyramid) with Add / Subtract / Intersect | Same maths, rewritten in Java. Selection drawn as an outline in the world (M2). | Medium |
| Fill (block, land) and "replace" | Server-side block edits in batches so big fills don't freeze the game. Block picker with search (M6). | Medium |
| Copy, remove, move / rotate / flip | Same as above, plus block-state rotation (stairs, doors) via the game's own rotate and mirror rules. | Medium |
| Undo / redo | Store before/after block snapshots per action, per player. | Medium |
| Paste / place from library with preview | Ghost rendering of blocks that follows the crosshair (M3). The most graphics-heavy part; must be tested with Sodium and Iris, which most players run. | Hard |
| Library + sync with the website | Same `/api/library` server. Library items become structure files the game can paste; export to `.nbt` and `.schem` (M7). | Medium |
| Account sign-in | Can't reuse the website's cookie login. Needs a **device-code sign-in**: the mod shows a code, the player enters it on the website, and the server issues a token for the mod. Small server addition. | Medium |
| Opus designs | Reuse the existing `/api/design` endpoint and design schema; the mod sends the prompt, selection size and nearby block names, then shows the result as a ghost to keep or discard (M8). | Low–Medium |
| 3D world viewer, minimap, Places | Not needed: the game is the 3D view. Places could become a waypoint list later; existing minimap mods cover maps. | Skip |
| Blocks panel (hide block types, x-ray style) | Possible but fights with Sodium/Iris and can be seen as cheating on servers. | Skip for v1 |

## 5. Multiplayer and permissions

- All block changes happen **on the server**. The client sends "fill this selection with oak planks"; the
  server checks permission and does it. This also blocks cheating from modified clients.
- Build mode uses the same permission as Creative (`/gamemode` = operator level 2, or "Allow Commands" in
  single player).
- Server config options: allow Build mode, allow Opus, max blocks per action (e.g. 100k), max undo history.
- Opus on a server: each player uses their own MC Buildit account and daily limit; the server owner can
  turn it off.

## 6. Opus and network use

- **Never ship the Anthropic key in the mod.** Anything inside a jar can be extracted. Calls go mod →
  MC Buildit server → Anthropic, as they do today.
- Opus stays **opt-in**: nothing is sent until the player signs in and presses Design.
- Only the prompt, selection size and nearby block names are sent — never the world file.
- CurseForge: I didn't find a Minecraft-specific CurseForge rule about network calls (the published
  guidelines found are per-game; some, like ARK, require opt-out for analytics). AI mods that call
  external services are listed today. Say plainly on the project page what's sent and where, include a
  privacy note, and add no analytics.
- Cost: each design costs real API money. The existing 20-per-day account limit carries over.

## 7. Publishing on CurseForge (and Modrinth)

- Create a project (new projects go through manual review), choose a licence, upload a jar per loader
  and game version, and tag each file with its loader and version.
- Don't bundle other mods. List dependencies (e.g. Fabric API) as project relations instead.
- Also publish on Modrinth: many Fabric players use it, and Axiom is on both.
- Automate uploads from CI with a Gradle publishing plugin (CurseForge + Modrinth in one step).
- Brand: Mojang's usage guidelines limit using "Minecraft" in names and logos. Keep "MC Buildit" /
  "Build Mode" and avoid implying it's official. Mods must be free to download; the Opus limit is fine,
  but a paid unlock inside the mod would need checking against Mojang's rules.
- Icons and UI: use our own art (the mockups' icons are original pixel art), not game textures.

## 8. Effort estimate (one experienced Java/mod developer)

| Phase | Scope | Time |
|---|---|---|
| 0. Setup | Multi-loader project, CI build, dev worlds | 1 week |
| 1. The game mode | Build flag, F3 + F4 slot, `/gamemode build`, Create New World option, HUD badge, tool items | 2–3 weeks |
| 2. Selections and edits | Shapes and combine modes, fill/replace/land, remove, undo/redo, server-side batching | 3–4 weeks |
| 3. Copy, paste, transform | Clipboard, rotate/flip with block states, ghost preview placement | 2–3 weeks |
| 4. Library and account | Device-code sign-in (server + mod), library sync, `.nbt`/`.schem` import/export | 2–3 weeks |
| 5. Opus | Design request, progress, preview-then-keep | 1–2 weeks |
| 6. Second loader, multiplayer, release | NeoForge build, permissions/config, Sodium/Iris testing, CurseForge/Modrinth pages | 2–3 weeks |
| **Total** | | **≈ 13–19 weeks** |

After launch, expect a few days to two weeks of fixes per Minecraft drop, more if Mojang changes
rendering or networking.

## 9. Decisions needed from you

1. Keep Adventure in the switcher (five modes), or show only Creative, Survival, Spectator and Build?
2. Launch version: newest only (26.3), or also an older modpack-favourite version?
3. Fabric first, then NeoForge (recommended), or both at launch?
4. Should a later "survival build" option (tools that use real materials from your inventory) be on
   the roadmap? It changes the design a lot, so it's worth deciding early.

## Sources

- Fabric enum extension: https://docs.fabricmc.net/develop/class-tweakers/enum-extension
- NeoForge extensible enums: https://docs.neoforged.net/docs/advanced/extensibleenums
- Loader comparison, 2026: https://space-node.net/blog/fabric-vs-neoforge-minecraft-2026 ·
  https://minecrafthub.io/articles/fabric-vs-forge · https://tech-insider.org/forge-vs-fabric-vs-neoforge-2026/
- Java version per release (26.x needs Java 25): https://modready.gg/guides/minecraft-java-version-requirements
- MultiLoader-Template: https://github.com/jaredlll08/MultiLoader-Template · Architectury: https://www.github.com/architectury
- Axiom: https://modrinth.com/mod/axiom · https://www.curseforge.com/minecraft/mc-mods/axiomtool
- AI builder mods on CurseForge: https://www.curseforge.com/minecraft/mc-mods/aibuilder ·
  https://www.curseforge.com/minecraft/mc-mods/gemini-building · https://www.curseforge.com/minecraft/mc-mods/buildai
- CurseForge moderation: https://docs.curseforge.com/docs/capabilities/moderation/overview ·
  https://support.curseforge.com/support/solutions/articles/9000197998--curseforge-website-rules ·
  https://support.curseforge.com/support/solutions/articles/9000232898-moderation-guidelines-for-ark-survival-ascended
