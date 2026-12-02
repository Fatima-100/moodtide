// Shared Audius API client, filtering, feature estimation and record builder (task A13).
// Read-only calls work with or without AUDIUS_API_KEY; never downloads audio files.
import { clean } from './normalize.js';
import { sleep, clamp, round3, jitter } from './util.js';

export const AUDIUS_API_BASE = 'https://api.audius.co/v1';
export const AUDIUS_WEB_BASE = 'https://audius.co';
export const DEFAULT_AUDIUS_GENRES = [
  'Electronic', 'Hip-Hop/Rap', 'Pop', 'R&B/Soul', 'Lo-Fi', 'Ambient', 'Acoustic', 'Jazz',
];
export const MIN_DELAY_MS = 150; // <= 6.6 req/s, safely below Audius 10 req/s limit

/**
 * Keep only playable, public, un-gated tracks strictly longer than 30s (default minSec = 31).
 * Drops pay-gated, follow-gated, unlisted, unavailable, or non-streamable tracks.
 */
export function isPlayableAudiusTrack(t, { minSec = 31, maxSec = 900 } = {}) {
  if (!t || !t.id || !String(t.title ?? '').trim()) return { ok: false, reason: 'missing' };
  if (!t.user || !String(t.user.handle ?? '').trim()) return { ok: false, reason: 'missing' };
  if (t.is_streamable === false) return { ok: false, reason: 'unstreamable' };
  if (t.is_stream_gated === true) return { ok: false, reason: 'gated' };
  if (t.is_unlisted === true) return { ok: false, reason: 'unlisted' };
  if (t.is_available === false) return { ok: false, reason: 'unavailable' };
  const dur = Math.round(Number(t.duration || 0));
  if (dur < minSec || dur > maxSec) return { ok: false, reason: 'length' };
  return { ok: true };
}

/** Normalise Audius comma-separated tags + mood into up to 8 lowercase tags. */
export function normalizeAudiusTags(rawTags, mood = '', genre = '') {
  const parts = Array.isArray(rawTags)
    ? rawTags
    : String(rawTags || '').split(',');
  const out = [];
  const seen = new Set();
  for (const raw of [...parts, mood, genre]) {
    const t = String(raw || '').toLowerCase().trim().replace(/^#/, '');
    if (!t || t.length > 40 || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= 8) break;
  }
  return out;
}

// Audius mood label -> nudges to (energy, happiness, danceability, acousticness, tempo)
const AUDIUS_MOOD_NUDGE = {
  peaceful:   { e: -0.22, h: 0.12, t: -14, a: 0.12 },
  easygoing:  { e: -0.18, h: 0.10, t: -10 },
  romantic:   { e: -0.10, h: 0.12, t: -6 },
  sentimental:{ e: -0.15, h: -0.15, t: -10 },
  tender:     { e: -0.20, h: 0.05, t: -12, a: 0.12 },
  melancholy: { e: -0.18, h: -0.32, t: -14 },
  brooding:   { e: -0.05, h: -0.28, t: -6 },
  somber:     { e: -0.20, h: -0.30, t: -14 },
  yearning:   { e: -0.10, h: -0.18 },
  excited:    { e: 0.22, h: 0.22, d: 0.14, t: 14 },
  energizing: { e: 0.24, h: 0.15, d: 0.16, t: 16 },
  empowering: { e: 0.16, h: 0.18, d: 0.10, t: 8 },
  upbeat:     { e: 0.15, h: 0.24, d: 0.15, t: 10 },
  stirring:   { e: 0.12, h: 0.05 },
  lively:     { e: 0.18, h: 0.20, d: 0.16, t: 12 },
  cool:       { e: -0.05, h: 0.05, d: 0.10 },
  gritty:     { e: 0.14, h: -0.20, d: 0.05 },
  fiery:      { e: 0.22, h: -0.18, t: 12 },
  defiant:    { e: 0.18, h: -0.22, t: 8 },
  aggressive: { e: 0.24, h: -0.28, t: 14 },
  rowdy:      { e: 0.22, h: 0.02, d: 0.14, t: 12 },
  urgent:     { e: 0.18, h: -0.18, t: 12 },
  sophisticated: { e: -0.10, h: 0.08, a: 0.10 },
  sensual:    { e: -0.08, h: 0.08, d: 0.10 },
  serious:    { e: -0.05, h: -0.15 },
};

const GENRE_BASE = [
  [/ambient|downtempo|new age/i,        { e: 0.25, h: 0.55, d: 0.28, a: 0.55, t: 76 }],
  [/lo-?fi|chill/i,                     { e: 0.34, h: 0.58, d: 0.52, a: 0.45, t: 82 }],
  [/acoustic|folk|classical/i,          { e: 0.38, h: 0.56, d: 0.42, a: 0.80, t: 92 }],
  [/jazz|blues/i,                       { e: 0.46, h: 0.60, d: 0.56, a: 0.62, t: 98 }],
  [/r&b|soul|funk/i,                    { e: 0.56, h: 0.58, d: 0.72, a: 0.30, t: 98 }],
  [/hip-?hop|rap|trap/i,                { e: 0.68, h: 0.52, d: 0.78, a: 0.15, t: 96 }],
  [/pop|indie|alternative/i,            { e: 0.62, h: 0.66, d: 0.68, a: 0.28, t: 116 }],
  [/electronic|house|techno|dubstep|trance|drum|edm|dance/i, { e: 0.76, h: 0.58, d: 0.78, a: 0.10, t: 126 }],
  [/rock|metal|punk/i,                  { e: 0.78, h: 0.48, d: 0.48, a: 0.15, t: 128 }],
];

const TAG_NUDGE = [
  [/^(sad|melanchol|heartbreak|lonely|depress|sorrow)/, { e: -0.10, h: -0.25 }],
  [/^(chill|relax|calm|sleep|peaceful|ambient|lofi|lo-fi|study|focus)/, { e: -0.16, t: -10 }],
  [/^(party|dance|club|upbeat|energetic|workout|hype|banger|rave)/, { e: 0.14, h: 0.10, d: 0.12, t: 8 }],
  [/^(happy|joy|uplifting|summer|positive|sunny)/, { e: 0.05, h: 0.20 }],
  [/^(dark|angry|aggressive|intense|hard|heavy)/, { e: 0.12, h: -0.20 }],
  [/^(acoustic|piano|guitar|unplugged)/, { e: -0.06, a: 0.16 }],
];

/** Estimate audio features from Audius mood, bpm, genre and tags (feature_source = 'tags'). */
export function estimateAudiusFeatures(t) {
  const gRule = GENRE_BASE.find(([re]) => re.test(String(t.genre || '')));
  const base = gRule ? gRule[1] : { e: 0.55, h: 0.55, d: 0.58, a: 0.25, t: 110 };

  let e = base.e, h = base.h, d = base.d, a = base.a, tempo = base.t;
  const k = `aud${t.id}`;
  e += jitter(k + 'e', 0.05);
  h += jitter(k + 'h', 0.07);
  d += jitter(k + 'd', 0.05);
  a += jitter(k + 'a', 0.05);
  tempo += jitter(k + 't', 6);

  const moodKey = String(t.mood || '').toLowerCase().trim();
  const mn = AUDIUS_MOOD_NUDGE[moodKey];
  if (mn) {
    e += mn.e || 0; h += mn.h || 0; d += mn.d || 0; a += mn.a || 0; tempo += mn.t || 0;
  }

  const used = new Set();
  for (const tag of normalizeAudiusTags(t.tags)) {
    const i = TAG_NUDGE.findIndex(([re]) => re.test(tag));
    if (i < 0 || used.has(i)) continue;
    used.add(i);
    const adj = TAG_NUDGE[i][1];
    e += adj.e || 0; h += adj.h || 0; d += adj.d || 0; a += adj.a || 0; tempo += adj.t || 0;
  }

  // Real BPM from Audius metadata overrides estimated tempo when valid
  const rawBpm = Number(t.bpm);
  if (Number.isFinite(rawBpm) && rawBpm >= 40 && rawBpm <= 220) {
    tempo = rawBpm;
  }

  return {
    energy: round3(clamp(e, 0, 1)),
    happiness: round3(clamp(h, 0, 1)),
    tempo: Math.round(clamp(tempo, 40, 220)),
    danceability: round3(clamp(d, 0, 1)),
    acousticness: round3(clamp(a, 0, 1)),
  };
}

const REGIONAL = /punjabi|ghazal|qawwali|sufi|naat|hamd|manqabat|nasheed|urdu|bollywood|k-?pop|j-?pop|coke studio|desi|pakistani|indian|islamic/i;
const AUDIUS_TO_DB = [
  [/hip-?hop|rap|trap/i,                       /hip-?hop|rap|trap/i],
  [/lo-?fi/i,                                  /lo-?fi|chillhop/i],
  [/ambient|downtempo|experimental/i,          /ambient|drone|chill/i],
  [/electronic|house|techno|trance|dubstep|drum|edm|dance|synth/i, /techno|synthwave|electro|edm|dance/i],
  [/r&b|soul|funk/i,                           /r&b|soul|funk/i],
  [/acoustic|folk|country|singer/i,            /acoustic|folk|indie/i],
  [/classical|soundtrack|cinematic|jazz/i,     /classical|cinematic|jazz|ambient/i],
  [/pop|indie|alternative|rock/i,              /dream pop|pop|indie|rock/i],
];

/** Map an Audius genre (+ tags) to 1-2 existing MoodTide genre IDs. */
export function pickAudiusGenres(audiusGenre, tags, dbGenres) {
  if (!dbGenres?.length) return [];
  const find = (re) => dbGenres
    .filter((g) => re.test(g.name) && !REGIONAL.test(g.name))
    .sort((a, b) => a.name.length - b.name.length)[0];

  const ids = new Set();
  for (const label of [audiusGenre, ...tags]) {
    const rule = AUDIUS_TO_DB.find(([re]) => re.test(String(label || '')));
    const hit = rule && find(rule[1]);
    if (hit) ids.add(hit.genre_id);
    if (ids.size >= 2) break;
  }
  if (!ids.size) {
    const fallback = find(/lo-?fi|dream pop|techno|ambient/i)
      || dbGenres.find((g) => !REGIONAL.test(g.name))
      || dbGenres[0];
    if (fallback) ids.add(fallback.genre_id);
  }
  return [...ids];
}

/** Build a saveSong()-compatible record + tag list from an Audius track object. */
export function buildAudiusRecord(track, streamUrl, dbGenres, rank = 0) {
  const title = clean(track.title);
  const handle = String(track.user?.handle || '').trim();
  const artistName = clean(track.user?.name || handle);
  const permalink = String(track.permalink || '').trim();
  const sourceUrl = permalink
    ? `${AUDIUS_WEB_BASE}${permalink.startsWith('/') ? '' : '/'}${permalink}`
    : `${AUDIUS_WEB_BASE}/${encodeURIComponent(handle)}`;
  const cover = track.artwork?.['480x480'] || track.artwork?.['150x150'] || track.artwork?.['1000x1000'] || null;
  const tags = normalizeAudiusTags(track.tags, track.mood, track.genre);
  const yearMatch = /^(\d{4})/.exec(String(track.release_date || ''));
  const year = yearMatch ? Number(yearMatch[1]) : null;

  return {
    source: 'audius',
    externalId: String(track.id),
    title,
    durationSec: Math.round(Number(track.duration)),
    year: year && year >= 1900 && year <= 2100 ? year : null,
    artist: {
      name: artistName,
      externalId: String(track.user?.id || handle),
    },
    album: {
      title,
      externalId: String(track.id),
      cover,
    },
    audioUrl: streamUrl,
    popularity: clamp(Math.round(80 - rank * 0.25), 30, 80),
    contentType: 'music',
    region: 'international',
    license: 'audius-platform',
    attribution: `${artistName} (@${handle}) on Audius`,
    sourceUrl,
    externalUrl: sourceUrl,
    features: estimateAudiusFeatures(track),
    featureSource: 'tags',
    genreIds: pickAudiusGenres(track.genre, tags, dbGenres),
    tags,
  };
}

/**
 * Rate-limited, cached Audius v1 API client.
 * Never puts apiKey into cache keys. Enforces delayMs >= 150ms between real requests.
 */
export function createAudiusClient({
  apiKey = process.env.AUDIUS_API_KEY || '',
  baseUrl = process.env.AUDIUS_API_BASE || AUDIUS_API_BASE,
  cache = null,
  fresh = false,
  delayMs = 160,
  maxRequests = 250,
  fetchImpl = fetch,
} = {}) {
  const effectiveDelay = Math.max(delayMs, 0);
  const cleanKey = String(apiKey || '').trim();
  const base = String(baseUrl).replace(/\/+$/, '');
  const stats = { apiCalls: 0, cacheHits: 0 };

  async function requestJson(path, params = {}, { useCache = true } = {}) {
    const entries = Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .sort(([a], [b]) => (a < b ? -1 : 1));
    const cacheKey = `${path}?${entries.map(([k, v]) => `${k}=${v}`).join('&')}`;

    if (useCache && cache) {
      const hit = cache.get(cacheKey, { fresh });
      if (hit !== undefined) {
        stats.cacheHits++;
        return hit;
      }
    }

    if (stats.apiCalls >= maxRequests) {
      throw new Error(`Stopped: reached --max-requests ${maxRequests}`);
    }

    const url = new URL(`${base}${path}`);
    for (const [k, v] of entries) url.searchParams.set(k, String(v));
    const headers = { Accept: 'application/json' };
    if (cleanKey) headers['x-api-key'] = cleanKey;

    for (let attempt = 0; attempt < 4; attempt++) {
      if (effectiveDelay > 0) await sleep(effectiveDelay);
      let res;
      try {
        res = await fetchImpl(url.toString(), { headers, signal: AbortSignal.timeout(25000) });
      } catch (e) {
        if (attempt === 3) throw new Error(`Audius unreachable (${e.message})`);
        await sleep(1500 * (attempt + 1));
        continue;
      }
      stats.apiCalls++;
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await sleep(3000 * (attempt + 1));
        continue;
      }
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        throw new Error(`Audius HTTP ${res.status} on ${path}`);
      }
      if (useCache && cache) cache.set(cacheKey, json);
      return json;
    }
    throw new Error(`Audius rate limit persisted on ${path}`);
  }

  return {
    stats,
    async getTrending({ genre, time = 'month', limit = 50, offset = 0 } = {}) {
      const json = await requestJson('/tracks/trending', { genre, time, limit, offset });
      return Array.isArray(json.data) ? json.data : [];
    },
    async searchTracks({ query: q, genre, mood, sort_method = 'popular', limit = 50, offset = 0 } = {}) {
      const json = await requestJson('/tracks/search', { query: q, genre, mood, sort_method, limit, offset });
      return Array.isArray(json.data) ? json.data : [];
    },
    async resolveStreamUrl(trackId) {
      const json = await requestJson(`/tracks/${encodeURIComponent(trackId)}/stream`, { no_redirect: 'true' }, { useCache: false });
      return typeof json.data === 'string' && json.data.startsWith('http') ? json.data : null;
    },
  };
}
