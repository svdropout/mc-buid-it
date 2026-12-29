# Shared

What the website and the mod both use. A change here affects both, so check both builds.

| Path | What it is | Website | Mod |
| --- | --- | --- | --- |
| `prompts/designer-system.md` | Opus's instructions for AI designs | Copied into the server build | Copied into the jar |
| `tests/selection-box.json` | Where the selection box goes for each facing | `npm test` | Game tests |
| `tests/website-build.nbt` | A structure file the website exported | `npm test` (still writes it) | Game tests (Minecraft and the Library load it) |
| `tests/mod-build.nbt` | A structure file the mod exported | `npm test` (imports it) | – |
| `FEATURES.md` | What each version can do | | |

The two are written in different languages (TypeScript and Java), so code can't be shared.
These have to be kept the same by hand:

| What | Website | Mod |
| --- | --- | --- |
| AI design format and limits | `web/src/build/designSchema.ts`, `design.ts` | `ai/Design.java` |
| Library backup zips | `web/src/library/backup.ts` | `library/LibraryStore.java` |
| Turning and flipping blocks | `web/src/world/state.ts` | Minecraft's own |
