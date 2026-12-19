# MC Build It (NeoForge mod)

Build mode for Minecraft Java 1.21.1 on NeoForge. MIT licensed.

- `/gamemode build` (or `/gamemode build <player>`): Spectator-style flying plus the MC Build It
  tools. Any other `/gamemode` (or F3+N / F3+F4) leaves Build mode. Needs cheats / operator, like
  vanilla `/gamemode`.
- **B** opens the Build panel (rebind under Options → Controls → MC Build It).
- **Settings** (Mods → MC Build It → Config): Info panel and Mini Map on/off, and your Anthropic
  API key for AI designs.

## Your Anthropic key

The mod never ships with a key. Each player pastes their own in Settings; it is saved at
`~/.mcbuildit/anthropic-key` (readable only by you), outside the game folder, so modpack exports
never include it. It is never logged or sent anywhere but api.anthropic.com. If no key is saved,
the `ANTHROPIC_API_KEY` environment variable is used.

## Building

Needs JDK 21.

```
./gradlew build              # jar in build/libs/
./gradlew runClient          # a dev game with the mod
./gradlew runGameTestServer  # automated in-game tests (src/gametest)
```
