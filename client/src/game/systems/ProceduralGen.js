/**
 * @fileoverview Procedural room generator for BULLZULLY zones.
 *
 * ProceduralGen takes a zone config (from zones/*.js) and produces an ordered
 * list of fully-configured room objects ready for GameScene to load one by one.
 *
 * ## How it works
 *
 * 1. A seed is passed in at construction time. The same seed always produces
 *    the same room sequence — useful for debugging a specific layout.
 *
 * 2. `generateZone()` separates the zone's room templates into "normal" and
 *    "boss" buckets, shuffles the normal templates, and selects `roomCount`
 *    rooms (repeating templates if there are fewer templates than rooms needed).
 *
 * 3. Each selected template is enriched with:
 *    - Randomised enemy spawns (type chosen from zone's `enemyTypes` pool,
 *      position jittered ±30px from the template's hint point)
 *    - Randomised pickup spawns (type drawn from a weighted probability table)
 *    - Zone colour metadata used by `_buildPlatform()` to select textures
 *
 * 4. The boss room (if the zone has one) is appended last with no enemy spawns.
 *
 * @module systems/ProceduralGen
 */

import { computeJumpMetrics, planTerrain, validateTerrain } from './TerrainGen.js';

// ============================================================
// LCG CONSTANTS — Linear Congruential Generator
// ============================================================

/**
 * Multiplier and increment for the LCG RNG.
 * These are the same constants used by glibc's rand() implementation,
 * which is well-studied and produces a good distribution for game use.
 * Using an LCG (rather than Math.random) ensures the same seed always
 * gives the same sequence, making room layouts reproducible.
 */
const LCG_MULTIPLIER = 1664525;
const LCG_INCREMENT  = 1013904223;

export class ProceduralGen {
  /**
   * @param {number} [seed] - RNG seed. Defaults to Date.now() for a different
   *   layout each play session. Pass a fixed value to reproduce a specific run.
   * @param {object} [options]
   * @param {object} [options.physics]   - Player physics constants
   *   ({ jumpVelocity, gravity, runSpeed }) used to carve ground gaps that are
   *   provably crossable via stepping stones. Omitted → no gaps are carved
   *   (templates load verbatim).
   * @param {number} [options.roomWidth] - Room width in px (default 1920).
   */
  constructor(seed, options = {}) {
    this._seed      = seed || Date.now();
    this._roomWidth = options.roomWidth ?? 1920;
    this._metrics   = options.physics ? computeJumpMetrics(options.physics) : null;
  }

  // ============================================================
  // RNG CORE
  // ============================================================

  /**
   * Advances the LCG state and returns a float in [0, 1).
   *
   * The `& 0xffffffff` masks to 32 bits (simulating C's unsigned int overflow).
   * `>>> 0` converts the signed 32-bit result to unsigned before dividing,
   * preventing negative numbers that would break probability calculations.
   *
   * @returns {number} Pseudo-random float in [0, 1).
   */
  _rand() {
    this._seed = (this._seed * LCG_MULTIPLIER + LCG_INCREMENT) & 0xffffffff;
    return (this._seed >>> 0) / 0xffffffff;
  }

  /**
   * Returns a random integer in the inclusive range [min, max].
   *
   * @param {number} min - Lower bound (inclusive).
   * @param {number} max - Upper bound (inclusive).
   * @returns {number}
   */
  _randInt(min, max) {
    return Math.floor(this._rand() * (max - min + 1)) + min;
  }

  /**
   * Fisher-Yates shuffle using the seeded RNG.
   * Returns a new array — the original is not mutated.
   *
   * @template T
   * @param {T[]} arr - Array to shuffle.
   * @returns {T[]} A new shuffled copy.
   */
  _shuffle(arr) {
    const a = [...arr];
    // Iterate from the end, swapping each element with a random earlier element.
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this._rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // ============================================================
  // PUBLIC API
  // ============================================================

  /**
   * Generate the full ordered room list for a zone.
   *
   * The returned array is consumed by GameScene._loadRoom() one room at a time
   * as the player progresses. Array index = room index in play order.
   *
   * @param {Object}   zoneConfig                    - Zone definition (see zones/*.js).
   * @param {number}   zoneConfig.roomCount           - Total rooms including boss room.
   * @param {Object[]} zoneConfig.roomTemplates       - Available layout templates.
   * @param {boolean}  zoneConfig.hasMidBoss          - Whether a mid-boss room exists.
   * @param {boolean}  zoneConfig.hasFinalBoss        - Whether a final-boss room exists.
   * @param {string[]} zoneConfig.enemyTypes          - Enemy type pool for spawning.
   * @param {{min,max}} zoneConfig.enemiesPerRoom     - Enemy count range per room.
   * @returns {Object[]} Ordered array of room config objects ready for GameScene.
   */
  generateZone(zoneConfig) {
    const { roomCount, roomTemplates, hasMidBoss, hasFinalBoss,
            enemyTypes, enemiesPerRoom } = zoneConfig;

    // Split templates into normal rooms and boss-specific rooms.
    const bossTemplates  = roomTemplates.filter(t => t.isBossRoom);
    const normalTemplates = roomTemplates.filter(t => !t.isBossRoom);

    // Boss room takes one slot, so normal rooms fill the remainder.
    const bossRoom    = hasMidBoss || hasFinalBoss ? bossTemplates[0] : null;
    const normalCount = bossRoom ? roomCount - 1 : roomCount;

    // Shuffle ensures the player doesn't see the same room order every run.
    const shuffled = this._shuffle(normalTemplates);

    // If we need more rooms than templates, cycle through with modulo.
    const selectedNormal = [];
    for (let i = 0; i < normalCount; i++) {
      selectedNormal.push(shuffled[i % shuffled.length]);
    }

    // Enrich each selected template with randomised spawns.
    const rooms = selectedNormal.map((template, idx) =>
      this._buildRoomConfig(template, zoneConfig, idx, false)
    );

    // Boss room is always last — the player must clear all normal rooms first.
    if (bossRoom) {
      rooms.push(this._buildBossRoomConfig(bossRoom, zoneConfig, hasFinalBoss));
    }

    return rooms;
  }

  // ============================================================
  // INTERNAL BUILDERS
  // ============================================================

  /**
   * Enrich a normal room template with randomised enemy and pickup spawns.
   *
   * @param {Object}  template   - Raw room template from the zone config.
   * @param {Object}  zoneConfig - Parent zone config (provides enemy pool, colours).
   * @param {number}  roomIdx    - 0-based position in the final room array.
   * @param {boolean} _isBoss    - Unused; kept for potential future differentiation.
   * @returns {Object} Fully-configured room object for GameScene.
   */
  _buildRoomConfig(template, zoneConfig, roomIdx, _isBoss) {
    const { enemyTypes, enemiesPerRoom } = zoneConfig;

    // ── Terrain carving ────────────────────────────────────────────────────
    // Carve difficulty-scaled ground gaps and bridge them with stepping stones
    // sized from the player's jump arc. Boss rooms are exempt (flat arenas).
    // A fresh platforms array is built per room — never mutate the template's.
    let platforms = template.platforms;
    let terrain   = null;
    if (this._metrics) {
      terrain = planTerrain({
        platforms,
        difficulty: zoneConfig.index ?? 0,
        metrics:    this._metrics,
        rand:       () => this._rand(),
        roomWidth:  this._roomWidth,
      });
      platforms = terrain.platforms;

      // Dev safety net — a generated layout that fails jump-arc validation is
      // a bug in TerrainGen, not a tolerable variation. Surface it loudly.
      const issues = validateTerrain(terrain, this._metrics);
      if (issues.length) {
        console.warn(`[ProceduralGen] terrain issues in '${template.id}':`, issues);
      }
    }

    // Pick a random enemy count within the zone's defined range.
    const count = this._randInt(enemiesPerRoom.min, enemiesPerRoom.max);

    // Elevated (platform) spawn zones fill BEFORE ground zones: an enemy on a
    // platform gates room clear and can only be reached by jumping up to it,
    // which keeps template platforms progression-relevant. Shuffling within
    // each tier keeps placement varied run to run.
    const elevatedZones = template.enemyZones.filter(z => z.patrolLeft !== undefined || z.y <= 380);
    const groundZones   = template.enemyZones.filter(z => z.patrolLeft === undefined && z.y > 380);
    const spawnZones    = [...this._shuffle(elevatedZones), ...this._shuffle(groundZones)];

    // Floating platforms (excludes ground rows and the ceiling strip) — used
    // to bind unbounded elevated spawns to the platform they stand on.
    const floatingPlatforms = platforms.filter(p => p.h < 32 && p.y > 50);

    const enemySpawns = spawnZones
      // Never spawn more enemies than there are hint positions.
      .slice(0, Math.min(count, spawnZones.length))
      .map(pos => {
        // Jitter X within ±20px — smaller than before so platform enemies stay
        // inside their patrol bounds (which are already tight on narrow platforms).
        const jitter = this._randInt(-20, 20);
        const spawn = {
          x:    pos.x + jitter,
          y:    pos.y,
          type: enemyTypes[Math.floor(this._rand() * enemyTypes.length)],
        };
        // Pass platform patrol bounds if defined on the enemyZone.
        // These clamp the enemy's horizontal movement to the platform it spawns on.
        if (pos.patrolLeft  !== undefined) spawn.patrolLeft  = pos.patrolLeft;
        if (pos.patrolRight !== undefined) spawn.patrolRight = pos.patrolRight;
        // Ground-level spawns must not sit over a carved gap, and their patrol
        // must not walk them into one — snap them to their ground segment.
        let fitted = terrain ? this._fitGroundSpawn(spawn, terrain.groundSegments) : spawn;
        // Elevated spawns without authored bounds get bound to their platform:
        // the ±80px constructor default overhangs narrow platforms, letting a
        // chasing enemy walk off the edge and glide toward the player.
        fitted = this._fitElevatedSpawn(fitted, floatingPlatforms);
        return fitted;
      });

    // Spawn 0–2 pickups per room; more would trivialise resource management.
    const pickupCount = this._randInt(0, Math.min(2, template.pickupZones.length));

    // Route pickups onto UNUSED platforms first — template platforms with no
    // gap beneath and no enemy standing on them — so fewer platforms roll as
    // pure decoration. Remaining pickups fall back to template pickup zones.
    const unusedPlatforms = this._shuffle(
      this._findUnusedPlatforms(platforms, terrain, enemySpawns)
    );
    const fallbackZones = this._shuffle([...template.pickupZones]);

    const pickupSpawns = [];
    for (let i = 0; i < pickupCount; i++) {
      const plat = unusedPlatforms.pop();
      if (plat) {
        pickupSpawns.push({
          x:    Math.round(plat.x + plat.w / 2),
          y:    plat.y - 24, // Hover just above the platform surface.
          type: this._randomPickupType(),
        });
      } else {
        const pos = fallbackZones.pop();
        if (!pos) break;
        pickupSpawns.push({
          x:    pos.x + this._randInt(-20, 20), // Slight position variance.
          y:    pos.y,
          type: this._randomPickupType(),        // Drawn from weighted probability table.
        });
      }
    }

    return {
      // Spread the template's spawn-hint geometry verbatim; platforms are the
      // carved copy (template ground split by gaps + stepping stones added).
      ...template,
      platforms,
      // Terrain metadata: carved gap spans and final ground segments. Consumed
      // by the headless layout verifier; also available to future systems
      // (e.g., pit visuals or minimap).
      gaps:           terrain?.gaps           ?? [],
      stones:         terrain?.stones         ?? [],
      bridges:        terrain?.bridges        ?? [],
      groundTop:      terrain?.groundTop      ?? 448,
      groundSegments: terrain?.groundSegments ?? template.platforms.filter(p => p.h >= 32),
      isBossRoom:  false,
      enemySpawns,
      pickupSpawns,
      index:       roomIdx,
      bgKey:       zoneConfig.bgTileKey,
      platformKey: zoneConfig.platformKey,
      // Colour metadata used by _buildPlatform() to select the right tile texture.
      zoneColors: {
        bg:          zoneConfig.bgColor,
        platform:    zoneConfig.platformColor,
        platformTop: zoneConfig.platformTopColor,
      },
    };
  }

  /**
   * Template platforms that currently serve no purpose in this room roll:
   * no carved gap beneath them (not a bridge) and no enemy standing on them.
   * These are the preferred targets for pickup placement.
   *
   * @param {Array<{x,y,w,h}>} platforms  - Final room platform list (carved).
   * @param {?object}          terrain    - planTerrain() result (null = no carving).
   * @param {Array}            enemySpawns - Final enemy spawn list for the room.
   * @returns {Array<{x,y,w,h}>} Unused template platforms.
   */
  _findUnusedPlatforms(platforms, terrain, enemySpawns) {
    if (!terrain) return [];
    // Generated stepping stones share object identity with entries in `platforms`.
    const stones = new Set(terrain.stones);
    return platforms.filter(p =>
      p.h < 32 && p.y > 50 &&       // Floating platform; excludes ground and ceiling strips.
      !stones.has(p) &&             // Not a generated stepping stone.
      !terrain.gaps.some(g => p.x < g.right && g.left < p.x + p.w) &&
      !enemySpawns.some(e =>
        e.x >= p.x - 8 && e.x <= p.x + p.w + 8 && Math.abs(e.y - (p.y - 16)) <= 24)
    );
  }

  /**
   * Binds an elevated enemy spawn without authored patrol bounds to the
   * platform it stands on.
   *
   * Elevated spawns (y ≤ 380) that lack template patrolLeft/patrolRight would
   * fall back to the enemy constructor's ±80px default — wider than many
   * platforms (64–160px), so a chasing enemy could walk past the platform edge
   * before the bound check fires, go airborne, and glide down toward the
   * player. Mirrors _fitGroundSpawn: same 16px edge margin the hand-authored
   * templates use, and the spawn x is pulled inside the platform in case
   * jitter pushed it past an edge.
   *
   * No-op for ground spawns and spawns that already have bounds. If no
   * supporting platform matches (spawn hint floats in open air), the spawn is
   * left untouched — the constructor default applies as before.
   *
   * @param {object} spawn - Spawn object ({ x, y, type, [patrolLeft/Right] }).
   * @param {Array<{x,y,w,h}>} floatingPlatforms - Floating platforms in the room.
   * @returns {object} The same spawn object, adjusted in place.
   */
  _fitElevatedSpawn(spawn, floatingPlatforms) {
    if (spawn.patrolLeft !== undefined || spawn.y > 380) return spawn;

    // Supporting platform: spawn hint sits just above its top surface
    // (templates place elevated hints 16–30px above platform.y). Pick the
    // closest vertical match among platforms spanning the spawn x.
    // The 28px x-window covers the ±20px spawn jitter pushing a hint just past
    // a platform edge; the clamp below pulls the spawn back inside afterwards.
    let plat = null, bestDy = Infinity;
    for (const p of floatingPlatforms) {
      if (spawn.x < p.x - 28 || spawn.x > p.x + p.w + 28) continue;
      const dy = Math.abs(spawn.y - (p.y - 16));
      if (dy <= 24 && dy < bestDy) { bestDy = dy; plat = p; }
    }
    if (!plat) return spawn;

    // Same convention as authored templates: platform edges minus 16px margin.
    spawn.patrolLeft  = plat.x + 16;
    spawn.patrolRight = plat.x + plat.w - 16;
    spawn.x = Math.max(spawn.patrolLeft, Math.min(spawn.x, spawn.patrolRight));
    return spawn;
  }

  /**
   * Snaps a ground-level enemy spawn onto solid ground after gap carving.
   *
   * Applies only to ground spawns (y > 380 and no explicit patrol bounds —
   * elevated platform spawns keep their template-defined bounds untouched):
   *  1. If the spawn's x now hangs over a carved gap, it is relocated to the
   *     nearest ground segment's interior.
   *  2. Its patrol range (default ±80px in the enemy constructors) is clamped
   *     to the segment edges so the enemy never patrols into a pit.
   *
   * @param {object} spawn    - Spawn object ({ x, y, type, [patrolLeft/Right] }).
   * @param {Array<{x,w}>} segments - Final ground segments after carving.
   * @returns {object} The same spawn object, adjusted in place.
   */
  _fitGroundSpawn(spawn, segments) {
    const isGroundSpawn = spawn.patrolLeft === undefined && spawn.y > 380;
    if (!isGroundSpawn || !segments.length) return spawn;

    // Nearest segment interior point to the spawn's current x.
    let seg = null, segX = spawn.x, bestDist = Infinity;
    for (const g of segments) {
      const margin = Math.min(48, g.w / 2);
      const cx     = Math.max(g.x + margin, Math.min(spawn.x, g.x + g.w - margin));
      const dist   = Math.abs(cx - spawn.x);
      if (dist < bestDist) { bestDist = dist; seg = g; segX = cx; }
    }

    spawn.x = Math.round(segX);
    // Clamp the default ±80 patrol to the segment, 16px inside each edge.
    spawn.patrolLeft  = Math.max(seg.x + 16,         spawn.x - 80);
    spawn.patrolRight = Math.min(seg.x + seg.w - 16, spawn.x + 80);
    return spawn;
  }

  /**
   * Build the boss room config. Enemy spawns are empty — the boss IS the room.
   * Pickups are placed at all defined positions (boss fights deserve more healing).
   *
   * @param {Object}  template     - Boss room template (isBossRoom: true).
   * @param {Object}  zoneConfig   - Parent zone config.
   * @param {boolean} isFinalBoss  - True for Canada's Bully Maguire; false for mid-boss.
   * @returns {Object} Boss room config for GameScene.
   */
  _buildBossRoomConfig(template, zoneConfig, isFinalBoss) {
    // All pickup positions are used in boss rooms — the player needs resources.
    const pickupSpawns = template.pickupZones.map(pos => ({
      x:    pos.x,
      y:    pos.y,
      type: this._randomPickupType(),
    }));

    return {
      ...template,
      isBossRoom:  true,
      isFinalBoss,
      enemySpawns: [],  // No regular enemies in boss rooms.
      pickupSpawns,
      index:       999, // Sentinel value — boss room is always the last room.
      bgKey:       zoneConfig.bgTileKey,
      platformKey: zoneConfig.platformKey,
      // `bossType` tells GameScene which boss class to instantiate.
      bossType: isFinalBoss ? 'BullyMaguire' : 'MagheibaChaasi',
      zoneColors: {
        bg:          zoneConfig.bgColor,
        platform:    zoneConfig.platformColor,
        platformTop: zoneConfig.platformTopColor,
      },
    };
  }

  /**
   * Draw a random pickup type from a weighted probability table.
   *
   * Weights sum to 1.0. Health is most common (40%) because running out of HP
   * is the most common failure mode; shield is rarest (10%) because it's powerful.
   *
   * @returns {'health'|'ammo'|'speed'|'shield'}
   */
  _randomPickupType() {
    const types   = ['health', 'ammo',  'speed', 'shield'];
    const weights = [0.40,     0.35,    0.15,    0.10   ];
    // Walk the cumulative weight table until we exceed the random draw.
    const r = this._rand();
    let cumulative = 0;
    for (let i = 0; i < types.length; i++) {
      cumulative += weights[i];
      if (r < cumulative) return types[i];
    }
    // Fallback — should never be reached if weights sum to 1.0.
    return 'health';
  }
}
