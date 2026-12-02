#!/usr/bin/env node
// =====================================================================
// MoodTide A13: import playable music from Audius (v1 API) into PostgreSQL.
//
// Location: moodtide-backend/server/scripts/import-audius.mjs
// Run from: moodtide-backend/server
//
//   node scripts/import-audius.mjs --dry-run                       (fetch + plan, saves nothing)
//   node scripts/import-audius.mjs                                 (about 150 tracks across genres)
//   node scripts/import-audius.mjs --genre Electronic --limit 40   (one genre only)
//   node scripts/import-audius.mjs --query "chill" --limit 30      (search endpoint)
//   node scripts/import-audius.mjs --dry-run --check-audio         (also probe resolved stream URLs)
//   node scripts/import-audius.mjs --fresh                         (ignore .audius-cache.json)
//
// .env: AUDIUS_API_KEY (optional for read-only calls, recommended) and DB_* / DATABASE_URL.
// Politeness: >= 160 ms delay between real API calls (under Audius 10 req/s limit), 7-day disk cache.
// Never downloads audio files; estimates features from mood, bpm, genre and tags (feature_source='tags').
// =====================================================================
import 'dotenv/config';
import { query, withTx, runScript } from './lib/db.js';
import { getFlags } from './lib/flags.js';
import { createCache } from './lib/cache.js';
import { loadCatalogIndex } from './lib/dedupe.js';
import { saveSong } from './lib/save.js';
import { lengthClass } from './lib/length.js';
import { checkAll } from './lib/linkcheck.js';
import { warn } from './lib/util.js';
import {
  DEFAULT_AUDIUS_GENRES,
  MIN_DELAY_MS,
  isPlayableAudiusTrack,
  buildAudiusRecord,
  createAudiusClient,
} from './lib/audius.js';

const { has, opt, int: intOpt, dryRun: DRY_RUN } = getFlags();

const LIMIT = intOpt('limit', 150, 1, 2000);
const ONLY_GENRE = String(opt('genre', '')).trim();
const SEARCH_QUERY = String(opt('query', '')).trim();
const TIME = ['week', 'month', 'year', 'allTime'].includes(opt('time', 'month')) ? opt('time', 'month') : 'month';
const MAX_PER_ARTIST = intOpt('max-per-artist', 4, 1, 50);
const MIN_SEC = intOpt('min-sec', 31, 31, 3600);
const MAX_SEC = intOpt('max-sec', 900, 60, 7200);
const MAX_REQUESTS = intOpt('max-requests', 300, 1, 2000);
const DELAY_MS = Math.max(MIN_DELAY_MS, intOpt('delay-ms', 160, MIN_DELAY_MS, 5000));
const FRESH = has('fresh');
const CHECK_AUDIO = has('check-audio');

const cache = createCache('.audius-cache.json', { days: 7 });

async function main() {
  const genres = ONLY_GENRE
    ? ONLY_GENRE.split(',').map((s) => s.trim()).filter(Boolean)
    : DEFAULT_AUDIUS_GENRES;

  console.log(`Audius importer (A13) — mode: ${DRY_RUN ? 'DRY RUN' : 'SAVE'}, limit: ${LIMIT}, delay: ${DELAY_MS}ms`);
  console.log(`  API key: ${process.env.AUDIUS_API_KEY ? 'present' : 'not set (using public read-only access)'}`);

  // 1) Read DB genres (for genre mapping + existing check)
  let dbGenres = [], dbOk = true;
  try {
    dbGenres = await query('SELECT genre_id, name FROM genres ORDER BY name');
    if (!dbGenres.length) throw new Error('genres table is empty');
  } catch (e) {
    dbOk = false;
    if (!DRY_RUN) { console.error(`Cannot read database: ${e.message}`); process.exitCode = 1; return; }
    warn(`database unavailable (${e.message}); showing unmapped plan.`);
  }

  const client = createAudiusClient({
    apiKey: process.env.AUDIUS_API_KEY || '',
    cache,
    fresh: FRESH,
    delayMs: DELAY_MS,
    maxRequests: MAX_REQUESTS,
  });

  // 2) Collect playable candidates from trending + search
  const quotaPerGenre = Math.max(10, Math.ceil(LIMIT / genres.length) + 5);
  const seenIds = new Set();
  const artistCount = new Map();
  const candidates = [];

  console.log('\n' + 'genre'.padEnd(16) + 'scanned  kept  gated/bad  length  dup  artist-cap');
  for (const genre of genres) {
    if (candidates.length >= LIMIT) break;
    const stat = { scanned: 0, kept: 0, bad: 0, length: 0, dup: 0, artistCap: 0 };
    const want = Math.min(quotaPerGenre, LIMIT - candidates.length);

    let batch = [];
    try {
      if (SEARCH_QUERY) {
        batch = await client.searchTracks({ query: SEARCH_QUERY, genre, limit: 50 });
      } else {
        batch = await client.getTrending({ genre, time: TIME, limit: 50 });
        if (batch.length < want) {
          const more = await client.searchTracks({ query: genre, genre, limit: 50 });
          batch = [...batch, ...more];
        }
      }
    } catch (e) {
      warn(`genre "${genre}": ${e.message}`);
      continue;
    }

    for (const t of batch) {
      if (stat.kept >= want || candidates.length >= LIMIT) break;
      stat.scanned++;
      const check = isPlayableAudiusTrack(t, { minSec: MIN_SEC, maxSec: MAX_SEC });
      if (!check.ok) {
        if (check.reason === 'length') stat.length++;
        else stat.bad++;
        continue;
      }
      const id = String(t.id);
      if (seenIds.has(id)) { stat.dup++; continue; }
      const artistKey = String(t.user.id || t.user.handle).toLowerCase();
      if ((artistCount.get(artistKey) || 0) >= MAX_PER_ARTIST) { stat.artistCap++; continue; }

      seenIds.add(id);
      artistCount.set(artistKey, (artistCount.get(artistKey) || 0) + 1);
      candidates.push({ track: t, rank: stat.kept });
      stat.kept++;
    }

    console.log(
      genre.padEnd(16)
      + String(stat.scanned).padStart(7)
      + String(stat.kept).padStart(6)
      + String(stat.bad).padStart(11)
      + String(stat.length).padStart(8)
      + String(stat.dup).padStart(5)
      + String(stat.artistCap).padStart(12),
    );
  }

  console.log(`\nPlayable candidates selected: ${candidates.length}`);
  if (!candidates.length) {
    console.error('No playable Audius tracks found.');
    process.exitCode = 1;
    return;
  }

  // 3) Resolve stream URLs via /tracks/{id}/stream?no_redirect=true
  // In --dry-run, resolve the first 10 (or all if --check-audio) to keep dry runs fast and polite.
  const resolveCount = DRY_RUN && !CHECK_AUDIO ? Math.min(10, candidates.length) : candidates.length;
  console.log(`Resolving stream URLs for ${resolveCount} track(s)...`);
  const records = [];
  let streamFailed = 0;

  for (let i = 0; i < candidates.length; i++) {
    const { track, rank } = candidates[i];
    let streamUrl = `https://api.audius.co/v1/tracks/${encodeURIComponent(track.id)}/stream`;
    if (i < resolveCount) {
      try {
        const resolved = await client.resolveStreamUrl(track.id);
        if (!resolved) { streamFailed++; continue; }
        streamUrl = resolved;
      } catch (e) {
        streamFailed++;
        if (streamFailed <= 5) warn(`stream ${track.id}: ${e.message}`);
        continue;
      }
    }
    records.push(buildAudiusRecord(track, streamUrl, dbGenres, rank));
  }

  console.log(`Audius API requests: ${client.stats.apiCalls} (cache hits: ${client.stats.cacheHits}, stream failures: ${streamFailed})`);
  console.log(`Tracks ready: ${records.length}`);
  const lenCounts = records.reduce((m, r) => { const k = lengthClass(r.durationSec); m[k] = (m[k] || 0) + 1; return m; }, {});
  console.log(`  by length: ${JSON.stringify(lenCounts)}`);
  console.log(`  artists:   ${new Set(records.map((r) => r.artist.externalId)).size}`);

  if (dbOk) {
    const existing = await query(
      `SELECT external_id FROM songs WHERE source = 'audius' AND external_id = ANY(@ids)`,
      { ids: records.map((r) => r.externalId) });
    console.log(`  already in DB: ${existing.length}  ->  new: ${records.length - existing.length}`);
  }

  if (CHECK_AUDIO && records.length) {
    console.log(`\nChecking ${records.length} stream URL(s)...`);
    const checked = await checkAll(records.map((r) => ({ id: r.externalId, url: r.audioUrl })), { concurrency: 4 });
    const ok = checked.filter((c) => c.state === 'ok').length;
    const dead = checked.filter((c) => c.state === 'dead').length;
    console.log(`  stream check: ok=${ok}, dead=${dead}, unverified=${checked.length - ok - dead}`);
  }

  if (DRY_RUN) {
    console.log('\nSample (first 10):');
    for (const r of records.slice(0, 10)) {
      console.log(`  [aud_${r.externalId}] ${r.attribution} — "${r.title}" (${r.durationSec}s) e=${r.features.energy} h=${r.features.happiness} t=${r.features.tempo}`);
    }
    console.log('\nDry run finished. Run again without --dry-run to save.');
    return;
  }

  // 4) Save in one transaction (shared saveSong -> idempotent, zero duplicates on rerun)
  const result = await withTx(async (tx) => {
    const index = await loadCatalogIndex(tx);
    const counts = { inserted: 0, updated: 0, duplicate: 0, skipped: 0, tags: 0 };
    for (const rec of records) {
      const out = await saveSong(tx, index, rec);
      counts[out.action] = (counts[out.action] || 0) + 1;
      if (out.songId && (out.action === 'inserted' || out.action === 'updated')) {
        for (const tag of rec.tags) {
          await query(
            `INSERT INTO song_tags (song_id, tag, weight, source)
             VALUES (@s, @t, 40, 'audius') ON CONFLICT DO NOTHING`,
            { s: out.songId, t: tag }, tx);
          counts.tags++;
        }
      }
    }
    return counts;
  });

  console.log(`\nSaved ${result.inserted} new tracks, updated ${result.updated} existing`
    + (result.duplicate ? `, skipped ${result.duplicate} duplicates` : '')
    + ` (${result.tags} tag rows processed).`);
}

runScript(main);
