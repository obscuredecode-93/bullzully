# CLAUDE.md — BULLZULLY

## Project Overview

BULLZULLY is a pixel-art side-scrolling **roguelike platformer** built with **Phaser 3** inside a **React** shell (MERN stack). The player fights through 4 procedurally-generated zones (Greenpath → DiscordVoid → MagheibaDungeon → Canada), each ending in a boss, with scores saved to a MongoDB-backed leaderboard. All sprites are generated programmatically at runtime — there are **no image asset files**.

See `ARCHITECTURE.md` for the deep reference (physics groups, event tables, gotchas). This file is the quick orientation.

## Tech Stack

- **Client:** Phaser 3.60, React 18, Vite 5 (`client/`)
- **Server:** Express 4, Mongoose 8, express-rate-limit, dotenv (`server/`)
- **DB:** MongoDB — Atlas via `MONGODB_URI` in `server/.env`, falls back to local `mongodb://127.0.0.1:27017/bullzully` in dev
- No test framework, no TypeScript, no linter configured

## Architecture

```
client/src/
├── main.jsx                 # React entry → App.jsx
├── App.jsx                  # Mounts Phaser canvas into #game-container (ref-guarded for StrictMode)
└── game/
    ├── config.js            # ALL tuning constants + createGameConfig() factory; scene order defined here
    ├── scenes/              # BootScene → MenuScene → GameScene (+HUDScene parallel) → Pause/GameOver/Leaderboard
    │   └── GameScene.js     # ~1000-line gameplay orchestrator: colliders, room/zone flow, save calls
    ├── entities/
    │   ├── Player.js        # Movement, melee/ranged, BULLZ special (3× damage multiplier)
    │   ├── enemies/         # PookieSigma, DiscordGhoster, BrainrotSpreader, ZullbullyKnight
    │   └── bosses/          # MagheibaChaasi, ZeusTata (exports BullyMaguire)
    ├── zones/               # One config object per zone (name, roomCount, enemyTypes weights, templates)
    ├── systems/ProceduralGen.js  # Seeded LCG RNG; picks room templates, places enemies/pickups
    └── utils/               # SpriteGenerator.js (runtime textures), combatFX.js (shared hit FX)

server/
├── server.js                # Express entry; CORS, rate limiting (prod only), Mongo connect
├── routes/game.js           # POST /api/game/save, GET /api/game/load/:sessionId (upsert per sessionId)
├── routes/scores.js         # POST /api/scores, GET /api/scores?limit=N
└── models/                  # GameState.js, Score.js
```

## Conventions

- **Zone registration:** zones export a config object; `GameScene.js` imports them into the ordered `const ZONES = [Greenpath, DiscordVoid, MagheibaDungeon, Canada]` array (~line 48). Adding a zone = new file in `zones/` + add to that array.
- **State between scenes/zones:** passed via `scene.start('GameScene', data)` init data — `{ zone, room, lives, health, ammo, score, zonesCompleted }`. No global store; `GameScene.init(data)` reads it with `??` defaults.
- **Cross-entity communication:** GameScene's scene emitter (`this.events`) is the hub — entities emit (`health-changed`, `enemy-killed`, `boss-killed`, …), HUDScene/GameScene listen. Exception: HUD polls `player.bullzCooldown` per-frame instead of events.
- **Constants:** every magic number lives in `game/config.js` — tune there, never inline.
- **Enemy groups:** `enemies` MUST be `physics.add.group()`, never `add.group()` — otherwise overlap callbacks silently never fire. Bosses are singleton sprites with per-boss colliders (`_addBossColliders`/`_removeBossColliders`).
- **Persistence:** sessionId UUID in `localStorage['bullzully_session']`; saves on room clear, zone transition, game over, pause-exit. All API calls fail silently (offline-tolerant).
- **Naming:** PascalCase classes/files for entities/scenes/zones; `_prefixed` private methods; SCREAMING_SNAKE constants.

## Known Issues / Active Work

1. **Platforms are non-functional (critical):** the ground is one continuous walkable strip, so all platforms can be skipped by walking. Need ground gaps/pits that force platform traversal — gap width scaled to zone difficulty but always within player jump-arc range (`PLAYER_SPEED` 180, `JUMP_VELOCITY` -430, `GRAVITY` 700).
2. **Enemies don't stay bound to platforms:** enemies spawned on platforms wander/fall off instead of patrolling their platform.
3. **Zone progression unverified:** confirm that defeating all enemies + boss opens the exit and that player state (health/lives/ammo/score) correctly carries into the next zone.
4. **Zones-completed stat shows 0 after game over** — likely lost somewhere in the `zonesCompleted` handoff between GameScene → GameOverScene.
5. **Leaderboard doesn't load/save locally** — check local MongoDB availability, silent try/catch swallowing errors, and the Vite `/api` proxy path.

## Commands

```bash
# Client (from client/) — http://localhost:5173
npm run dev        # Vite dev server; proxies /api → localhost:3001
npm run build      # Production build to dist/
npm run preview    # Serve the production build

# Server (from server/) — port 3001
npm run dev        # nodemon server.js
npm start          # node server.js
```

No test suite exists — verify changes by running the game.

## Bug-Fix Priority Order

When choosing what to work on: **critical bugs > gameplay logic > performance > architecture > polish.**
