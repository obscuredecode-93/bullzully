/**
 * @fileoverview Terrain carving — ground gaps and stepping-stone platforms.
 *
 * Takes a room template's platform list and carves pits into the ground strip,
 * then bridges each pit with stepping-stone platforms that are guaranteed
 * reachable from the player's jump arc. This makes platforms load-bearing:
 * every carved gap is wider than the player's maximum flat jump, so the ground
 * path alone can never cross it.
 *
 * ## Jump-arc model
 *
 * All reachability is derived from the player's physics constants (passed in,
 * never hardcoded here):
 *  - max jump height       = v² / 2g
 *  - flat-jump airtime     = 2v / g
 *  - max flat reach        = runSpeed · 2v / g
 *  - reach onto a platform `rise` px higher:
 *      t_land = (v + √(v² − 2g·rise)) / g   (descending root)
 *      reach  = runSpeed · t_land
 *
 * A SAFE_JUMP_FACTOR margin plus a body-width margin is applied to every hop
 * so layouts never require frame-perfect jumps.
 *
 * ## Purity
 *
 * This module imports nothing (no Phaser, no config) so it can be executed in
 * plain Node for headless layout verification. Physics values arrive via
 * `computeJumpMetrics`, randomness via an injected `rand` function.
 *
 * @module systems/TerrainGen
 */

// ============================================================
// TUNING CONSTANTS
// ============================================================

/** Stepping-stone width in px (3 × 32px tiles — forgiving landing target). */
const STONE_WIDTH = 96;

/** Stepping-stone height in px (<32 so GameScene renders the platform texture). */
const STONE_HEIGHT = 16;

/** Ground to preserve on each side of a gap within its segment (3 tiles). */
const GAP_SHOULDER = 96;

/**
 * Fraction of the theoretical jump reach treated as safely jumpable.
 * 0.78 leaves ~22% margin for reaction time and imperfect takeoff position.
 */
const SAFE_JUMP_FACTOR = 0.78;

/** Extra horizontal margin per hop for the player's body width (px). */
const BODY_MARGIN = 24;

/**
 * Protected strip at the left edge of the room (px). Covers the room-entry
 * position (x=80), the death respawn point (x=120), and template enemy spawns
 * near the start — no gap is ever carved here.
 */
const SPAWN_PROTECT = 370;

/** Protected strip before the right edge — keeps the door approach walkable. */
const DOOR_PROTECT = 330;

/** Hard cap on stones per gap; wider gaps are clamped instead. */
const MAX_STONES = 3;

/** Minimum walkable ground between two carved gaps (px). */
const GAP_SEPARATION = 160;

// ============================================================
// JUMP METRICS
// ============================================================

/**
 * Derives the player's jump-arc envelope from raw physics constants.
 *
 * @param {object} physics
 * @param {number} physics.jumpVelocity - Initial jump velocity (negative = up).
 * @param {number} physics.gravity      - World gravity in px/s².
 * @param {number} physics.runSpeed     - Horizontal speed in px/s.
 * @returns {{v: number, gravity: number, runSpeed: number,
 *            maxJumpHeight: number, maxFlatReach: number}}
 */
export function computeJumpMetrics({ jumpVelocity, gravity, runSpeed }) {
  const v = Math.abs(jumpVelocity);
  return {
    v,
    gravity,
    runSpeed,
    maxJumpHeight: (v * v) / (2 * gravity),
    maxFlatReach:  runSpeed * (2 * v) / gravity,
  };
}

/**
 * Maximum horizontal distance the player can cover while landing `rise` px
 * HIGHER than the takeoff point. `rise <= 0` (landing level or lower) returns
 * the flat reach — falling further only adds distance, so flat reach is a
 * safe lower bound.
 *
 * @param {object} metrics - From computeJumpMetrics().
 * @param {number} rise    - Landing height above takeoff in px.
 * @returns {number} Horizontal reach in px (0 if the rise is unreachable).
 */
export function reachAtRise(metrics, rise) {
  if (rise <= 0) return metrics.maxFlatReach;
  const { v, gravity, runSpeed } = metrics;
  const disc = v * v - 2 * gravity * rise;
  if (disc <= 0) return 0;
  return (runSpeed * (v + Math.sqrt(disc))) / gravity;
}

// ============================================================
// DIFFICULTY SCALING
// ============================================================

/**
 * Gap parameters for a zone difficulty (0–3), all derived from jump metrics.
 *
 * Scaling design:
 *  - Zone 0: one narrow gap, one low stone — teaches the mechanic.
 *  - Zone 1: two gaps, slightly wider and higher stones.
 *  - Zones 2–3: two wide gaps needing 2–3 stone chains, alternating stone
 *    heights for a stair-step feel.
 *
 * Every gap is at least 1.05 × maxFlatReach wide, so no carved gap is ever
 * crossable without using its stones.
 *
 * @param {number} difficulty - Zone index, clamped to 0–3.
 * @param {object} metrics    - From computeJumpMetrics().
 * @returns {object} Parameter bundle used by planTerrain().
 */
export function gapParamsForDifficulty(difficulty, metrics) {
  const d        = Math.max(0, Math.min(3, difficulty));
  const safeFlat = SAFE_JUMP_FACTOR * metrics.maxFlatReach;

  return {
    difficulty:  d,
    gapCount:    d === 0 ? 1 : 2,
    minStones:   d >= 2 ? 2 : 1,
    // Stone height above ground grows with difficulty but stays well under
    // the max jump height (cap at 60% so the base hop is never tight).
    stoneRise:   Math.min(40 + d * 8, Math.floor(metrics.maxJumpHeight * 0.6)),
    // Later zones alternate stone heights (+16px) for stair-step variety.
    varyRise:    d >= 2,
    minGapWidth: Math.ceil(metrics.maxFlatReach * 1.05),
    targetGapWidth: Math.max(
      Math.ceil(metrics.maxFlatReach * 1.05),
      Math.round((1.35 + 0.45 * d) * safeFlat)
    ),
    /**
     * Longest edge-to-edge hop considered safe onto a platform `rise` px up.
     * @param {number} rise
     * @returns {number}
     */
    safeHop(rise) {
      return SAFE_JUMP_FACTOR * reachAtRise(metrics, rise) - BODY_MARGIN;
    },
  };
}

// ============================================================
// TERRAIN PLANNING
// ============================================================

/**
 * Carves difficulty-scaled gaps into a room's ground strip and bridges each
 * with reachable stepping stones.
 *
 * The room width is divided into `gapCount` bands (after reserving the spawn
 * and door strips); one gap is placed per band inside whichever ground segment
 * offers the most room. Templates that already ship segmented ground (their
 * own small hazard gaps) are handled naturally — carving only ever splits
 * existing segments and never touches the protected strips.
 *
 * @param {object}   opts
 * @param {Array<{x,y,w,h}>} opts.platforms - Template platform defs (ground h≥32).
 * @param {number}   opts.difficulty - Zone index 0–3.
 * @param {object}   opts.metrics    - From computeJumpMetrics().
 * @param {function} opts.rand       - RNG returning [0, 1) (seeded, injected).
 * @param {number}   opts.roomWidth  - Room width in px.
 * @returns {{platforms: Array, groundSegments: Array, stones: Array,
 *            gaps: Array<{left, right, width, stoneCount}>, groundTop: number}}
 */
export function planTerrain({ platforms, difficulty, metrics, rand, roomWidth }) {
  const ground   = platforms.filter(p => p.h >= 32);
  const floating = platforms.filter(p => p.h < 32); // Includes ceilings (h=16, y=0).

  // No ground to carve (shouldn't happen) — return the template untouched.
  if (!ground.length) {
    return { platforms, groundSegments: [], stones: [], gaps: [], groundTop: 0 };
  }

  const groundTop = Math.min(...ground.map(p => p.y));
  const params    = gapParamsForDifficulty(difficulty, metrics);

  let segments = ground
    .map(p => ({ x: p.x, y: p.y, w: p.w, h: p.h }))
    .sort((a, b) => a.x - b.x);

  // Reachable low template platforms are BRIDGE CANDIDATES: gap placement
  // prefers to sit beneath one, so hand-authored platforms become working
  // bridges instead of decoration. (This inverts the original rule, which
  // cosmetically avoided carving under low platforms — guaranteeing they
  // never mattered.) A candidate must be low enough that the ground→platform
  // hop stays comfortably inside the jump arc.
  const riseLimit = Math.floor(metrics.maxJumpHeight * 0.75);
  const bridgeCandidates = floating.filter(p => {
    const rise = groundTop - p.y;
    return rise >= 24 && rise <= riseLimit;
  });

  const carveMin = SPAWN_PROTECT;
  const carveMax = roomWidth - DOOR_PROTECT;

  const gaps    = [];
  const stones  = [];
  // Template platforms that substitute for stepping stones (see stone loop).
  const bridges = [];

  // Place gaps greedily: each iteration recomputes the valid carve windows
  // (segment interiors ∩ carve region, kept clear of already-placed gaps) and
  // carves into the widest one. Window-based placement — rather than fixed
  // bands — is what lets templates that ship pre-segmented ground (md_3, ca_2)
  // still receive a jump-proof gap in whichever segment has room for one.
  while (gaps.length < params.gapCount) {
    let best = null;
    for (const seg of segments) {
      let lo = Math.max(seg.x + GAP_SHOULDER, carveMin);
      let hi = Math.min(seg.x + seg.w - GAP_SHOULDER, carveMax);

      // Keep GAP_SEPARATION of walkable ground from every placed gap. A placed
      // gap is never inside a segment (segments were split around it), so it
      // can only trim one end of the window.
      for (const g of gaps) {
        const gl = g.left - GAP_SEPARATION;
        const gr = g.right + GAP_SEPARATION;
        if (gr > lo && gl < hi) {
          if ((g.left + g.right) / 2 < (lo + hi) / 2) lo = Math.max(lo, gr);
          else                                        hi = Math.min(hi, gl);
        }
      }

      if (hi - lo >= params.minGapWidth && (!best || hi - lo > best.hi - best.lo)) {
        best = { seg, lo, hi };
      }
    }
    // No window can host a jump-proof gap — stop rather than shrink below
    // minGapWidth (a too-narrow gap would be crossable without platforms).
    if (!best) break;

    const width = Math.min(params.targetGapWidth, Math.floor(best.hi - best.lo));

    // When more gaps are still to be placed, bias this one leftward so the
    // remaining window can host at least a minimum-width gap + separation.
    const gapsRemaining = params.gapCount - gaps.length - 1;
    let maxLeft = best.hi - width;
    if (gapsRemaining > 0) {
      const reserved = best.hi - width - GAP_SEPARATION - params.minGapWidth;
      if (reserved > best.lo) maxLeft = reserved;
    }

    // Prefer centering the gap beneath a bridge candidate that still fits this
    // window, so the platform spans the pit and becomes (part of) the crossing.
    // Fall back to a uniform random position when no candidate fits.
    const clampLeft = (v) => Math.round(Math.min(Math.max(v, best.lo), maxLeft));
    const usable = bridgeCandidates.filter(p => {
      const l = clampLeft(p.x + p.w / 2 - width / 2);
      return p.x < l + width - 24 && l + 24 < p.x + p.w; // Still overlaps after clamping.
    });

    let left;
    if (usable.length) {
      const p = usable[Math.floor(rand() * usable.length)];
      // Small jitter so the platform doesn't always sit dead-centre over the pit.
      left = clampLeft(p.x + p.w / 2 - width / 2 + (rand() - 0.5) * 40);
    } else {
      left = clampLeft(best.lo + rand() * (maxLeft - best.lo));
    }
    const right = left + width;

    // Split the host segment around the gap.
    segments = segments.flatMap(seg => {
      if (seg !== best.seg) return [seg];
      return [
        { ...seg, w: left - seg.x },
        { ...seg, x: right, w: seg.x + seg.w - right },
      ];
    });

    // ── Stepping stones (with bridge substitution) ──────────────────────────
    // Smallest chain (≥ zone minimum) whose worst hop fits the safe jump arc.
    // A stone slot is SKIPPED when a bridge candidate fully covers it AND the
    // hop into it fits the safe reach at the platform's own height: covering
    // the slot means its edges are at least as close as the stone's would be,
    // so checking the standard slot hop against safeHop(platform rise) proves
    // the crossing. (Hops OUT of a higher platform are descending — always at
    // least flat reach.) The hand-authored platform then carries the crossing
    // instead of a redundant stone stacking underneath it.
    const stoneCount = chooseStoneCount(width, params);
    const slotHop    = width / (stoneCount + 1) - STONE_WIDTH / 2;
    let stonesPlaced = 0;
    for (let i = 0; i < stoneCount; i++) {
      const rise = params.varyRise && i % 2 === 1
        ? params.stoneRise + 16
        : params.stoneRise;
      const cx = left + ((i + 1) / (stoneCount + 1)) * width;

      const substitute = bridgeCandidates.find(p =>
        p.x <= cx - STONE_WIDTH / 2 &&
        p.x + p.w >= cx + STONE_WIDTH / 2 &&
        params.safeHop(groundTop - p.y) >= slotHop
      );
      if (substitute) {
        if (!bridges.includes(substitute)) bridges.push(substitute);
        continue;
      }

      stones.push({
        x: Math.round(cx - STONE_WIDTH / 2),
        y: groundTop - rise,
        w: STONE_WIDTH,
        h: STONE_HEIGHT,
      });
      stonesPlaced++;
    }

    gaps.push({ left, right, width, stoneCount: stonesPlaced });
  }

  return {
    platforms: [...segments, ...floating, ...stones],
    groundSegments: segments,
    stones,
    // Template platforms acting as required crossing steps (already present in
    // `floating`, listed here for validation and downstream systems).
    bridges,
    gaps,
    groundTop,
  };
}

/**
 * Smallest stone count (≥ the zone minimum) whose longest hop fits the safe
 * jump arc at the worst-case stone height.
 *
 * With `n` evenly spaced stones the longest edge-to-edge hop is
 * `width / (n + 1) − STONE_WIDTH / 2` (ground lip → first stone edge).
 *
 * @param {number} width  - Gap width in px.
 * @param {object} params - From gapParamsForDifficulty().
 * @returns {number} Stone count (1–MAX_STONES).
 */
function chooseStoneCount(width, params) {
  const worstRise = params.stoneRise + (params.varyRise ? 16 : 0);
  for (let n = params.minStones; n <= MAX_STONES; n++) {
    const hop = width / (n + 1) - STONE_WIDTH / 2;
    if (hop <= params.safeHop(worstRise)) return n;
  }
  return MAX_STONES;
}

// ============================================================
// VALIDATION
// ============================================================

/**
 * Verifies a terrain plan against the jump arc. Returns human-readable issue
 * strings (empty array = valid). Checks per gap:
 *  1. The gap is wider than the max flat jump (platforms are truly required).
 *  2. Every hop in the crossing chain (ground lip → stones → far lip) is
 *     within the safe reach for its rise.
 *
 * Used by ProceduralGen as a dev-time warning and by the headless
 * verification script.
 *
 * @param {object} plan    - From planTerrain().
 * @param {object} metrics - From computeJumpMetrics().
 * @returns {string[]} Issues found (empty when the plan is fully crossable).
 */
export function validateTerrain(plan, metrics) {
  const issues = [];

  for (const gap of plan.gaps) {
    if (gap.width <= metrics.maxFlatReach) {
      issues.push(
        `gap at x=${gap.left} width=${gap.width} is crossable without platforms ` +
        `(maxFlatReach=${Math.round(metrics.maxFlatReach)})`
      );
    }

    // Crossing chain: near ground lip → required steps → far ground lip.
    // Required steps are the generated stones plus any bridge platforms that
    // substituted for a stone slot. Bridge edges are clamped to the gap span —
    // only the part hanging over the pit is usable for the crossing.
    const gapStones = plan.stones
      .filter(s => s.x + s.w / 2 > gap.left && s.x + s.w / 2 < gap.right)
      .map(s => ({ leftEdge: s.x, rightEdge: s.x + s.w, top: s.y }));

    const gapBridges = (plan.bridges ?? [])
      .filter(p => p.x < gap.right && gap.left < p.x + p.w)
      .map(p => ({
        leftEdge:  Math.max(p.x, gap.left),
        rightEdge: Math.min(p.x + p.w, gap.right),
        top:       p.y,
      }));

    const steps = [...gapStones, ...gapBridges].sort((a, b) => a.leftEdge - b.leftEdge);

    if (steps.length === 0) {
      issues.push(`gap at x=${gap.left} has no stepping stones or bridges`);
      continue;
    }

    const chain = [
      { leftEdge: gap.left, rightEdge: gap.left, top: plan.groundTop },
      ...steps,
      { leftEdge: gap.right, rightEdge: gap.right, top: plan.groundTop },
    ];

    for (let i = 0; i < chain.length - 1; i++) {
      const from = chain[i];
      const to   = chain[i + 1];
      const dist = to.leftEdge - from.rightEdge;       // Edge-to-edge horizontal.
      const rise = from.top - to.top;                  // Positive = landing higher.
      const safe = SAFE_JUMP_FACTOR * reachAtRise(metrics, rise) - BODY_MARGIN;
      if (dist > safe) {
        issues.push(
          `gap at x=${gap.left}: hop ${i} needs ${Math.round(dist)}px ` +
          `(rise ${Math.round(rise)}px) but safe reach is ${Math.round(safe)}px`
        );
      }
    }
  }

  return issues;
}
