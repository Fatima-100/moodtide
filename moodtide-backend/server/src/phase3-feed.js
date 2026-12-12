import { activeGoal, blendGoal, goalSchema, goalScore } from './goals.js';
import { learningPolicy } from './privacy-policy.js';
// Phase 3 Task A104 & A106: Endless "For You" Feed with cached candidate pool,
// zero repeats per session, soft English hold-back, concentric exploration rings, and A105 dislike memory.
import { Router } from 'express';
import { query } from './db.js';
import { HttpError, clamp, newId, wrap } from './util.js';
import {
  computeLanguageMultiplier,
  getOpenExplorationRings,
  getUserLanguageProfile,
  loadPhase3Weights,
} from './phase3-language.js';
import { computeSongDislikePenalty, getActiveDislikePenalties } from './phase3-dislikes.js';

const MOOD_TARGETS = {
  happy: { energy: 0.75, happiness: 0.85 },
  calm: { energy: 0.32, happiness: 0.65 },
  sad: { energy: 0.28, happiness: 0.22 },
  energetic: { energy: 0.88, happiness: 0.72 },
  stressed: { energy: 0.40, happiness: 0.50 },
};

// Lightweight in-memory catalog pool cache (60s TTL) so 50+ concurrent feed users
// do zero redundant 600-row catalog scans (keeps feed < 300ms & Neon < 100 CU-hours/mo).
let catalogCache = { expiresAt: 0, rows: [], byId: new Map() };
const sessionCache = new Map(); // sessionId -> { userId, mood, candidate_song_ids, shown_song_ids, expiresAt }

async function getCachedCatalog() {
  const now = Date.now();
  if (catalogCache.expiresAt > now && catalogCache.rows.length) {
    return catalogCache;
  }
  const rows = await query(
    `SELECT s.song_id, s.title, s.duration_sec, s.release_year, s.audio_url, s.external_id, s.source,
            s.artist_id, ar.name AS artist, al.cover_url,
            s.region, COALESCE(s.language, 'english') AS language, s.popularity,
            f.danceability, f.energy IS NULL AS missing_energy, COALESCE(f.tempo, 100) AS tempo, COALESCE(f.energy, 0.5) AS energy, COALESCE(f.happiness, 0.5) AS happiness,
            gx.genre_id, gx.genre
     FROM songs s
     JOIN artists ar ON ar.artist_id = s.artist_id
     LEFT JOIN albums al ON al.album_id = s.album_id
     LEFT JOIN song_features f ON f.song_id = s.song_id
     LEFT JOIN LATERAL (
       SELECT g.genre_id, g.name AS genre
       FROM song_genres sg JOIN genres g ON g.genre_id = sg.genre_id
       WHERE sg.song_id = s.song_id ORDER BY g.genre_id LIMIT 1
     ) gx ON true
     WHERE s.is_active = true
     ORDER BY s.popularity DESC, s.song_id
     LIMIT 1200`
  );
  const byId = new Map(rows.map((r) => [r.song_id, r]));
  catalogCache = { expiresAt: now + 60_000, rows, byId };
  return catalogCache;
}

function encodeFeedCursor(sessionId, offset) {
  return Buffer.from(JSON.stringify({ s: sessionId, o: offset }), 'utf8').toString('base64url');
}

function decodeFeedCursor(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!parsed?.s || !Number.isInteger(parsed?.o) || parsed.o < 0) return null;
    return { sessionId: String(parsed.s), offset: parsed.o };
  } catch {
    return null;
  }
}

/**
 * Build and cache a ranked candidate pool (up to 260 unique active songs) for a feed session.
 * When artistId, genreId, or era ('new' | 'old') is selected, interleaves 50% related + 50% different.
 */
async function createFeedSession(userId, moodOverride = null, filters = {}) {
  const { goal, learning } = filters;
  const { artistId = null, genreId = null, era = 'all' } = filters;
  const hasSelection = Boolean(artistId || genreId || (era && era !== 'all'));

  const [moodRows, langProfile, dislikes, weights, tasteRows, habitRows] = await Promise.all([
    query('SELECT detected_mood FROM mood_scores WHERE user_id = @u ORDER BY calculated_at DESC LIMIT 1', { u: userId }),
    getUserLanguageProfile(userId),
    getActiveDislikePenalties(userId),
    loadPhase3Weights(),
    query('SELECT genre_id, affinity_score FROM user_taste_profile WHERE user_id = @u', { u: userId }),
    // Browsing & listening habit signals (recent taps, dwells, likes, and completed plays)
    query(
      `SELECT s.artist_id,
              (SELECT sg.genre_id FROM song_genres sg WHERE sg.song_id = s.song_id ORDER BY sg.genre_id LIMIT 1) AS genre_id,
              COUNT(*)::int AS cnt
       FROM (
         SELECT song_id FROM events
         WHERE user_id = @u AND event_type IN ('tap', 'dwell', 'like', 'play_end')
           AND song_id IS NOT NULL AND created_at >= now() - interval '30 days'
         UNION ALL
         SELECT song_id FROM listening_history
         WHERE user_id = @u AND (completed = true OR listened_sec >= 30)
           AND played_at >= now() - interval '30 days'
       ) sig
       JOIN songs s ON s.song_id = sig.song_id
       GROUP BY s.artist_id, genre_id
       ORDER BY cnt DESC
       LIMIT 60`,
      { u: userId }
    ).catch(() => []),
  ]);

  const mood = moodOverride || moodRows[0]?.detected_mood || 'calm';
  const target = MOOD_TARGETS[mood] || MOOD_TARGETS.calm;
  const genreAff = new Map(tasteRows.map((t) => [t.genre_id, Number(t.affinity_score || 2.5) / 5]));
  const habitArtistBoost = new Map();
  const habitGenreBoost = new Map();
  for (const h of habitRows) {
    const w = Math.min(0.25, Number(h.cnt || 1) * 0.04);
    if (h.artist_id) habitArtistBoost.set(h.artist_id, Math.max(habitArtistBoost.get(h.artist_id) || 0, w));
    if (h.genre_id) habitGenreBoost.set(h.genre_id, Math.max(habitGenreBoost.get(h.genre_id) || 0, w * 0.7));
  }
  const openRings = new Set(getOpenExplorationRings(langProfile));

  // Fetch cached active catalog pool (60s TTL -> 0 DB scan on concurrent users)
  const { rows: candidates } = await getCachedCatalog();

  const cap = weights.dislike_penalty_cap ?? 0.6;
  const scored = [];
  const explorePool = [];

  for (const c of candidates) {
    const moodDist = Math.hypot(Number(c.energy) - target.energy, Number(c.happiness) - target.happiness) / Math.SQRT2;
    const moodMatch = Math.max(0, 1 - moodDist);
    const taste = genreAff.get(c.genre_id) ?? 0.45;
    const pop = Math.min(1, Number(c.popularity || 50) / 100);
    const habitBoost = (habitArtistBoost.get(c.artist_id) || 0) + (habitGenreBoost.get(c.genre_id) || 0);
    const dislikePen = computeSongDislikePenalty(dislikes, {
      artistId: c.artist_id,
      genreId: c.genre_id,
      songId: c.song_id,
    }, cap);

    const langMult = computeLanguageMultiplier({
      songLanguage: c.language,
      songRegion: c.region,
      localShare: langProfile.local_share,
      showEverything: langProfile.show_everything,
      weights,
    });

    const baseScore = Math.max(0.01, (0.42 * moodMatch + 0.30 * taste + 0.13 * pop + 0.15 * Math.min(1, habitBoost * 2.5)) * (1 - dislikePen));
    const { fit } = goalScore(goal, c.missing_energy ? {} : c, target.energy, moodMatch);
    const finalScore = Number((blendGoal(baseScore, goal, fit * (1 - dislikePen)) * langMult).toFixed(5));
    const year = Number(c.release_year) || 0;
    const item = {
      song_id: c.song_id,
      artist_id: c.artist_id,
      genre_id: c.genre_id,
      release_year: year,
      energy: Number(c.energy ?? 0.5),
      happiness: Number(c.happiness ?? 0.5),
      tempo: Number(c.tempo ?? 100),
      language: c.language,
      score: finalScore,
    };
    scored.push(item);

    if (openRings.has(String(c.language).toLowerCase()) && dislikePen < 0.25) {
      explorePool.push(item);
    }
  }

  const seen = new Set();
  const orderedIds = [];
  const bucketById = new Map();
  const maxPool = Math.min(260, scored.length);

  if (hasSelection) {
    // 50% Related to user's Singer / Category / Release-Date selection (ranked by browsing + listening habits)
    // 50% Different singers/categories that STILL share a similar musical vibe (energy, happiness, tempo, language)!
    const matchesSelection = (it) => {
      if (artistId && it.artist_id !== artistId) return false;
      if (genreId && it.genre_id !== genreId) return false;
      if (era === 'new' && it.release_year < 2020) return false;
      if (era === 'old' && (it.release_year === 0 || it.release_year > 2018)) return false;
      return true;
    };

    const related = scored.filter(matchesSelection);
    const different = scored.filter((it) => !matchesSelection(it));

    // Compute the selection's average vibe centroid so the 50% Different tracks still feel similar!
    const vibeAnchor = related.length
      ? {
          energy: related.reduce((a, x) => a + x.energy, 0) / related.length,
          happiness: related.reduce((a, x) => a + x.happiness, 0) / related.length,
          tempo: related.reduce((a, x) => a + x.tempo, 0) / related.length,
          langs: new Set(related.slice(0, 20).map((x) => String(x.language || '').toLowerCase())),
        }
      : { energy: target.energy, happiness: target.happiness, tempo: 100, langs: new Set() };

    if (era === 'new') {
      related.sort((a, b) => (b.release_year - a.release_year) || (b.score - a.score));
    } else if (era === 'old') {
      related.sort((a, b) => ((a.release_year || 9999) - (b.release_year || 9999)) || (b.score - a.score));
    } else {
      related.sort((a, b) => b.score - a.score);
    }

    // Score "different" tracks by vibe similarity to the selection + user's listening & browsing habits
    different.sort((a, b) => {
      const simScore = (x) => {
        const dE = Math.abs(x.energy - vibeAnchor.energy);
        const dH = Math.abs(x.happiness - vibeAnchor.happiness);
        const dT = Math.min(1, Math.abs(x.tempo - vibeAnchor.tempo) / 80);
        const vibeSim = Math.max(0, 1 - (0.45 * dE + 0.4 * dH + 0.15 * dT));
        const sameLangBonus = vibeAnchor.langs.has(String(x.language || '').toLowerCase()) ? 0.12 : 0;
        return 0.55 * vibeSim + 0.45 * x.score + sameLangBonus;
      };
      return simScore(b) - simScore(a);
    });

    let rIdx = 0;
    let dIdx = 0;
    while (orderedIds.length < maxPool && (rIdx < related.length || dIdx < different.length)) {
      const wantRelated = orderedIds.length % 2 === 0;
      if (wantRelated && rIdx < related.length) {
        const cand = related[rIdx++];
        if (!seen.has(cand.song_id)) {
          seen.add(cand.song_id);
          orderedIds.push(cand.song_id);
          bucketById.set(cand.song_id, 'related');
          continue;
        }
      }
      if (!wantRelated && dIdx < different.length) {
        const cand = different[dIdx++];
        if (!seen.has(cand.song_id)) {
          seen.add(cand.song_id);
          orderedIds.push(cand.song_id);
          bucketById.set(cand.song_id, 'different');
          continue;
        }
      }
      // Fallback if one pool ran out
      if (rIdx < related.length) {
        const cand = related[rIdx++];
        if (!seen.has(cand.song_id)) {
          seen.add(cand.song_id);
          orderedIds.push(cand.song_id);
          bucketById.set(cand.song_id, 'related');
        }
      } else if (dIdx < different.length) {
        const cand = different[dIdx++];
        if (!seen.has(cand.song_id)) {
          seen.add(cand.song_id);
          orderedIds.push(cand.song_id);
          bucketById.set(cand.song_id, 'different');
        }
      }
    }
  } else {
    scored.sort((a, b) => b.score - a.score);
    let mainIdx = 0;
    let expIdx = 0;
    const ringOrder = getOpenExplorationRings(langProfile);
    const ringRank = new Map(ringOrder.map((l, i) => [l, i]));
    explorePool.sort((a, b) => {
      const ra = ringRank.get(String(a.language).toLowerCase()) ?? 99;
      const rb = ringRank.get(String(b.language).toLowerCase()) ?? 99;
      return ra !== rb ? ra - rb : b.score - a.score;
    });

    while (orderedIds.length < maxPool && (mainIdx < scored.length || expIdx < explorePool.length)) {
      const isExploreSlot = orderedIds.length % 5 === 4;
      if (isExploreSlot && expIdx < explorePool.length) {
        const cand = explorePool[expIdx++];
        if (!seen.has(cand.song_id)) {
          seen.add(cand.song_id);
          orderedIds.push(cand.song_id);
          continue;
        }
      }
      if (mainIdx < scored.length) {
        const cand = scored[mainIdx++];
        if (!seen.has(cand.song_id)) {
          seen.add(cand.song_id);
          orderedIds.push(cand.song_id);
        }
      } else if (expIdx < explorePool.length) {
        const cand = explorePool[expIdx++];
        if (!seen.has(cand.song_id)) {
          seen.add(cand.song_id);
          orderedIds.push(cand.song_id);
        }
      }
    }
  }

  const sessionId = newId('fds');
  // Goal queues and private sessions live only in the short-lived cursor cache.
  if (learning && !goal) await query(
    `INSERT INTO feed_sessions (session_id, user_id, mood, candidate_song_ids, shown_song_ids, created_at, updated_at)
     SELECT @sid, @u, @mood, @cands, '{}', now(), now() FROM user_profile
     WHERE user_id=@u AND habit_learning_enabled AND NOT history_paused`,
    { sid: sessionId, u: userId, mood, cands: orderedIds }
  );

  const sessObj = {
    session_id: sessionId,
    goal, learning,
    user_id: userId,
    mood,
    candidate_song_ids: orderedIds,
    shown_song_ids: [],
    bucketById,
    hasSelection,
    expiresAt: Date.now() + 10 * 60_000,
  };
  if (sessionCache.size > 500) sessionCache.clear();
  sessionCache.set(sessionId, sessObj);

  return {
    ...sessObj,
    langProfile,
  };
}

export const feedRouter = Router();

feedRouter.get('/', wrap(async (req, res) => {
  const userId = req.user.id;
  const pageSize = clamp(Number.parseInt(String(req.query.limit || '20'), 10) || 20, 1, 50);
  const refresh = req.query.refresh === 'true' || req.query.refresh === '1';
  const moodOverride = req.query.mood ? String(req.query.mood).trim().toLowerCase() : null;
  const artistId = req.query.artistId ? String(req.query.artistId).trim() : null;
  const genreId = req.query.genreId ? String(req.query.genreId).trim() : null;
  const rawEra = req.query.era ? String(req.query.era).trim().toLowerCase() : 'all';
  const era = rawEra === 'new' || rawEra === 'newest' ? 'new' : rawEra === 'old' || rawEra === 'oldest' ? 'old' : 'all';
  const parsedGoal = goalSchema.safeParse(req.query.goal);
  if (!parsedGoal.success) throw new HttpError(400, 'Invalid goal');
  const goal = activeGoal(parsedGoal.data);
  const { learning } = await learningPolicy(userId);
  const rawCursor = req.query.cursor ? String(req.query.cursor) : null;

  let session = null;
  let offset = 0;

  if (rawCursor && !refresh) {
    const decoded = decodeFeedCursor(rawCursor);
    if (!decoded) throw new HttpError(400, 'Invalid feed cursor');
    const cachedSess = sessionCache.get(decoded.sessionId);
    if (cachedSess && cachedSess.user_id === userId && cachedSess.expiresAt > Date.now() && cachedSess.goal === goal && cachedSess.learning === learning) {
      session = cachedSess;
      offset = decoded.offset;
    } else if (learning && !goal) {
      const rows = await query(
        `SELECT session_id, user_id, mood, candidate_song_ids, shown_song_ids
         FROM feed_sessions
         WHERE session_id = @sid AND user_id = @u AND created_at > now() - interval '10 minutes'`,
        { sid: decoded.sessionId, u: userId }
      );
      if (rows.length) {
        session = { ...rows[0], goal, learning, expiresAt: Date.now() + 10 * 60_000 };
        sessionCache.set(decoded.sessionId, session);
        offset = decoded.offset;
      }
    }
  }

  let langProfile = null;
  if (!session) {
    const created = await createFeedSession(userId, moodOverride, { artistId, genreId, era, goal, learning });
    session = created;
    langProfile = created.langProfile;
    offset = 0;
  }

  const shownSet = new Set(session.shown_song_ids || []);
  const allCandidates = session.candidate_song_ids || [];

  // Pick next pageSize songs never shown in this session
  const pageIds = [];
  let scanIdx = offset;
  while (scanIdx < allCandidates.length && pageIds.length < pageSize) {
    const id = allCandidates[scanIdx++];
    if (!shownSet.has(id)) {
      shownSet.add(id);
      pageIds.push(id);
    }
  }

  // Update shown_song_ids in cache & DB
  if (pageIds.length) {
    session.shown_song_ids = [...shownSet];
    if (learning && !goal) await query(
      `UPDATE feed_sessions
       SET shown_song_ids = array_cat(shown_song_ids, @added::text[]), updated_at = now()
       WHERE session_id = @sid AND user_id=@u AND EXISTS (SELECT 1 FROM user_profile WHERE user_id=@u AND habit_learning_enabled AND NOT history_paused)`,
      { sid: session.session_id, added: pageIds, u:userId }
    );
  }

  // Hydrate the 20 songs from cached catalog map (zero extra JOIN query on scroll!)
  let items = [];
  if (pageIds.length) {
    const { byId } = await getCachedCatalog();
    items = pageIds
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((r) => {
        const bucket = session.bucketById?.get(r.song_id) || null;
        const reason = bucket === 'related'
          ? 'Matches your selection & habits (50%)'
          : bucket === 'different'
            ? 'Similar vibe · Different pick (50%)'
            : `For your ${session.mood || 'calm'} vibe`;
        return {
          ...r,
          mix_bucket: bucket,
          reason,
        };
      });
  }

  const hasMore = scanIdx < allCandidates.length;
  const nextCursor = hasMore ? encodeFeedCursor(session.session_id, scanIdx) : null;

  res.json({
    session_id: session.session_id,
    goal,
    mood: session.mood,
    items,
    next_cursor: nextCursor,
    has_more: hasMore,
    page_size: pageSize,
    shown_count: shownSet.size,
    ...(langProfile ? { show_everything: langProfile.show_everything, local_share: langProfile.local_share } : {}),
  });
}));
