// Phase 3 Tasks A102 & A106: Per-user language profile, show_everything flag,
// soft English hold-back (0.3x when >=70% local plays), and concentric exploration rings.
import { Router } from 'express';
import { query } from './db.js';
import { HttpError, wrap } from './util.js';
import { invalidateShelfCache } from './shelves.js';

export const LOCAL_LANGUAGES = new Set(['urdu', 'punjabi', 'hindi']);

// Concentric exploration rings walking outward from local languages
export const EXPLORATION_RINGS = [
  ['urdu'],
  ['punjabi'],
  ['hindi'],
  ['arabic', 'korean', 'japanese'],
  ['english', 'instrumental'],
];

const REGION_TO_LANG = {
  pakistani: 'urdu',
  punjabi: 'punjabi',
  indian: 'hindi',
  korean: 'korean',
  japanese: 'japanese',
  arabic: 'arabic',
  international: 'english',
};

export async function loadPhase3Weights(tx = null) {
  const defaults = {
    english_holdback_mult: 0.3,
    local_share_threshold: 0.7,
    strong_skip_artist_penalty: 0.5,
    strong_skip_genre_penalty: 0.2,
    strong_skip_decay_days: 7,
    weak_scroll_artist_penalty: 0.1,
    weak_scroll_genre_penalty: 0.05,
    weak_scroll_decay_days: 2,
    dislike_penalty_cap: 0.6,
  };
  try {
    const rows = await query('SELECT weight_key, weight_val FROM phase3_weights', {}, tx);
    for (const r of rows) {
      if (r.weight_key in defaults && Number.isFinite(Number(r.weight_val))) {
        defaults[r.weight_key] = Number(r.weight_val);
      }
    }
  } catch {
    // Table not migrated yet — fall back to defaults
  }
  return defaults;
}

/**
 * Rebuild user_language_profile from sign-up languages, region_pref, and last 50 plays.
 */
export async function rebuildUserLanguageProfile(userId, tx = null) {
  const [userRows, profRows, playRows] = await Promise.all([
    query('SELECT region_pref FROM users WHERE user_id = @u', { u: userId }, tx),
    query('SELECT languages, show_everything, history_paused, habit_learning_enabled FROM user_profile WHERE user_id = @u', { u: userId }, tx),
    query(
      `SELECT COALESCE(s.language, 'english') AS language, COUNT(*)::int AS cnt
       FROM (
         SELECT song_id FROM listening_history
         WHERE user_id = @u AND EXISTS (
           SELECT 1 FROM user_profile p WHERE p.user_id = @u
           AND p.habit_learning_enabled AND NOT p.history_paused
         )
         ORDER BY played_at DESC
         LIMIT 50
       ) recent
       JOIN songs s ON s.song_id = recent.song_id
       GROUP BY COALESCE(s.language, 'english')`,
      { u: userId },
      tx
    ),
  ]);

  const regionPref = userRows[0]?.region_pref || 'all';
  const signupLangs = Array.isArray(profRows[0]?.languages) ? profRows[0].languages : [];
  const showEverything = Boolean(profRows[0]?.show_everything);

  const scores = new Map();
  const playCounts = new Map();

  // Sign-up language priors (gentle base weight)
  for (const raw of signupLangs) {
    const l = String(raw || '').trim().toLowerCase();
    if (!l) continue;
    scores.set(l, (scores.get(l) || 0) + 1.5);
  }
  // Region preference prior
  if (regionPref && REGION_TO_LANG[regionPref]) {
    const rl = REGION_TO_LANG[regionPref];
    scores.set(rl, (scores.get(rl) || 0) + 1.0);
  }
  // Last 50 plays (dominant signal)
  let totalPlays = 0;
  let localPlays = 0;
  for (const r of playRows) {
    const lang = String(r.language || 'english').toLowerCase();
    const cnt = Number(r.cnt || 0);
    totalPlays += cnt;
    if (LOCAL_LANGUAGES.has(lang)) localPlays += cnt;
    playCounts.set(lang, cnt);
    scores.set(lang, (scores.get(lang) || 0) + cnt * 2.0);
  }

  const totalScore = [...scores.values()].reduce((a, b) => a + b, 0) || 1;
  const entries = [...scores.entries()]
    .map(([language, s]) => ({
      language,
      weight: Number((s / totalScore).toFixed(4)),
      play_count: playCounts.get(language) || 0,
    }))
    .sort((a, b) => b.weight - a.weight);

  // Persist into user_language_profile
  const persist = profRows[0]?.habit_learning_enabled && !profRows[0].history_paused;
  if (persist) await query('DELETE FROM user_language_profile WHERE user_id = @u', { u: userId }, tx);
  for (const e of persist ? entries : []) {
    await query(
      `INSERT INTO user_language_profile (user_id, language, weight, play_count, updated_at)
       VALUES (@u, @lang, @w, @c, now())
       ON CONFLICT (user_id, language) DO UPDATE
       SET weight = EXCLUDED.weight, play_count = EXCLUDED.play_count, updated_at = now()`,
      { u: userId, lang: e.language, w: e.weight, c: e.play_count },
      tx
    );
  }

  // Local share: from plays if >=3 plays exist, else from sign-up/region priors
  let localShare = 0;
  if (totalPlays >= 3) {
    localShare = localPlays / totalPlays;
  } else {
    localShare = entries
      .filter((e) => LOCAL_LANGUAGES.has(e.language))
      .reduce((a, e) => a + e.weight, 0);
  }

  return {
    user_id: userId,
    show_everything: showEverything,
    total_recent_plays: totalPlays,
    local_share: Number(localShare.toFixed(4)),
    languages: entries,
  };
}

export async function getUserLanguageProfile(userId, tx = null) {
  const [rows, profRows] = await Promise.all([
    query(
      `SELECT language, weight, play_count, updated_at
       FROM user_language_profile
       WHERE user_id = @u
       ORDER BY weight DESC`,
      { u: userId },
      tx
    ),
    query('SELECT show_everything FROM user_profile WHERE user_id = @u', { u: userId }, tx),
  ]);

  if (!rows.length) {
    return rebuildUserLanguageProfile(userId, tx);
  }

  const totalPlays = rows.reduce((a, r) => a + Number(r.play_count || 0), 0);
  const localPlays = rows
    .filter((r) => LOCAL_LANGUAGES.has(String(r.language).toLowerCase()))
    .reduce((a, r) => a + Number(r.play_count || 0), 0);

  const localShare = totalPlays >= 3
    ? localPlays / totalPlays
    : rows
        .filter((r) => LOCAL_LANGUAGES.has(String(r.language).toLowerCase()))
        .reduce((a, r) => a + Number(r.weight || 0), 0);

  return {
    user_id: userId,
    show_everything: Boolean(profRows[0]?.show_everything),
    total_recent_plays: totalPlays,
    local_share: Number(localShare.toFixed(4)),
    languages: rows.map((r) => ({
      language: r.language,
      weight: Number(r.weight),
      play_count: Number(r.play_count || 0),
    })),
  };
}

/**
 * A106: Soft hold-back multiplier for international English songs.
 * Multiplies by 0.3 when >= 70% of recent plays are Urdu, Punjabi, or Hindi,
 * unless show_everything is enabled.
 */
export function computeLanguageMultiplier({ songLanguage, songRegion, localShare, showEverything, weights }) {
  if (showEverything) return 1.0;
  const lang = String(songLanguage || 'english').toLowerCase();
  const region = String(songRegion || 'international').toLowerCase();
  const threshold = weights?.local_share_threshold ?? 0.7;
  const mult = weights?.english_holdback_mult ?? 0.3;
  if (localShare >= threshold && lang === 'english' && region === 'international') {
    return mult;
  }
  return 1.0;
}

/**
 * A106: Concentric exploration ring priority.
 * A ring opens only when the user has accepted (played/weighted) the previous ring.
 */
export function getOpenExplorationRings(profile) {
  const accepted = new Set(
    (profile?.languages || [])
      .filter((l) => Number(l.play_count || 0) > 0 || Number(l.weight || 0) >= 0.15)
      .map((l) => String(l.language).toLowerCase())
  );
  if (profile?.show_everything) {
    return EXPLORATION_RINGS.flat();
  }
  const open = [];
  for (let i = 0; i < EXPLORATION_RINGS.length; i++) {
    const ring = EXPLORATION_RINGS[i];
    open.push(...ring);
    const hasAcceptedThisRing = ring.some((l) => accepted.has(l));
    // Open next ring only if user has accepted this ring (or if user has no local history at all)
    if (!hasAcceptedThisRing && accepted.size > 0) {
      break;
    }
  }
  return open;
}

export const languageProfileRouter = Router();

languageProfileRouter.get('/language-profile', wrap(async (req, res) => {
  const profile = await getUserLanguageProfile(req.user.id);
  res.json({
    ...profile,
    open_exploration_rings: getOpenExplorationRings(profile),
  });
}));

languageProfileRouter.put('/language-profile', wrap(async (req, res) => {
  const { show_everything } = req.body || {};
  if (typeof show_everything !== 'boolean') {
    throw new HttpError(400, 'show_everything must be a boolean');
  }
  await query(
    `INSERT INTO user_profile (user_id, show_everything)
     VALUES (@u, @se)
     ON CONFLICT (user_id) DO UPDATE SET show_everything = EXCLUDED.show_everything`,
    { u: req.user.id, se: show_everything }
  );
  invalidateShelfCache(req.user.id);
  const profile = await getUserLanguageProfile(req.user.id);
  res.json({
    ...profile,
    open_exploration_rings: getOpenExplorationRings(profile),
  });
}));
