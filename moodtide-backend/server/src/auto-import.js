// On-demand song discovery & auto-import from Audius (free, keyless).
// Triggered automatically when a user searches for a song not yet in MoodTide's catalog,
// or explicitly via POST /api/songs/auto-import.
import { query, withTx } from './db.js';
import {
  AUDIUS_API_BASE,
  buildAudiusRecord,
  isPlayableAudiusTrack,
} from '../scripts/lib/audius.js';
import { isUsableVideo } from '../scripts/lib/youtube.js';
import { clean, decodeHtml, isoToSec } from '../scripts/lib/normalize.js';
import { loadCatalogIndex } from '../scripts/lib/dedupe.js';
import { saveSong } from '../scripts/lib/save.js';

const COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes per normalized query
const YT_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes per query to protect YouTube daily quota
const MAX_COOLDOWN_ENTRIES = 500;
const recentQueries = new Map();
const recentYtQueries = new Map();
const importUserDaily = new Map();
const importIpDaily = new Map();

export function clearAutoImportCooldown() {
  recentQueries.clear();
  recentYtQueries.clear();
  importUserDaily.clear();
  importIpDaily.clear();
}

export function resetImportQuotas() {
  importUserDaily.clear();
  importIpDaily.clear();
}

/**
 * N01: Daily per-user and per-IP quota for external catalog imports (Audius/YouTube).
 * Independent of query wording so rephrased searches cannot bypass limits.
 */
export function checkAndConsumeImportQuota({ userId = null, ip = 'unknown', now = new Date() } = {}) {
  const userCap = Math.max(1, parseInt(process.env.AUTO_IMPORT_DAILY_USER_CAP, 10) || 5);
  const ipCap = Math.max(1, parseInt(process.env.AUTO_IMPORT_DAILY_IP_CAP, 10) || 15);
  const dayKey = new Date(now).toISOString().slice(0, 10);

  const ipKey = `${dayKey}:ip:${String(ip || 'unknown')}`;
  const ipCount = importIpDaily.get(ipKey) || 0;
  if (ipCount >= ipCap) {
    return { allowed: false, reason: 'ip_daily_cap', message: 'Daily catalog import limit reached for this network.' };
  }

  let userKey = null;
  let userCount = 0;
  if (userId) {
    userKey = `${dayKey}:u:${userId}`;
    userCount = importUserDaily.get(userKey) || 0;
    if (userCount >= userCap) {
      return { allowed: false, reason: 'user_daily_cap', message: 'You have reached your daily song import limit.' };
    }
  }

  importIpDaily.set(ipKey, ipCount + 1);
  if (userKey) importUserDaily.set(userKey, userCount + 1);
  return { allowed: true, reason: null, message: null };
}

/**
 * Searches YouTube Data API v3 (music category, embeddable) for `rawQuery` and saves up to
 * `maxInsert` playable tracks into MoodTide's PostgreSQL catalog (`source: 'youtube'`).
 * Gracefully returns { imported: 0 } if YOUTUBE_API_KEY is unset or quota is reached.
 * N01: Requires a signed-in userId (unless allowAnonymous: true) and holds non-admin imports
 * for admin review (is_active = false) by default.
 */
export async function autoImportFromYouTube(
  rawQuery,
  {
    artistHint = '',
    titleHint = '',
    maxInsert = 3,
    timeoutMs = 4500,
    fetchImpl = fetch,
    force = false,
    userId = null,
    ip = 'unknown',
    allowAnonymous = false,
    holdForReview = true,
  } = {}
) {
  if (!allowAnonymous && !userId) {
    return { imported: 0, pending_review: 0, song_ids: [], skipped: 'auth_required' };
  }
  const key = String(process.env.YOUTUBE_API_KEY || '').trim();
  if (!key) return { imported: 0, pending_review: 0, song_ids: [], skipped: 'no_youtube_key' };
  if (!force && process.env.AUTO_IMPORT_ON_SEARCH === 'false') {
    return { imported: 0, pending_review: 0, song_ids: [], skipped: 'disabled' };
  }
  const cleanQ = String(rawQuery || '').trim();
  if (cleanQ.length < 3 || cleanQ.length > 120) {
    return { imported: 0, pending_review: 0, song_ids: [], skipped: 'query_length' };
  }

  const quota = checkAndConsumeImportQuota({ userId, ip });
  if (!quota.allowed) {
    return { imported: 0, pending_review: 0, song_ids: [], skipped: 'daily_quota_exceeded', message: quota.message };
  }

  const cacheKey = cleanQ.toLowerCase();
  const now = Date.now();
  if (!force) {
    const last = recentYtQueries.get(cacheKey);
    if (last && now - last < YT_COOLDOWN_MS) {
      return { imported: 0, song_ids: [], skipped: 'cooldown' };
    }
    if (recentYtQueries.size >= MAX_COOLDOWN_ENTRIES) {
      const oldest = recentYtQueries.keys().next().value;
      if (oldest) recentYtQueries.delete(oldest);
    }
    recentYtQueries.set(cacheKey, now);
  }

  const YT = (process.env.YOUTUBE_API_BASE || 'https://www.googleapis.com/youtube/v3').replace(/\/+$/, '');
  let videoIds = [];
  try {
    const searchUrl = new URL(`${YT}/search`);
    searchUrl.searchParams.set('part', 'snippet');
    searchUrl.searchParams.set('q', cleanQ);
    searchUrl.searchParams.set('type', 'video');
    searchUrl.searchParams.set('videoCategoryId', '10'); // Music
    searchUrl.searchParams.set('videoEmbeddable', 'true');
    searchUrl.searchParams.set('maxResults', String(Math.min(8, maxInsert * 2 + 2)));
    searchUrl.searchParams.set('key', key);

    const sRes = await fetchImpl(searchUrl.toString(), { signal: AbortSignal.timeout(timeoutMs) });
    if (!sRes.ok) return { imported: 0, song_ids: [], skipped: `yt_http_${sRes.status}` };
    const sJson = await sRes.json().catch(() => null);
    videoIds = (sJson?.items || []).map((it) => it?.id?.videoId).filter(Boolean);
  } catch {
    return { imported: 0, song_ids: [], skipped: 'network_error' };
  }

  if (videoIds.length === 0) return { imported: 0, song_ids: [] };

  let details = [];
  try {
    const dUrl = new URL(`${YT}/videos`);
    dUrl.searchParams.set('part', 'snippet,contentDetails,statistics,status');
    dUrl.searchParams.set('id', videoIds.join(','));
    dUrl.searchParams.set('key', key);
    const dRes = await fetchImpl(dUrl.toString(), { signal: AbortSignal.timeout(timeoutMs) });
    if (!dRes.ok) return { imported: 0, song_ids: [], skipped: `yt_details_${dRes.status}` };
    const dJson = await dRes.json().catch(() => null);
    details = Array.isArray(dJson?.items) ? dJson.items : [];
  } catch {
    return { imported: 0, song_ids: [], skipped: 'details_error' };
  }

  const usable = details.filter((v) => isUsableVideo(v, { minSec: 45, maxSec: 600, region: 'PK' }));
  if (usable.length === 0) return { imported: 0, song_ids: [] };

  const dbGenres = await query(
    `SELECT genre_id, name FROM genres WHERE LEFT(genre_id, 8) <> 'gen_isl_' ORDER BY name`
  );
  const defaultGenre = dbGenres.find((g) => /pop|indie/i.test(g.name)) || dbGenres[0];
  const index = await loadCatalogIndex();
  const songIds = [];

  for (const v of usable) {
    if (songIds.length >= maxInsert) break;
    const sn = v.snippet || {};
    const dur = isoToSec(v.contentDetails?.duration);
    const rawTitle = decodeHtml(sn.title || '');
    const channel = decodeHtml(sn.channelTitle || '').replace(/\s*-\s*Topic$/i, '').trim();
    const cleanedTitle = clean(titleHint && songIds.length === 0 ? `${titleHint}` : rawTitle) || rawTitle;
    const artistName = clean(artistHint && songIds.length === 0 ? artistHint : channel) || channel || 'Unknown Artist';
    const cover =
      sn.thumbnails?.high?.url ||
      sn.thumbnails?.medium?.url ||
      sn.thumbnails?.default?.url ||
      `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`;
    const yearMatch = /^(\d{4})/.exec(String(sn.publishedAt || ''));
    const views = Number(v.statistics?.viewCount || 0);
    const popularity = Math.min(92, Math.max(55, Math.round(50 + Math.log10(Math.max(10, views)) * 5)));

    const rec = {
      source: 'youtube',
      externalId: String(v.id),
      title: cleanedTitle.slice(0, 180),
      durationSec: dur,
      year: yearMatch ? Number(yearMatch[1]) : null,
      artist: { name: artistName.slice(0, 120) },
      album: { title: cleanedTitle.slice(0, 180), externalId: String(v.id), cover },
      audioUrl: null,
      popularity,
      contentType: 'music',
      region: /\b(urdu|pakistani|punjabi|lahore|karachi|coke studio|samar jafri|atif aslam|kaifi|abdul hannan|hasan raheem)\b/i.test(
        `${rawTitle} ${channel} ${cleanQ}`
      )
        ? 'pakistani'
        : 'international',
      license: 'youtube-embed',
      attribution: `${artistName} on YouTube`,
      sourceUrl: `https://www.youtube.com/watch?v=${v.id}`,
      externalUrl: `https://www.youtube.com/watch?v=${v.id}`,
      features: { energy: 0.55, happiness: 0.55, tempo: 105, danceability: 0.55, acousticness: 0.35 },
      featureSource: 'estimated',
      genreIds: defaultGenre ? [defaultGenre.genre_id] : [],
      isActive: !holdForReview,
    };

    try {
      const saved = await withTx((tx) => saveSong(tx, index, rec));
      if ((saved.action === 'inserted' || saved.action === 'updated') && saved.songId) {
        songIds.push(saved.songId);
      }
    } catch {
      // skip individual failures
    }
  }

  return {
    imported: holdForReview ? 0 : songIds.length,
    pending_review: holdForReview ? songIds.length : 0,
    song_ids: songIds,
  };
}

/**
 * Searches Audius's free keyless API for `rawQuery` and saves up to `maxInsert`
 * playable, deduplicated tracks into MoodTide's PostgreSQL catalog.
 * Never throws on network/timeout errors — returns { imported: 0, pending_review: 0, song_ids: [] }.
 * N01: Requires a signed-in userId (unless allowAnonymous: true) and holds non-admin imports
 * for admin review (is_active = false) by default.
 */
export async function autoImportFromAudius(
  rawQuery,
  {
    maxInsert = 5,
    timeoutMs = 3000,
    fetchImpl = fetch,
    force = false,
    userId = null,
    ip = 'unknown',
    allowAnonymous = false,
    holdForReview = true,
  } = {}
) {
  if (!allowAnonymous && !userId) {
    return { imported: 0, pending_review: 0, song_ids: [], skipped: 'auth_required' };
  }
  if (!force && process.env.AUTO_IMPORT_ON_SEARCH === 'false') {
    return { imported: 0, pending_review: 0, song_ids: [], skipped: 'disabled' };
  }
  const cleanQ = String(rawQuery || '').trim();
  if (cleanQ.length < 3 || cleanQ.length > 100) {
    return { imported: 0, pending_review: 0, song_ids: [], skipped: 'query_length' };
  }

  const quota = checkAndConsumeImportQuota({ userId, ip });
  if (!quota.allowed) {
    return { imported: 0, pending_review: 0, song_ids: [], skipped: 'daily_quota_exceeded', message: quota.message };
  }

  const key = cleanQ.toLowerCase();
  const now = Date.now();
  if (!force) {
    const last = recentQueries.get(key);
    if (last && now - last < COOLDOWN_MS) {
      return { imported: 0, song_ids: [], skipped: 'cooldown' };
    }
    if (recentQueries.size >= MAX_COOLDOWN_ENTRIES) {
      const oldestKey = recentQueries.keys().next().value;
      if (oldestKey) recentQueries.delete(oldestKey);
    }
    recentQueries.set(key, now);
  }

  let tracks = [];
  try {
    const url = `${AUDIUS_API_BASE}/tracks/search?query=${encodeURIComponent(cleanQ)}&sort_method=popular&limit=10`;
    const res = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { imported: 0, song_ids: [], skipped: `http_${res.status}` };
    const json = await res.json().catch(() => null);
    tracks = Array.isArray(json?.data) ? json.data : [];
  } catch {
    return { imported: 0, song_ids: [], skipped: 'network_error' };
  }

  const playable = tracks.filter((t) => isPlayableAudiusTrack(t).ok).slice(0, maxInsert * 2);
  if (playable.length === 0) return { imported: 0, song_ids: [] };

  const dbGenres = await query(
    `SELECT genre_id, name FROM genres WHERE LEFT(genre_id, 8) <> 'gen_isl_' ORDER BY name`
  );
  const index = await loadCatalogIndex();
  const songIds = [];

  for (let i = 0; i < playable.length && songIds.length < maxInsert; i++) {
    const t = playable[i];
    const streamUrl = `${AUDIUS_API_BASE}/tracks/${encodeURIComponent(t.id)}/stream`;
    const rec = { ...buildAudiusRecord(t, streamUrl, dbGenres, i), isActive: !holdForReview };
    try {
      const saved = await withTx((tx) => saveSong(tx, index, rec));
      if (saved.action === 'inserted' && saved.songId) {
        songIds.push(saved.songId);
      }
    } catch {
      // Skip individual track failures cleanly
    }
  }

  if (songIds.length > 0) {
    await query(
      `UPDATE songs SET language = COALESCE(language, 'english') WHERE song_id = ANY(@ids)`,
      { ids: songIds }
    ).catch(() => {});
  }

  return {
    imported: holdForReview ? 0 : songIds.length,
    pending_review: holdForReview ? songIds.length : 0,
    song_ids: songIds,
  };
}
