# MC Build It

Explore Minecraft Java Edition worlds and build in them: select, copy, move, fill, keep a
library of builds, and have AI design them. It comes in two versions with the same tools:

| | What it is | Code | How it's released |
| --- | --- | --- | --- |
| **Website** | Opens a saved world in the browser | [`web/`](web/README.md) | Railway deploys `main` |
| **Mod** | A Build mode inside the game (NeoForge, Minecraft 1.21.1) | [`mod/`](mod/README.md) | A zip on GitHub Releases |

What both use is in [`shared/`](shared/README.md). What each can do, and what's still missing, is
in [`shared/FEATURES.md`](shared/FEATURES.md).

## Commands

Website, from this folder:

```bash
npm install
npm run dev        # http://localhost:5178
npm run build      # what Railway runs
npm test           # the website's tests
npm start          # the production server, after a build
```

Its settings (`.env.local`) go in this folder too; see [web/API-KEY.md](web/API-KEY.md).

To host your own copy, follow [SETUP.md](SETUP.md).

Mod, from `mod/` (Java 21):

```bash
./gradlew build                 # the jar, in build/libs/
./gradlew runGameTestServer     # automated tests
sh release/make-release.sh      # the zip for players, in build/dist/
```

## Versions

From 0.4 on, the same first two numbers mean the same features in both: web 0.4.x and mod 0.4.x
match. The last number is for fixes and can differ.
