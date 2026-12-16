import { activeGoal } from './goals.js';
import { learningPolicy } from './privacy-policy.js';
import { autoImportFromAudius, autoImportFromYouTube } from './auto-import.js';
import { updateUserTasteVector } from './central-ai.js';
import { fuzzySongScore, normalizePhonetic } from './fuzzy-search.js';
import { identifySongFromLyric, checkAndConsumeSearchAiQuota } from './ai-provider.js';
import { Router } from 'express';
import { query, withTx } from './db.js';
import { createSignedRead, SIGNED_READ_TTL_SEC } from './storage.js';
import { requireAuth, requireAdmin, optionalAuth } from './auth.js';
import { isFeatureEnabled } from './config.js';
import { searchLimiter, checkinLimiter } from './ratelimit.js';
import { HttpError, audit, clamp, newId, wrap } from './util.js';
import * as engine from './engine.js';
import { parseEvents, insertEvents } from './events.js';
import { invalidateShelfCache } from './shelves.js';
import { rebuildUserLanguageProfile } from './phase3-language.js';
import { recordStrongSkipDislike, evaluateScrollPastDislikes } from './phase3-dislikes.js';
export const api = Router();
import { normalizeTimeZone, DEFAULT_TZ } from './tz.js';
import { checkAndCount } from './plans.js';
import { billing, getMyPlan } from './billing.js';
import { adminSaas } from './admin-saas.js';
import { getClipFeed } from './feed.js';
import { moderation } from './moderation.js';
import { betaAdmin } from './beta.js';
import { generateNext, DEFAULT_PICKS, MAX_PICKS, NEXT_PREFIX } from './next.js';
import {
  validateBody,
  preferencesSchema,
  checkinSchema,
  moodCorrectSchema,
  playSchema,
  ratingSchema,
  playlistCreateSchema,
  playlistAddSongSchema,
  reportSchema,
  feedbackSchema,
} from './schemas.js';
const GENRE_APPLY = `LEFT JOIN LATERAL (SELECT g.genre_id, g.name AS genre
  FROM song_genres sg JOIN genres g ON g.genre_id = sg.genre_id WHERE sg.song_id = s.song_id ORDER BY g.genre_id LIMIT 1) gx ON true`;
const SONG_COLS = `s.song_id, s.region, s.language, s.content_type, s.title, s.duration_sec, s.release_year, s.audio_url, s.popularity,
  s.external_id, s.external_url, s.source, s.license, s.attribution_text, s.source_url, s.length_class,
  ar.artist_id, ar.name AS artist, al.title AS album, al.cover_url, gx.genre_id, gx.genre,
  f.energy, f.happiness, f.tempo, f.danceability, f.acousticness`;

// U12: Map mood search terms (English & common synonyms) to audio feature predicates
const MOOD_QUERY_MAP = [
  { key: 'happy',     re: /\b(happy|joy|joyful|upbeat|cheerful|bright|feel[\s-]?good|khush)\b/i, sql: '(f.happiness >= 0.60 AND f.energy >= 0.45)' },
  { key: 'calm',      re: /\b(calm|chill|relax|relaxing|peaceful|soft|gentle|focus|study|sleep|quiet|sukoon)\b/i, sql: '(f.energy <= 0.55 AND f.happiness >= 0.35)' },
  { key: 'sad',       re: /\b(sad|heartbreak|melancholy|lonely|blue|cry|crying|udaas|gham)\b/i, sql: '(f.happiness <= 0.45 AND f.energy <= 0.58)' },
  { key: 'energetic', re: /\b(energetic|energy|workout|gym|hype|party|pump|fast|dance)\b/i, sql: '(f.energy >= 0.65)' },
  { key: 'stressed',  re: /\b(stressed|stress|anxious|anxiety|overwhelmed|unwind|breathe|soothe)\b/i, sql: '(f.energy <= 0.48 AND f.tempo <= 110)' },
];

export function matchMoodQuery(q) {
  const clean = String(q || '').trim();
  if (!clean) return null;
  for (const m of MOOD_QUERY_MAP) {
    if (m.re.test(clean)) return m;
  }
  return null;
}
const SONG_FROM = `FROM Songs s JOIN Artists ar ON ar.artist_id = s.artist_id
  LEFT JOIN Albums al ON al.album_id = s.album_id LEFT JOIN Song_Features f ON f.song_id = s.song_id ${GENRE_APPLY}`;

// region values a user can choose ('asian' is a group: indian + korean + japanese)
const REGIONS = ['all', 'pakistani', 'punjabi', 'asian', 'indian', 'korean', 'japanese', 'international'];

/* ---------- catalog (public) ---------- */
// ?type=islamic returns the Islamic categories (Naat, Hamd, ...). Without it, the music genres.
api.get('/genres', wrap(async (req, res) => {
  const islamic = req.query.type === 'islamic';
  res.json(await query(
    `SELECT genre_id, name FROM Genres WHERE ${islamic ? '' : 'NOT'} (LEFT(genre_id, 8) = 'gen_isl_') ORDER BY name`));
}));

api.get('/songs', optionalAuth, searchLimiter, wrap(async (req, res) => {
  const { q = '', genre = null, region = null, artist = null, year = null, type = 'music',
    sort = 'popular', limit = 50, offset = 0 } = req.query;
  const ORDER = {
    popular: 's.popularity DESC, s.title',
    newest:  'CASE WHEN s.release_year IS NULL THEN 1 ELSE 0 END, s.release_year DESC, s.popularity DESC',
    oldest:  'CASE WHEN s.release_year IS NULL THEN 1 ELSE 0 END, s.release_year ASC, s.popularity DESC',
    title:   's.title ASC',
    artist:  'ar.name ASC, s.title ASC',
  }[sort] ?? 's.popularity DESC, s.title';
  const params = {
    q: String(q), g: genre, a: artist, y: year ? +year : null,
    t: type === 'islamic' ? 'islamic' : 'music',
    r: region && region !== 'all' ? String(region) : null,
    off: Math.max(0, +offset || 0),
    lim: Math.min(200, Math.max(1, +limit || 50)),
  };
  const moodMatch = matchMoodQuery(params.q);
  const moodClause = moodMatch ? `OR ${moodMatch.sql}` : '';
  const sql = `SELECT ${SONG_COLS} ${SONG_FROM}
     WHERE s.is_active = true
       AND s.content_type = @t
       AND (@q::text = '' OR s.title ILIKE '%' || @q || '%' OR ar.name ILIKE '%' || @q || '%'
            OR al.title ILIKE '%' || @q || '%' OR gx.genre ILIKE '%' || @q || '%' ${moodClause})
       AND (@g::text IS NULL OR gx.genre_id = @g)
       AND (@a::text IS NULL OR ar.artist_id = @a)
       AND (@y::int IS NULL OR s.release_year = @y)
       AND (@r::text IS NULL OR s.region = @r OR (@r = 'asian' AND s.region IN ('indian', 'korean', 'japanese')))
     ORDER BY ${ORDER}
     LIMIT @lim OFFSET @off`;
  let rows = await query(sql, params);

  // N01: On-demand Audius auto-import requires sign-in, obeys per-user/IP daily caps,
  // and holds non-admin imports for admin review (is_active = false).
  if (
    req.user &&
    process.env.NODE_ENV !== 'test' &&
    params.t === 'music' &&
    params.off === 0 &&
    !params.g &&
    !params.a &&
    !params.y &&
    params.q.trim().length >= 3 &&
    rows.length < 3
  ) {
    const imported = await autoImportFromAudius(params.q.trim(), {
      maxInsert: 5,
      userId: req.user.id,
      ip: req.ip,
      holdForReview: req.user.role !== 'admin',
    });
    if (imported.imported > 0) {
      rows = await query(sql, params);
    }
  }
  res.json(rows);
}));

/** Explicit on-demand discovery from Audius (free, keyless) for a search query (N01: auth + daily cap + review hold) */
api.post('/songs/auto-import', requireAuth, searchLimiter, wrap(async (req, res) => {
  const q = String(req.body?.query || '').trim();
  if (q.length < 3 || q.length > 100) {
    throw new HttpError(400, 'query must be between 3 and 100 characters');
  }
  const maxInsert = Math.min(10, Math.max(1, Number(req.body?.limit) || 5));
  const result = await autoImportFromAudius(q, {
    maxInsert,
    force: true,
    userId: req.user.id,
    ip: req.ip,
    holdForReview: req.user.role !== 'admin',
  });
  if (result.skipped === 'daily_quota_exceeded') {
    throw new HttpError(429, result.message || 'Daily song import limit reached.');
  }
  res.json({ ok: true, query: q, ...result });
}));

/**
 * YouTube-style smart search: matches title, artist, album, genre, multi-word tokens,
 * and (for signed-in users within daily AI/import caps) recognizes a song from a lyric line
 * via AI + queues missing tracks for review.
 */
api.get('/songs/smart-search', optionalAuth, searchLimiter, wrap(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 30));
  if (!q) {
    return res.json({ query: '', recognized: null, auto_imported: 0, songs: [] });
  }

  const searchLocal = async (term, max = limit) => {
    const cleanTerm = String(term || '').trim();
    if (!cleanTerm) return [];
    const tokens = cleanTerm.split(/\s+/).filter((t) => t.length >= 2).slice(0, 5);
    const moodMatch = matchMoodQuery(cleanTerm);
    const moodClause = moodMatch ? `OR ${moodMatch.sql}` : '';
    const baseSql = `SELECT ${SONG_COLS} ${SONG_FROM}
       WHERE s.is_active = true AND s.content_type = 'music'
         AND (
           s.title ILIKE '%' || @q || '%'
           OR ar.name ILIKE '%' || @q || '%'
           OR al.title ILIKE '%' || @q || '%'
           OR gx.genre ILIKE '%' || @q || '%'
           OR (s.title || ' ' || ar.name) ILIKE '%' || @q || '%'
           ${moodClause}
         )
       ORDER BY
         CASE WHEN lower(s.title) = lower(@q) THEN 0
              WHEN s.title ILIKE @q || '%' THEN 1
              WHEN ar.name ILIKE @q || '%' THEN 2
              ELSE 3 END,
         s.popularity DESC, s.title
       LIMIT @lim`;
    let found = await query(baseSql, { q: cleanTerm, lim: max });
    if (found.length < 3 && tokens.length >= 2) {
      // Token-based match (e.g. "excuses ap dhillon" or partial phrase)
      const clauses = tokens.map((_, i) => `(s.title || ' ' || ar.name || ' ' || COALESCE(al.title,'')) ILIKE '%' || @t${i} || '%'`);
      const tParams = { lim: max };
      tokens.forEach((tok, i) => { tParams[`t${i}`] = tok; });
      const tokRows = await query(
        `SELECT ${SONG_COLS} ${SONG_FROM}
         WHERE s.is_active = true AND s.content_type = 'music' AND ${clauses.join(' AND ')}
         ORDER BY s.popularity DESC, s.title LIMIT @lim`,
        tParams
      );
      const seen = new Set(found.map((r) => r.song_id));
      for (const r of tokRows) {
        if (!seen.has(r.song_id)) { found.push(r); seen.add(r.song_id); }
      }
    }
    // Typo-tolerant fuzzy & phonetic fallback across active music catalog
    if (found.length < 5 && cleanTerm.length >= 3) {
      const catalog = await query(
        `SELECT s.song_id, s.title, ar.name AS artist, s.popularity
         FROM Songs s JOIN Artists ar ON ar.artist_id = s.artist_id
         WHERE s.is_active = true AND s.content_type = 'music'
         ORDER BY s.popularity DESC LIMIT 4000`
      );
      const seen = new Set(found.map((r) => r.song_id));
      const scored = [];
      for (const row of catalog) {
        if (seen.has(row.song_id)) continue;
        const score = fuzzySongScore(cleanTerm, row.title, row.artist);
        if (score > 0) scored.push({ song_id: row.song_id, score, popularity: row.popularity || 0 });
      }
      scored.sort((a, b) => b.score - a.score || b.popularity - a.popularity);
      const topIds = scored.slice(0, Math.max(0, max - found.length)).map((x) => x.song_id);
      if (topIds.length > 0) {
        const fuzzyRows = await query(
          `SELECT ${SONG_COLS} ${SONG_FROM} WHERE s.song_id = ANY(@ids)`,
          { ids: topIds }
        );
        const byId = new Map(fuzzyRows.map((r) => [r.song_id, r]));
        for (const id of topIds) {
          const r = byId.get(id);
          if (r) found.push(r);
        }
      }
    }
    return found.slice(0, max);
  };

  let songs = await searchLocal(q);
  let recognized = null;
  let autoImported = 0;
  let pendingReview = 0;
  let aiLimitReached = false;
  let aiLimitMessage = null;

  // N01/N02: Only signed-in users may trigger AI lyric recognition or external catalog import.
  // Anonymous searches remain fast, private, and strictly local-catalog only.
  if (req.user && process.env.NODE_ENV !== 'test' && songs.length < 3 && q.length >= 4) {
    // N02: Enforce daily per-user and per-IP AI lyric search cap
    const aiQuota = checkAndConsumeSearchAiQuota({ userId: req.user.id, ip: req.ip });
    if (!aiQuota.allowed) {
      aiLimitReached = true;
      aiLimitMessage = aiQuota.message;
    } else {
      // Recognize song title + artist (and alternate candidates) from a lyric line or misspelled phrase
      const match = await identifySongFromLyric(q);
      if (match?.title) {
        recognized = { title: match.title, artist: match.artist || '' };
        const allCandidates = [
          { title: match.title, artist: match.artist || '' },
          ...(match.candidates || []).filter((c) => c.title.toLowerCase() !== match.title.toLowerCase()),
        ].slice(0, 3);
        const merged = [];
        const seen = new Set();
        for (const cand of allCandidates) {
          const byCombo = cand.artist ? await searchLocal(`${cand.title} ${cand.artist}`, 8) : [];
          const byTitle = await searchLocal(cand.title, 8);
          for (const list of [byCombo, byTitle]) {
            for (const r of list) {
              if (!seen.has(r.song_id)) { merged.push(r); seen.add(r.song_id); }
            }
          }
        }
        for (const r of songs) {
          if (!seen.has(r.song_id)) { merged.push(r); seen.add(r.song_id); }
        }
        if (merged.length < 5 && match.artist) {
          for (const r of await searchLocal(match.artist, 8)) {
            if (!seen.has(r.song_id)) { merged.push(r); seen.add(r.song_id); }
          }
        }
        songs = merged.slice(0, limit);
      }
    }

    // Check whether the exact recognized song is actually in our results (not just a loose fuzzy match)
    const hasExactRecognized = recognized
      ? songs.some((s) => {
          const t = normalizePhonetic(s.title);
          const target = normalizePhonetic(recognized.title);
          return t === target || (target.length >= 4 && t.includes(target));
        })
      : false;

    // N01: If the recognized song is missing from local DB (or < 2 matches overall), import via YouTube/Audius
    // subject to per-user/IP daily quota, holding non-admin imports for review (is_active = false).
    if ((recognized && !hasExactRecognized) || songs.length < 2) {
      const importQuery = recognized ? `${recognized.title} ${recognized.artist}`.trim() : q;
      const holdForReview = req.user.role !== 'admin';
      const ytImp = await autoImportFromYouTube(importQuery, {
        titleHint: recognized?.title || '',
        artistHint: recognized?.artist || '',
        maxInsert: 3,
        userId: req.user.id,
        ip: req.ip,
        holdForReview,
      });
      autoImported += ytImp.imported || 0;
      pendingReview += ytImp.pending_review || 0;

      if (autoImported === 0 && pendingReview === 0 && ytImp.skipped !== 'daily_quota_exceeded') {
        const audImp = await autoImportFromAudius(importQuery, {
          maxInsert: 5,
          userId: req.user.id,
          ip: req.ip,
          holdForReview,
        });
        autoImported += audImp.imported || 0;
        pendingReview += audImp.pending_review || 0;
      }

      if (autoImported > 0) {
        const refreshed = await searchLocal(recognized ? recognized.title : q);
        const seen = new Set();
        const combined = [];
        for (const list of [refreshed, songs]) {
          for (const r of list) {
            if (!seen.has(r.song_id)) { combined.push(r); seen.add(r.song_id); }
          }
        }
        songs = combined.slice(0, limit);
      }
    }
  }

  res.json({
    query: q,
    recognized,
    auto_imported: autoImported,
    pending_review: pendingReview,
    ai_limit_reached: aiLimitReached,
    ...(aiLimitMessage ? { ai_limit_message: aiLimitMessage } : {}),
    songs,
  });
}));

/** A14: "Trending on Last.fm in Pakistan" (filled by scripts/enrich-lastfm.mjs). See docs/charts-api.md. */
api.get('/charts/pakistan', wrap(async (req, res) => {
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
  const rows = await query(
    `SELECT c.position, c.title, c.artist, c.lastfm_url, s.song_id, c.fetched_at
     FROM chart_tracks c LEFT JOIN songs s ON s.song_id = c.song_id AND s.is_active
     WHERE c.country = 'Pakistan' ORDER BY c.position LIMIT @lim`, { lim: limit });
  res.json({
    country: 'Pakistan', source: 'Last.fm', fetched_at: rows[0]?.fetched_at ?? null,
    tracks: rows.map(({ fetched_at, ...track }) => track),
  });
}));

/** Singers list for the "Browse by singer" view (music only) */
api.get('/artists', wrap(async (_req, res) => res.json(await query(
  `SELECT ar.artist_id, ar.name, COUNT(*) AS song_count, MIN(al.cover_url) AS cover_url
   FROM Artists ar
   JOIN Songs s ON s.artist_id = ar.artist_id AND s.is_active = true AND s.content_type = 'music'
   LEFT JOIN Albums al ON al.album_id = s.album_id
   GROUP BY ar.artist_id, ar.name
   ORDER BY COUNT(*) DESC, ar.name`))));

api.get('/songs/:id', wrap(async (req, res) => {
  const [song] = await query(`SELECT ${SONG_COLS} ${SONG_FROM} WHERE s.song_id = @id`, { id: req.params.id });
  if (!song) throw new HttpError(404, 'Song not found');
  res.json(song);
}));

/** Serve a playable stream URL: signed read URL for approved creator tracks, fresh stream for Audius, direct audio_url otherwise. */
api.get('/songs/:id/stream', wrap(async (req, res) => {
  const [song] = await query(
    `SELECT s.song_id, s.source, s.external_id, s.audio_url, s.is_active
     FROM songs s WHERE s.song_id = @id`, { id: req.params.id });
  if (!song || !song.is_active || !song.audio_url) throw new HttpError(404, 'Stream not found');

  if (song.source === 'creator') {
    const [approved] = await query(
      `SELECT 1 FROM uploads WHERE file_key = @k AND status = 'approved' LIMIT 1`,
      { k: song.audio_url });
    if (!approved) throw new HttpError(404, 'Stream not found');
    const streamUrl = await createSignedRead(song.audio_url, SIGNED_READ_TTL_SEC);
    if (!streamUrl) throw new HttpError(503, 'Object storage is not configured');
    return res.json({ stream_url: streamUrl, expires_in: SIGNED_READ_TTL_SEC });
  }

  if (song.source === 'audius' && song.external_id) {
    try {
      const apiBase = (process.env.AUDIUS_API_BASE || 'https://api.audius.co/v1').replace(/\/+$/, '');
      const headers = { Accept: 'application/json' };
      if (process.env.AUDIUS_API_KEY) headers['x-api-key'] = process.env.AUDIUS_API_KEY.trim();
      const r = await fetch(`${apiBase}/tracks/${encodeURIComponent(song.external_id)}/stream?no_redirect=true`, {
        headers, signal: AbortSignal.timeout(5000),
      });
      if (r.ok) {
        const json = await r.json().catch(() => null);
        if (typeof json?.data === 'string' && json.data.startsWith('http')) {
          return res.json({ stream_url: json.data, expires_in: null });
        }
      }
    } catch { /* fall back to stored audio_url */ }
  }

  return res.json({ stream_url: song.audio_url, expires_in: null });
}));

/* ---------- similar songs (A23) ---------- */
// A37: when song_embeddings exists (db/init/15_embeddings.sql, needs pgvector) the list is a nearest-neighbour
// search by cosine distance. Otherwise, or with SIMILAR_ENGINE=sql, the A23 ranking below is used:
// Ranking = audio distance + shared tags + shared genre.
//   distance  : straight-line distance in (energy, happiness, tempo), each scaled to 0..1, averaged. 0 = identical.
//               Tempo is scaled by 180 because song_features allows 40 to 220 BPM.
//   tag match : weighted overlap of the two songs' tags (shared weight / total weight of both), 0 to 1.
//   genre     : 1 if they share at least one genre.
const SIMILAR_WEIGHTS = { features: 0.6, tags: 0.25, genre: 0.15 };
const TEMPO_SPAN = 180;

const EMBEDDING_CANDIDATES = 40; // HNSW returns at most hnsw.ef_search (default 40) rows

/** True when this song can be searched by its embedding. */
async function hasEmbedding(songId) {
  if (process.env.SIMILAR_ENGINE === 'sql') return false;
  const [t] = await query("SELECT to_regclass('public.song_embeddings') IS NOT NULL AS ok");
  if (!t.ok) return false;
  return (await query('SELECT 1 FROM song_embeddings WHERE song_id = @id', { id: songId })).length > 0;
}

/** Nearest neighbours of the seed in its own section. Same response fields as the SQL ranking. */
function similarByEmbedding(songId, contentType, limit) {
  // written into the query (not a parameter) so the planner can use that section's partial index
  const section = contentType === 'islamic' ? 'islamic' : 'music';
  return query(
    `WITH near AS MATERIALIZED (
       SELECT e.song_id, e.embedding <=> (SELECT embedding FROM song_embeddings WHERE song_id = @id) AS dist
       FROM song_embeddings e JOIN Songs c ON c.song_id = e.song_id AND c.is_active
       WHERE e.content_type = '${section}' AND e.song_id <> @id
       ORDER BY e.embedding <=> (SELECT embedding FROM song_embeddings WHERE song_id = @id)
       LIMIT ${EMBEDDING_CANDIDATES})
     SELECT ${SONG_COLS},
            ROUND(GREATEST(0, 1 - n.dist)::numeric, 4) AS similarity, ROUND(n.dist::numeric, 4) AS distance,
            ARRAY(SELECT a.tag FROM song_tags a JOIN song_tags b ON b.tag = a.tag AND b.song_id = s.song_id AND b.weight > 0
                  WHERE a.song_id = @id AND a.weight > 0 ORDER BY LEAST(a.weight, b.weight) DESC, a.tag LIMIT 5) AS shared_tags,
            EXISTS (SELECT 1 FROM song_genres g1 JOIN song_genres g2 ON g2.genre_id = g1.genre_id
                    WHERE g1.song_id = s.song_id AND g2.song_id = @id) AS same_genre
     ${SONG_FROM} JOIN near n ON n.song_id = s.song_id
     ORDER BY n.dist, same_genre DESC, s.popularity DESC, s.song_id
     LIMIT @lim`,
    { id: songId, lim: limit });
}

/** Songs like this one, best first. Public, like the rest of the catalog. ?limit=1..20 (default 10). */
api.get('/songs/:id/similar', wrap(async (req, res) => {
  const limit = clamp(parseInt(req.query.limit, 10) || 10, 1, 20);
  const [seed] = await query('SELECT is_active, content_type FROM Songs WHERE song_id = @id', { id: req.params.id });
  if (!seed || !seed.is_active) throw new HttpError(404, 'Song not found');
  if (await hasEmbedding(req.params.id)) {
    res.set('X-Similar-Engine', 'pgvector');
    return res.json(await similarByEmbedding(req.params.id, seed.content_type, limit));
  }
  res.set('X-Similar-Engine', 'sql');
  res.json(await query(
    `WITH seed AS (
       SELECT s.song_id, s.content_type, f.energy::float8 AS energy, f.happiness::float8 AS happiness, f.tempo
       FROM Songs s JOIN Song_Features f ON f.song_id = s.song_id WHERE s.song_id = @id),
     seed_tags AS (SELECT tag, weight FROM song_tags WHERE song_id = @id AND weight > 0),
     seed_total AS (SELECT COALESCE(SUM(weight), 0)::float8 AS w FROM seed_tags)
     SELECT ${SONG_COLS},
            ROUND(sc.similarity::numeric, 4) AS similarity, ROUND(d.distance::numeric, 4) AS distance,
            (t.shared_tags)[1:5] AS shared_tags, x.same_genre
     ${SONG_FROM}
     CROSS JOIN seed sd CROSS JOIN seed_total st
     LEFT JOIN LATERAL (SELECT sqrt((power(f.energy::float8 - sd.energy, 2) + power(f.happiness::float8 - sd.happiness, 2)
                                     + power((f.tempo - sd.tempo)::float8 / ${TEMPO_SPAN}, 2)) / 3) AS distance) d ON true
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(LEAST(a.weight, b.weight)), 0)::float8 AS shared_w,
              COALESCE(array_agg(a.tag ORDER BY LEAST(a.weight, b.weight) DESC, a.tag), ARRAY[]::text[]) AS shared_tags,
              (SELECT COALESCE(SUM(weight), 0)::float8 FROM song_tags WHERE song_id = s.song_id AND weight > 0) AS own_w
       FROM seed_tags a JOIN song_tags b ON b.song_id = s.song_id AND b.tag = a.tag AND b.weight > 0) t ON true
     LEFT JOIN LATERAL (
       SELECT CASE WHEN st.w + t.own_w - t.shared_w > 0 THEN t.shared_w / (st.w + t.own_w - t.shared_w) ELSE 0 END AS tag_match,
              EXISTS (SELECT 1 FROM song_genres g1 JOIN song_genres g2 ON g2.genre_id = g1.genre_id
                      WHERE g1.song_id = s.song_id AND g2.song_id = sd.song_id) AS same_genre) x ON true
     LEFT JOIN LATERAL (
       SELECT ${SIMILAR_WEIGHTS.features} * (1 - d.distance) + ${SIMILAR_WEIGHTS.tags} * x.tag_match
              + ${SIMILAR_WEIGHTS.genre} * (CASE WHEN x.same_genre THEN 1 ELSE 0 END) AS similarity) sc ON true
     WHERE s.is_active = true AND s.song_id <> sd.song_id AND s.content_type = sd.content_type AND f.song_id IS NOT NULL
     ORDER BY sc.similarity DESC, s.popularity DESC, s.song_id
     LIMIT @lim`,
    { id: req.params.id, lim: limit }));
}));

/* ---------- everything below needs a logged-in user ---------- */
api.use(requireAuth);

api.get('/preferences', wrap(async (req, res) => {
  const [u] = await query('SELECT region_pref, tz FROM Users WHERE user_id = @u', { u: req.user.id });
  res.json({ region: u?.region_pref ?? 'all', tz: u?.tz ?? DEFAULT_TZ });
}));
api.put('/preferences', validateBody(preferencesSchema), wrap(async (req, res) => {
  const { region, tz } = req.body || {};
  if (region === undefined && tz === undefined) throw new HttpError(400, 'send region and/or tz');
  if (region !== undefined && !REGIONS.includes(region)) throw new HttpError(400, `region must be one of ${REGIONS.join(', ')}`);
  const zone = tz === undefined ? undefined : await normalizeTimeZone(tz);
  await withTx(async (tx) => {
    if (region !== undefined) {
      await query('UPDATE Users SET region_pref = @r WHERE user_id = @u', { r: region, u: req.user.id }, tx);
      await audit(tx, req.user.id, 'Users', req.user.id, 'UPDATE', null, { region_pref: region });
    }
    if (zone !== undefined) {
      await query('UPDATE Users SET tz = @z WHERE user_id = @u', { z: zone, u: req.user.id }, tx);
      await audit(tx, req.user.id, 'Users', req.user.id, 'UPDATE', null, { tz: zone });
    }
  });
  const [u] = await query('SELECT region_pref, tz FROM Users WHERE user_id = @u', { u: req.user.id });
  res.json({ region: u.region_pref, tz: u.tz });
}));

// GET/DELETE /api/history are served by historyRouter (src/history.js, task A59)

api.post('/plays', validateBody(playSchema), wrap(async (req, res) => {
  if (!req.body?.songId) throw new HttpError(400, 'songId required');
  const out = await withTx(async (tx) => {
    const rec = await engine.recordPlay(tx, req.user.id, req.body);
    if (rec.ignored || !(await learningPolicy(req.user.id,tx)).learning) return rec;
    // A105: strong dislike on quick skip (< 10s)
    if (!req.body.completed && Number(req.body.listenedSec || 0) < 10) {
      await recordStrongSkipDislike(req.user.id, req.body.songId, tx);
    }
    // Live pgvector user taste vector update (+1.0 on completion, +0.4 on partial listen, -0.45 on quick skip)
    const vecWeight = req.body.completed
      ? 1.0
      : Number(req.body.listenedSec || 0) < 10
        ? -0.45
        : 0.4;
    await updateUserTasteVector(req.user.id, req.body.songId, vecWeight, tx);
    // A102: refresh per-user language profile after play
    await rebuildUserLanguageProfile(req.user.id, tx);
    return rec;
  });
  // A107: clear shelf cache immediately after a play
  invalidateShelfCache(req.user.id);
  res.status(201).json(out);
}));

api.post('/ratings', validateBody(ratingSchema), wrap(async (req, res) => {
  const { songId, stars, suggestionId = null } = req.body || {};
  const id = await withTx((tx) => engine.recordRating(tx, req.user.id, songId, Number(stars), suggestionId));
  res.status(201).json({ rating_id: id });
}));

api.get('/ratings', wrap(async (req, res) => res.json(await query(
  'SELECT song_id, stars, rated_at FROM Ratings WHERE user_id = @u ORDER BY rated_at DESC', { u: req.user.id }))));
/* ---------- track reports and tester feedback (A23) ---------- */
const REPORT_REASONS = ['cannot_play', 'wrong_info', 'copyright', 'inappropriate', 'duplicate', 'other'];

/** A trimmed text field: null when empty, 400 when it is not text or too long. */
function cleanText(value, field, max, required = false) {
  if (value !== undefined && value !== null && typeof value !== 'string') throw new HttpError(400, `${field} must be text`);
  const text = (value ?? '').trim();
  if (!text) {
    if (required) throw new HttpError(400, `${field} required`);
    return null;
  }
  if (text.length > max) throw new HttpError(400, `${field} must be ${max} characters or fewer`);
  return text;
}

/** "Report this track". Sending the same open report twice does not create a second one (200 instead of 201). */
api.post('/reports', validateBody(reportSchema), wrap(async (req, res) => {
  const { songId, reason, note } = req.body || {};
  if (typeof songId !== 'string' || !songId) throw new HttpError(400, 'songId required');
  if (!REPORT_REASONS.includes(reason)) throw new HttpError(400, `reason must be one of ${REPORT_REASONS.join(', ')}`);
  const text = cleanText(note, 'note', 500, reason === 'other'); // "other" needs a few words of explanation
  const out = await withTx(async (tx) => {
    const [song] = await query('SELECT song_id FROM Songs WHERE song_id = @s', { s: songId }, tx);
    if (!song) throw new HttpError(404, 'Song not found');
    const id = newId('rep');
    const [saved] = await query(
      `INSERT INTO track_reports (report_id, song_id, user_id, reason, note) VALUES (@id, @s, @u, @r, @n)
       ON CONFLICT (user_id, song_id, reason) WHERE status = 'open' DO NOTHING RETURNING report_id`,
      { id, s: songId, u: req.user.id, r: reason, n: text }, tx);
    if (!saved) {
      const [open] = await query(
        "SELECT report_id FROM track_reports WHERE user_id = @u AND song_id = @s AND reason = @r AND status = 'open'",
        { u: req.user.id, s: songId, r: reason }, tx);
      return { status: 200, body: { report_id: open?.report_id ?? null, already_reported: true } };
    }
    await audit(tx, req.user.id, 'Track_Reports', id, 'INSERT', null, { songId, reason });
    return { status: 201, body: { report_id: id } };
  });
  res.status(out.status).json(out.body);
}));

/** Tester feedback: which page, 1 to 5 stars, optional text. */
api.post('/feedback', validateBody(feedbackSchema), wrap(async (req, res) => {
  const { page, rating, text } = req.body || {};
  const where = cleanText(page, 'page', 100, true);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, 'rating must be an integer from 1 to 5');
  const message = cleanText(text, 'text', 2000);
  const id = newId('fb');
  await withTx(async (tx) => {
    await query('INSERT INTO tester_feedback (feedback_id, user_id, page, rating, feedback_text) VALUES (@id, @u, @p, @r, @t)',
      { id, u: req.user.id, p: where, r: rating, t: message }, tx);
    await audit(tx, req.user.id, 'Tester_Feedback', id, 'INSERT', null, { page: where, rating }); // the text stays out of the audit log
  });
  res.status(201).json({ feedback_id: id });
}));
/* ---------- event log (A18 + Phase 3 A103/A105/A107) ---------- */
api.post('/events', wrap(async (req, res) => {
  const events = parseEvents(req.body);
  const accepted = await insertEvents(req.user.id, events);
  if (accepted > 0 && events.some((e) => e.event_type === 'scroll_past')) {
    await evaluateScrollPastDislikes(req.user.id).catch(() => {});
  }
  let upNextRefreshed = false;
  if (events.some((e) => e.event_type === 'play_end')) {
    invalidateShelfCache(req.user.id);
    upNextRefreshed = true;
  }
  res.status(201).json({ accepted, ...(upNextRefreshed ? { shelves_invalidated: true } : {}) });
}));
/* ---------- mood ---------- */
api.get('/mood/current', wrap(async (req, res) => {
  const [row] = await query('SELECT * FROM Mood_Scores WHERE user_id = @u ORDER BY calculated_at DESC LIMIT 1', { u: req.user.id });
  res.json(row ?? null);
}));

/** Detected mood over time: used by the Mood journey chart */
api.get('/mood/history', wrap(async (req, res) => res.json(await query(
  `SELECT score_id, calculated_at, detected_mood, mood_score, skip_count, replay_count, time_of_day, avg_energy, avg_tempo
   FROM Mood_Scores WHERE user_id = @u ORDER BY calculated_at DESC LIMIT 60`, { u: req.user.id }))));

api.post('/mood/detect', wrap(async (req, res) =>
  res.json(await withTx((tx) => engine.detectMood(req.user.id, tx, { preferCheckin: false })))));

/** FM15: Normalize check-in energy (accepts legacy 1-5 integer OR 0-100 scale) into DB energy_level (1-5). */
export function normalizeCheckinEnergy(raw) {
  if (raw === undefined || raw === null) return 3;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    throw new HttpError(400, 'energy must be a number between 0 and 100');
  }
  if (Number.isInteger(n) && n >= 1 && n <= 5) return n;
  return Math.max(1, Math.min(5, Math.round(1 + (n / 100) * 4)));
}

api.get('/mood/checkins', wrap(async (req, res) => res.json(await query(
  'SELECT checkin_id, mood_label, energy_level, source, checked_at FROM Mood_Checkins WHERE user_id = @u ORDER BY checked_at DESC LIMIT 50', { u: req.user.id }))));

/** Manual, voice, or on-device camera check-in (FM03/FM15), then auto-detect mood and refresh suggestions in ONE transaction */
api.post('/checkins', checkinLimiter, validateBody(checkinSchema), wrap(async (req, res) => {
  const goal = activeGoal(req.body.goal);
  const { mood, energy = 3, source = 'manual' } = req.body || {};
  if (!engine.MOOD_COORDINATES[mood]) throw new HttpError(400, `mood must be one of ${Object.keys(engine.MOOD_COORDINATES).join(', ')}`);
  const energyLevel = normalizeCheckinEnergy(energy);

  // BF01 & FM03: Camera mood check-ins require feature switch enabled, 18+ account, and accepted camera privacy notice
  if (source === 'camera') {
    if (!isFeatureEnabled('FEATURE_FACE_MOOD_DJ')) {
      throw new HttpError(503, 'Face Mood DJ is currently disabled');
    }
    const [prof] = await query(
      'SELECT age_band, camera_mood_notice_accepted FROM user_profile WHERE user_id = @u',
      { u: req.user.id }
    );
    if (prof?.age_band === 'under_18' || !prof?.camera_mood_notice_accepted) {
      throw new HttpError(403, 'Face Mood DJ requires an 18+ account and accepted camera privacy notice');
    }
  }

  const out = await withTx(async (tx) => {
    const id = newId('chk');
    await query(
      'INSERT INTO Mood_Checkins (checkin_id, user_id, mood_label, energy_level, source, checked_at) VALUES (@id, @u, @m, @e, @s, now())',
      { id, u: req.user.id, m: mood, e: energyLevel, s: source }, tx);
    await audit(tx, req.user.id, 'Mood_Checkins', id, 'INSERT', null, { mood, energy: energyLevel, source });
    const detected = await engine.detectMood(req.user.id, tx);
    const batchId = await engine.generateSuggestions(req.user.id, tx, goal);
    return { checkin_id: id, source, energy_level: energyLevel, detected, batch_id: batchId, goal };
  });
  invalidateShelfCache(req.user.id);
  res.status(201).json(out);
}));

/** "Not my mood": save the correction and the event, and rebuild suggestions in ONE transaction (A22) */
api.post('/mood/correct', validateBody(moodCorrectSchema), wrap(async (req, res) => {
  const { mood } = req.body || {};
  if (!Object.hasOwn(engine.MOOD_COORDINATES, mood ?? '')) throw new HttpError(400, `mood must be one of ${Object.keys(engine.MOOD_COORDINATES).join(', ')}`);
  const out = await withTx(async (tx) => {
    const [previous] = await query(
      'SELECT score_id, detected_mood FROM Mood_Scores WHERE user_id = @u ORDER BY calculated_at DESC LIMIT 1', { u: req.user.id }, tx);
    const id = newId('cor');
    await query(
      `INSERT INTO Mood_Corrections (correction_id, user_id, score_id, previous_mood, corrected_mood)
       VALUES (@id, @u, @s, @p, @m)`,
      { id, u: req.user.id, s: previous?.score_id ?? null, p: previous?.detected_mood ?? null, m: mood }, tx);
    await audit(tx, req.user.id, 'Mood_Corrections', id, 'INSERT', null, { mood });
    await insertEvents(req.user.id, [{
      session_id: null, event_type: 'not_my_mood', song_id: null, suggestion_id: null, position: null, value: null, at: null,
      context: JSON.stringify({ mood: previous?.detected_mood ?? null, corrected_mood: mood }),
    }], tx);
    const detected = await engine.detectMood(req.user.id, tx);
    const batchId = await engine.generateSuggestions(req.user.id, tx);
    return { correction_id: id, detected, ...(await loadBatch(batchId, tx)) };
  });
  invalidateShelfCache(req.user.id);
  res.status(201).json(out);
}));

/* ---------- suggestions ---------- */
// One batch with its songs and reasons. target_mood is the mood the batch was built for.
async function loadBatch(batchId, tx = null) {
  const [batch] = await query(
    `SELECT b.batch_id, b.variant, b.created_at, m.detected_mood AS target_mood
     FROM Suggestion_Batches b LEFT JOIN Mood_Scores m ON m.score_id = b.score_id WHERE b.batch_id = @b`, { b: batchId }, tx);
  const sugs = await query(
    `SELECT sg.suggestion_id, sg.rank_position, sg.total_score, sg.taste_score, sg.mood_match_score, sg.similar_users_score,
            sg.freshness_score, sg.recent_penalty, sg.is_exploration, sg.outcome, ${SONG_COLS}
     FROM Suggestions sg JOIN Songs s ON s.song_id = sg.song_id
     JOIN Artists ar ON ar.artist_id = s.artist_id LEFT JOIN Albums al ON al.album_id = s.album_id
     LEFT JOIN Song_Features f ON f.song_id = s.song_id ${GENRE_APPLY}
     WHERE sg.batch_id = @b ORDER BY sg.rank_position`, { b: batchId }, tx);
  const reasons = await query(
    `SELECT r.suggestion_id, r.reason_type, r.reason_text, r.contribution FROM Suggestion_Reasons r
     JOIN Suggestions sg ON sg.suggestion_id = r.suggestion_id WHERE sg.batch_id = @b`, { b: batchId }, tx);
  return { batch, suggestions: sugs.map((s) => ({ ...s, reasons: reasons.filter((r) => r.suggestion_id === s.suggestion_id) })) };
}

api.get('/suggestions', wrap(async (req, res) => {
  // the short "next picks" batches (A40) never replace the main list
  const [latest] = await query(
    'SELECT batch_id FROM Suggestion_Batches WHERE user_id = @u AND left(batch_id, 4) <> @p ORDER BY created_at DESC LIMIT 1',
    { u: req.user.id, p: `${NEXT_PREFIX}_` });
  if (!latest) return res.json({ batch: null, suggestions: [] });
  res.json(await loadBatch(latest.batch_id));
}));

/** A40: what to play next in this session. ?session=<id>&after=<songId>&limit=1..10 (default 5). */
api.get('/suggestions/next', wrap(async (req, res) => {
  const { session, after = null, limit } = req.query;
  if (typeof session !== 'string' || !session.trim() || session.length > 64) {
    throw new HttpError(400, 'session is required: the session_id you send with events (at most 64 characters)');
  }
  if (after !== null && (typeof after !== 'string' || after.length > 100)) throw new HttpError(400, 'after must be one song id');
  const picks = clamp(parseInt(limit, 10) || DEFAULT_PICKS, 1, MAX_PICKS);
  const out = await withTx(async (tx) => {
    const { batchId, rule } = await generateNext(req.user.id, { sessionId: session.trim(), after, limit: picks }, tx);
    return { rule, ...(await loadBatch(batchId, tx)) };
  });
  res.json(out);
}));

api.post('/suggestions/generate', wrap(async (req, res) => {
  const batchId = await withTx(async (tx) => {
    await checkAndCount(tx, req.user.id, 'refreshes'); // A25
    return engine.generateSuggestions(req.user.id, tx);
  });
  res.status(201).json({ batch_id: batchId });
}));

/* ---------- short-clip feed (A29) ---------- */
api.get('/feed/clips', wrap(async (req, res) => {
  const { limit, cursor, mood } = req.query;
  const feed = await getClipFeed(req.user.id, { limit, cursor, mood });
  res.json(feed);
}));

/* ---------- playlists ---------- */
api.get('/playlists', wrap(async (req, res) => res.json(await query(
  `SELECT p.*, (SELECT COUNT(*) FROM Playlist_Songs ps WHERE ps.playlist_id = p.playlist_id) AS song_count
   FROM Playlists p WHERE p.user_id = @u ORDER BY p.created_at DESC`, { u: req.user.id }))));

api.post('/playlists', validateBody(playlistCreateSchema), wrap(async (req, res) => {
  const { name, description = '' } = req.body || {};
  if (!name) throw new HttpError(400, 'name required');
  if (String(name).length > 100) throw new HttpError(400, 'name must be 100 characters or fewer');
  const id = newId('pl');
  await withTx(async (tx) => {
    await checkAndCount(tx, req.user.id, 'playlists'); // A25
    await query(
      `INSERT INTO Playlists (playlist_id, user_id, name, description, playlist_type, start_mood, target_mood, created_at)
       VALUES (@id, @u, @n, @d, 'normal', NULL, NULL, now())`, { id, u: req.user.id, n: name, d: description ?? '' }, tx);
    await audit(tx, req.user.id, 'Playlists', id, 'INSERT', null, { name });
  });
  res.status(201).json({ playlist_id: id });
}));

/** Mood journey: body { from, to, region } where region is optional (all, not_pakistani, or one of REGIONS) */
api.post('/playlists/journey', wrap(async (req, res) => {
  const { from, to, region = 'all' } = req.body || {};
  const allowed = [...REGIONS, 'not_pakistani'];
  if (!allowed.includes(region)) throw new HttpError(400, `region must be one of ${allowed.join(', ')}`);
  const id = await withTx(async (tx) => {
    await checkAndCount(tx, req.user.id, 'journeys'); // A25
    return engine.buildMoodJourney(req.user.id, from, to, tx, region);
  });
  res.status(201).json({ playlist_id: id });
}));

api.get('/playlists/:id', wrap(async (req, res) => {
  const [pl] = await query('SELECT * FROM Playlists WHERE playlist_id = @p AND user_id = @u', { p: req.params.id, u: req.user.id });
  if (!pl) throw new HttpError(404, 'Playlist not found');
  const songs = await query(
    `SELECT ps."position", ${SONG_COLS} FROM Playlist_Songs ps JOIN Songs s ON s.song_id = ps.song_id
     JOIN Artists ar ON ar.artist_id = s.artist_id LEFT JOIN Albums al ON al.album_id = s.album_id
     LEFT JOIN Song_Features f ON f.song_id = s.song_id ${GENRE_APPLY}
     WHERE ps.playlist_id = @p ORDER BY ps."position"`, { p: req.params.id });
  res.json({ ...pl, songs });
}));

api.post('/playlists/:id/songs', validateBody(playlistAddSongSchema), wrap(async (req, res) => {
  const position = await withTx((tx) => engine.addToPlaylist(tx, req.user.id, req.params.id, req.body?.songId));
  res.status(201).json({ position });
}));

api.delete('/playlists/:id/songs/:songId', wrap(async (req, res) => {
  await withTx(async (tx) => {
    const [pl] = await query('SELECT user_id FROM Playlists WHERE playlist_id = @p', { p: req.params.id }, tx);
    if (!pl || pl.user_id !== req.user.id) throw new HttpError(404, 'Playlist not found');
    await query('DELETE FROM Playlist_Songs WHERE playlist_id = @p AND song_id = @s', { p: req.params.id, s: req.params.songId }, tx);
    await audit(tx, req.user.id, 'Playlist_Songs', `${req.params.id}_${req.params.songId}`, 'DELETE');
  });
  res.json({ ok: true });
}));

api.delete('/playlists/:id', wrap(async (req, res) => {
  await withTx(async (tx) => {
    const [pl] = await query('SELECT user_id FROM Playlists WHERE playlist_id = @p', { p: req.params.id }, tx);
    if (!pl || pl.user_id !== req.user.id) throw new HttpError(404, 'Playlist not found');
    await query('DELETE FROM Playlist_Songs WHERE playlist_id = @p', { p: req.params.id }, tx);
    await query('DELETE FROM Playlists WHERE playlist_id = @p', { p: req.params.id }, tx);
    await audit(tx, req.user.id, 'Playlists', req.params.id, 'DELETE');
  });
  res.json({ ok: true });
}));

/* ---------- plan and mock billing (A26) ---------- */
api.get('/me/plan', wrap(async (req, res) => res.json(await getMyPlan(req.user.id))));
api.use('/billing', billing);

/* ---------- admin-only debug endpoints (A114) ---------- */
api.get('/debug/score-breakdown', requireAdmin, wrap(async (req, res) => {
  const targetUser = req.query.userId ? String(req.query.userId) : req.user.id;
  const [weights, phase3Weights, latestSuggestions] = await Promise.all([
    query('SELECT weight_name, weight_value FROM Scoring_Weights ORDER BY weight_name'),
    query('SELECT weight_key, weight_val FROM phase3_weights ORDER BY weight_key').catch(() => []),
    query(
      `SELECT sg.suggestion_id, sg.song_id, s.title, sg.taste_score, sg.mood_match_score,
              sg.similar_users_score, sg.freshness_score, sg.recent_penalty, sg.total_score
       FROM Suggestions sg
       JOIN Suggestion_Batches sb ON sb.batch_id = sg.batch_id
       JOIN Songs s ON s.song_id = sg.song_id
       WHERE sb.user_id = @u
       ORDER BY sg.batch_id DESC, sg.total_score DESC
       LIMIT 20`,
      { u: targetUser }
    ),
  ]);
  res.json({
    user_id: targetUser,
    scoring_weights: weights,
    phase3_weights: phase3Weights,
    latest_suggestions: latestSuggestions,
  });
}));

/* ---------- admin ---------- */
export const admin = Router();
admin.use(requireAdmin);
admin.use(adminSaas); // A27: users, usage, subscriptions, plan changes, metrics
admin.use(moderation); // A34: creator upload moderation, song takedown, report review
admin.use(betaAdmin); // A39: invite codes and the beta bug log

admin.get('/weights', wrap(async (_req, res) => res.json(await query('SELECT weight_id, weight_name, weight_value, updated_by, updated_at FROM Scoring_Weights'))));

admin.put('/weights', wrap(async (req, res) => {
  const names = ['w_taste', 'w_mood', 'w_similar', 'w_fresh', 'w_recent', 'w_tag'];
  await withTx(async (tx) => {
    for (const n of names) {
      const v = req.body?.[n];
      if (v == null) continue;
      if (typeof v !== 'number' || v < 0 || v > 1) throw new HttpError(400, `${n} must be a number between 0 and 1`);
      const [old] = await query('SELECT weight_id, weight_value FROM Scoring_Weights WHERE weight_name = @n', { n }, tx);
      if (!old) continue;
      await query('UPDATE Scoring_Weights SET weight_value = @v, updated_by = @u, updated_at = now() WHERE weight_id = @id',
        { v, u: req.user.id, id: old.weight_id }, tx);
      await audit(tx, req.user.id, 'Scoring_Weights', old.weight_id, 'UPDATE', { [n]: old.weight_value }, { [n]: v });
    }
  });
  res.json({ ok: true });
}));

admin.get('/audit', wrap(async (req, res) => res.json(await query(
  'SELECT * FROM Audit_Log ORDER BY changed_at DESC LIMIT @n', { n: Math.min(500, +req.query.limit || 100) }))));

admin.post('/similarity', wrap(async (_req, res) =>
  res.json({ pairs: await withTx((tx) => engine.computeUserSimilarity(tx)) })));

/** A/B results: completion rate and average rating per cohort */
admin.get('/ab-stats', wrap(async (_req, res) => res.json(await query(
  `SELECT u.experiment_group AS cohort,
          COUNT(DISTINCT u.user_id) AS users,
          COUNT(h.history_id) AS plays,
          CAST(100.0 * SUM(CASE WHEN h.completed THEN 1 ELSE 0 END) / NULLIF(COUNT(h.history_id), 0) AS DECIMAL(5,1)) AS completion_pct,
          (SELECT CAST(AVG(CAST(r.stars AS FLOAT)) AS DECIMAL(3,2)) FROM Ratings r JOIN Users ru ON ru.user_id = r.user_id
            WHERE ru.experiment_group = u.experiment_group) AS avg_stars
   FROM Users u LEFT JOIN Listening_History h ON h.user_id = u.user_id
   GROUP BY u.experiment_group ORDER BY u.experiment_group`))));