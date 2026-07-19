/**
 * @fileoverview Zone 0 configuration — Greenpath of BULLZ.
 *
 * The opening zone. Forest theme with a green/brown colour palette.
 * Enemy mix is heavy on Pookie Sigma (basic melee) to ease the player in,
 * with occasional ZullbullyKnight (armoured, guard mechanic) for variety.
 *
 * All zone configs are plain data objects — no logic lives here.
 * ProceduralGen consumes this config to generate a randomised set of rooms.
 *
 * @module zones/Greenpath
 */

/**
 * @typedef {Object} PlatformDef
 * @property {number} x - Left edge in world-space pixels.
 * @property {number} y - Top edge in world-space pixels.
 * @property {number} w - Width in pixels.
 * @property {number} h - Height in pixels (32 = ground, 16 = floating platform).
 */

/**
 * @typedef {Object} SpawnPoint
 * @property {number} x - World-space X of the spawn hint.
 * @property {number} y - World-space Y (usually ground level minus a few pixels).
 */

/**
 * @typedef {Object} RoomTemplate
 * @property {string}        id          - Unique identifier for debugging.
 * @property {PlatformDef[]} platforms   - Static collision geometry.
 * @property {SpawnPoint[]}  enemyZones  - Candidate positions for enemy spawns.
 * @property {SpawnPoint[]}  pickupZones - Candidate positions for item drops.
 * @property {boolean}       [isBossRoom] - If true, ProceduralGen routes this to the boss slot.
 * @property {{x,y}}         [bossSpawn]  - Where the boss sprite is created.
 */

/** @type {Object} Zone configuration consumed by ProceduralGen. */
export const Greenpath = {
  /** Zone index used by GameScene to look up the zone from the ZONES array. */
  index: 0,

  /** Display name shown in the HUD zone label. */
  name: 'GREENPATH OF BULLZ',

  // Colour palette — used by SpriteGenerator to tint background/platform tiles.
  bgColor:          0x0d2b0d, // Very dark forest green for the far background.
  skyColor:         0x1a4a1a, // Mid-green for the sky layer.
  platformColor:    0x5c3d1a, // Brown earth colour for the underside of platforms.
  platformTopColor: 0x2d8a2d, // Bright green for the grass top edge.

  /**
   * Keys must match texture names created in SpriteGenerator.backgrounds()
   * and SpriteGenerator.platforms(). Missing keys fall back to 'plat_greenpath'.
   */
  bgTileKey:   'bg_greenpath',
  platformKey: 'plat_greenpath',

  /**
   * Total rooms the zone generates. ProceduralGen picks templates randomly
   * until it has this many, cycling through the template list if needed.
   */
  roomCount: 6,

  hasMidBoss:   false, // No mid-boss in Greenpath — that's zone 2.
  hasFinalBoss: false,

  /**
   * Weighted enemy type pool. PookieSigma appears 3× more often than ZullbullyKnight,
   * keeping the opening zone accessible while still having variety.
   * ProceduralGen picks types randomly from this array for each spawn point.
   */
  enemyTypes: ['PookieSigma', 'PookieSigma', 'PookieSigma', 'ZullbullyKnight'],

  /** Min/max enemies per room. Increased to 4–7 so elevated platforms reliably get 2+ enemies. */
  enemiesPerRoom: { min: 4, max: 7 },

  /**
   * Hand-crafted room templates. ProceduralGen shuffles these and selects
   * `roomCount` rooms from the pool (repeating if needed).
   *
   * Platform coordinates use the world-space origin (0,0 = top-left of room).
   * Ground is always at y=448 with h=32, giving a floor at y=480 (bottom edge).
   * Floating platforms use h=16 for a thinner look.
   */
  roomTemplates: [
    {
      id: 'gp_1', // Gentle staircase — good for learning the jump arc.
      platforms: [
        { x: 0,    y: 448, w: 1920, h: 32 }, // Full-width ground.
        { x: 280,  y: 360, w: 128,  h: 16 }, // patrolLeft=296  patrolRight=392
        { x: 560,  y: 300, w: 160,  h: 16 }, // patrolLeft=576  patrolRight=704
        { x: 860,  y: 340, w: 120,  h: 16 }, // patrolLeft=876  patrolRight=964
        { x: 1100, y: 280, w: 200,  h: 16 }, // patrolLeft=1116 patrolRight=1284
        { x: 1450, y: 320, w: 140,  h: 16 }, // patrolLeft=1466 patrolRight=1574
        { x: 1700, y: 360, w: 120,  h: 16 }, // patrolLeft=1716 patrolRight=1804
      ],
      // Elevated spawns sit ON platform tops (spawn.y = platform.y - 16 so gravity
      // drops them the remaining few px onto the surface).  patrolLeft/patrolRight
      // are the platform edges minus a 16px safety margin so enemies turn around
      // before stepping off.  Wide platforms (w ≥ 140) get two spawn positions.
      enemyZones: [
        { x: 300,  y: 410 },                                       // ground
        { x: 330,  y: 344, patrolLeft: 296,  patrolRight: 392  },  // plat 280/128
        { x: 370,  y: 344, patrolLeft: 296,  patrolRight: 392  },  // plat 280/128 (2nd)
        { x: 700,  y: 410 },                                       // ground
        { x: 610,  y: 284, patrolLeft: 576,  patrolRight: 704  },  // plat 560/160
        { x: 660,  y: 284, patrolLeft: 576,  patrolRight: 704  },  // plat 560/160 (2nd)
        { x: 1000, y: 410 },                                       // ground
        { x: 920,  y: 324, patrolLeft: 876,  patrolRight: 964  },  // plat 860/120
        { x: 1150, y: 264, patrolLeft: 1116, patrolRight: 1284 },  // plat 1100/200
        { x: 1210, y: 264, patrolLeft: 1116, patrolRight: 1284 },  // plat 1100/200 (2nd)
        { x: 1490, y: 304, patrolLeft: 1466, patrolRight: 1574 },  // plat 1450/140
        { x: 1740, y: 344, patrolLeft: 1716, patrolRight: 1804 },  // plat 1700/120
      ],
      pickupZones: [{ x: 580, y: 270 }, { x: 1120, y: 250 }],
    },
    {
      id: 'gp_2', // Ascending platforms, good rhythm.
      platforms: [
        { x: 0,    y: 448, w: 1920, h: 32 },
        { x: 200,  y: 340, w: 96,   h: 16 }, // patrolLeft=216  patrolRight=280
        { x: 420,  y: 280, w: 128,  h: 16 }, // patrolLeft=436  patrolRight=532
        { x: 680,  y: 220, w: 96,   h: 16 }, // patrolLeft=696  patrolRight=760
        { x: 900,  y: 300, w: 160,  h: 16 }, // patrolLeft=916  patrolRight=1044
        { x: 1150, y: 360, w: 80,   h: 16 }, // patrolLeft=1166 patrolRight=1214
        { x: 1350, y: 280, w: 200,  h: 16 }, // patrolLeft=1366 patrolRight=1534
        { x: 1650, y: 340, w: 160,  h: 16 }, // patrolLeft=1666 patrolRight=1794
      ],
      enemyZones: [
        { x: 250,  y: 410 },                                       // ground
        { x: 248,  y: 324, patrolLeft: 216,  patrolRight: 280  },  // plat 200/96
        { x: 460,  y: 264, patrolLeft: 436,  patrolRight: 532  },  // plat 420/128
        { x: 500,  y: 264, patrolLeft: 436,  patrolRight: 532  },  // plat 420/128 (2nd)
        { x: 718,  y: 204, patrolLeft: 696,  patrolRight: 760  },  // plat 680/96 — top
        { x: 600,  y: 410 },                                       // ground
        { x: 950,  y: 284, patrolLeft: 916,  patrolRight: 1044 },  // plat 900/160
        { x: 1000, y: 284, patrolLeft: 916,  patrolRight: 1044 },  // plat 900/160 (2nd)
        { x: 1190, y: 344, patrolLeft: 1166, patrolRight: 1214 },  // plat 1150/80
        { x: 1420, y: 264, patrolLeft: 1366, patrolRight: 1534 },  // plat 1350/200
        { x: 1480, y: 264, patrolLeft: 1366, patrolRight: 1534 },  // plat 1350/200 (2nd)
        { x: 1700, y: 324, patrolLeft: 1666, patrolRight: 1794 },  // plat 1650/160
        { x: 1750, y: 324, patrolLeft: 1666, patrolRight: 1794 },  // plat 1650/160 (2nd)
      ],
      pickupZones: [{ x: 700, y: 190 }, { x: 1370, y: 250 }],
    },
    {
      id: 'gp_3', // Wide platforms, easier navigation.
      platforms: [
        { x: 0,    y: 448, w: 1920, h: 32 },
        { x: 160,  y: 380, w: 200,  h: 16 }, // patrolLeft=176  patrolRight=344
        { x: 500,  y: 320, w: 256,  h: 16 }, // patrolLeft=516  patrolRight=740
        { x: 850,  y: 260, w: 128,  h: 16 }, // patrolLeft=866  patrolRight=962
        { x: 1080, y: 320, w: 160,  h: 16 }, // patrolLeft=1096 patrolRight=1224
        { x: 1360, y: 380, w: 96,   h: 16 }, // patrolLeft=1376 patrolRight=1440
        { x: 1580, y: 300, w: 224,  h: 16 }, // patrolLeft=1596 patrolRight=1788
      ],
      enemyZones: [
        { x: 200,  y: 410 },                                       // ground
        { x: 230,  y: 364, patrolLeft: 176,  patrolRight: 344  },  // plat 160/200
        { x: 290,  y: 364, patrolLeft: 176,  patrolRight: 344  },  // plat 160/200 (2nd)
        { x: 650,  y: 410 },                                       // ground
        { x: 580,  y: 304, patrolLeft: 516,  patrolRight: 740  },  // plat 500/256
        { x: 660,  y: 304, patrolLeft: 516,  patrolRight: 740  },  // plat 500/256 (2nd)
        { x: 914,  y: 244, patrolLeft: 866,  patrolRight: 962  },  // plat 850/128 — high
        { x: 1100, y: 410 },                                       // ground
        { x: 1130, y: 304, patrolLeft: 1096, patrolRight: 1224 },  // plat 1080/160
        { x: 1180, y: 304, patrolLeft: 1096, patrolRight: 1224 },  // plat 1080/160 (2nd)
        { x: 1408, y: 364, patrolLeft: 1376, patrolRight: 1440 },  // plat 1360/96
        { x: 1650, y: 284, patrolLeft: 1596, patrolRight: 1788 },  // plat 1580/224
        { x: 1720, y: 284, patrolLeft: 1596, patrolRight: 1788 },  // plat 1580/224 (2nd)
      ],
      pickupZones: [{ x: 870, y: 230 }, { x: 1600, y: 270 }],
    },
    {
      id: 'gp_4', // Three ground segments with gaps — introduces pit hazards.
      platforms: [
        { x: 0,    y: 448, w: 640,  h: 32 }, // Left ground segment.
        { x: 700,  y: 448, w: 560,  h: 32 }, // Centre segment.
        { x: 1350, y: 448, w: 570,  h: 32 }, // Right segment.
        { x: 320,  y: 350, w: 160,  h: 16 }, // patrolLeft=336  patrolRight=464
        { x: 600,  y: 280, w: 128,  h: 16 }, // patrolLeft=616  patrolRight=712
        { x: 900,  y: 330, w: 160,  h: 16 }, // patrolLeft=916  patrolRight=1044
        { x: 1200, y: 270, w: 128,  h: 16 }, // patrolLeft=1216 patrolRight=1312
        { x: 1500, y: 340, w: 160,  h: 16 }, // patrolLeft=1516 patrolRight=1644
        { x: 1750, y: 390, w: 80,   h: 16 }, // patrolLeft=1766 patrolRight=1814
      ],
      enemyZones: [
        { x: 200,  y: 410 },                                       // left ground
        { x: 380,  y: 334, patrolLeft: 336,  patrolRight: 464  },  // bridge 320/160
        { x: 420,  y: 334, patrolLeft: 336,  patrolRight: 464  },  // bridge 320/160 (2nd)
        { x: 650,  y: 264, patrolLeft: 616,  patrolRight: 712  },  // bridge 600/128
        { x: 900,  y: 410 },                                       // centre ground
        { x: 950,  y: 314, patrolLeft: 916,  patrolRight: 1044 },  // bridge 900/160
        { x: 1000, y: 314, patrolLeft: 916,  patrolRight: 1044 },  // bridge 900/160 (2nd)
        { x: 1258, y: 254, patrolLeft: 1216, patrolRight: 1312 },  // bridge 1200/128
        { x: 1500, y: 410 },                                       // right ground
        { x: 1560, y: 324, patrolLeft: 1516, patrolRight: 1644 },  // bridge 1500/160
        { x: 1610, y: 324, patrolLeft: 1516, patrolRight: 1644 },  // bridge 1500/160 (2nd)
        { x: 1790, y: 374, patrolLeft: 1766, patrolRight: 1814 },  // bridge 1750/80
      ],
      pickupZones: [{ x: 620, y: 250 }, { x: 1220, y: 240 }],
    },
  ],
};
