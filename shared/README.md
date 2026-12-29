# Shared

What the website and the mod both use. A change here affects both, so check both builds.

| Path | What it is | Website | Mod |
| --- | --- | --- | --- |
| `prompts/designer-system.md` | Opus's instructions for AI designs | Copied into the server build | Copied into the jar |
| `prompts/modify-existing.md` | Added to that for **Update existing blocks** | Copied into the server build | Copied into the jar |
| `blocks.json` | Every block in Minecraft 1.21.1: name, default settings, whether a fill of empty space replaces it (`r`), part of a tree (`t`) | Built into the page | Game tests write and check it |
| `tests/build-tools.json` | Where Transform puts things, hills, what fills replace, and existing blocks as text | `npm test` | Game tests |
| `tests/selection-box.json` | Where the selection box goes for each facing | `npm test` | Game tests |
| `tests/places.json` | Where flying back to the selection takes you, and which blocks are outlined in what color | `npm test` | Game tests |
| `tests/website-build.nbt` | A structure file the website exported | `npm test` (still writes it) | Game tests (Minecraft and the Library load it) |
| `tests/mod-build.nbt` | A structure file the mod exported | `npm test` (imports it) | – |
| `FEATURES.md` | What each version can do | | |

The two are written in different languages (TypeScript and Java), so code can't be shared.
These have to be kept the same by hand:

| What | Website | Mod |
| --- | --- | --- |
| AI design format and limits | `web/src/build/designSchema.ts`, `design.ts` | `ai/Design.java` |
| Library backup zips | `web/src/library/backup.ts` | `library/LibraryStore.java` |
| Hills | `web/src/build/hills.ts` | `edit/Fills.java` |
| Existing blocks as text for AI | `web/src/build/existing.ts` | `ai/ExistingBlocks.java` |
| Flying back to the selection | `web/src/build/box.ts` | `edit/Box.java` |
| Ores, Chests and outline colors | `web/src/world/outline.ts` | `places/BlockKinds.java` |
| Turning and flipping blocks | `web/src/world/state.ts` | Minecraft's own |
