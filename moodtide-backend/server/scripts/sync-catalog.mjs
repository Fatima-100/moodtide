#!/usr/bin/env node
// =====================================================================
// MoodTide Automated Catalog Sync Pipeline (Free Sources: Audius + Jamendo)
//
// Usage:
//   node scripts/sync-catalog.mjs                 (sync up to 40 new songs)
//   node scripts/sync-catalog.mjs --limit=60      (custom cap)
//   node scripts/sync-catalog.mjs --dry-run       (preview without writing)
//
// Audius works 100% keyless via its public discovery API.
// Jamendo runs automatically when JAMENDO_CLIENT_ID is configured.
// =====================================================================
import 'dotenv/config';
import { query, withTx, closePool } from '../src/db.js';
import {
  AUDIUS_API_BASE,
  DEFAULT_AUDIUS_GENRES,
  buildAudiusRecord,
  createAudiusClient,
  isPlayableAudiusTrack,
} from './lib/audius.js';
import { loadCatalogIndex } from './lib/dedupe.js';
import { saveSong } from './lib/save.js';

function parseArgs(argv) {
  let limit = 40;
  let dryRun = false;
  let sources = ['audius', 'jamendo'];
  for (const arg of argv) {
    if (arg === '--dry-run') dryRun = true;
    else if (arg.startsWith('--limit=')) limit = Math.max(1, Math.min(200, Number(arg.split('=')[1]) || 40));
    else if (arg.startsWith('--sources=')) {
      sources = arg.split('=')[1].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    }
  }
  return { limit, dryRun, sources };
}

export function buildJamendoRecord(track, dbGenres) {
  const title = String(track.name || '').trim();
  const artistName = String(track.artist_name || '').trim();
  const durationSec = Math.round(Number(track.duration || 0));
  if (!track.id || !title || !artistName || durationSec < 31 || !track.audio) return null;
  const rawTags = [
    ...(track.musicinfo?.tags?.genres || []),
    ...(track.musicinfo?.tags?.vartags || []),
  ].map((t) => String(t).toLowerCase());
  const genreIds = dbGenres
    .filter((g) => rawTags.some((t) => g.name.toLowerCase().includes(t) || t.includes(g.name.toLowerCase())))
    .slice(0, 2)
    .map((g) => g.genre_id);
  const year = /^\d{4}/.test(String(track.releasedate || '')) ? Number(String(track.releasedate).slice(0, 4)) : null;
  return {
    source: 'jamendo',
    externalId: String(track.id),
    title,
    durationSec,
    year,
    artist: { name: artistName, externalId: String(track.artist_id || artistName) },
    album: { title: track.album_name || title, externalId: String(track.album_id || track.id), cover: track.album_image || track.image || null },
    audioUrl: track.audio,
    popularity: 60,
    contentType: 'music',
    region: 'international',
    license: track.license_ccurl || 'CC BY',
    attribution: `${artistName} on Jamendo`,
    sourceUrl: track.shareurl || `https://www.jamendo.com/track/${track.id}`,
    externalUrl: track.shareurl || `https://www.jamendo.com/track/${track.id}`,
    features: { energy: 0.55, happiness: 0.55, tempo: 108, danceability: 0.58, acousticness: 0.35 },
    featureSource: 'tags',
    genreIds: genreIds.length ? genreIds : (dbGenres[0] ? [dbGenres[0].genre_id] : []),
  };
}

export async function syncAudius({ limit, dryRun, dbGenres, index, fetchImpl = fetch }) {
  const client = createAudiusClient({ delayMs: 160, maxRequests: 30, fetchImpl });
  const counts = { fetched: 0, inserted: 0, updated: 0, duplicate: 0, skipped: 0 };
  const genres = DEFAULT_AUDIUS_GENRES.slice(0, 6);
  const perGenre = Math.max(5, Math.ceil((limit * 1.5) / genres.length));

  const candidates = [];
  const seenIds = new Set();
  for (const genre of genres) {
    try {
      const tracks = await client.getTrending({ genre, time: 'week', limit: perGenre });
      for (const t of tracks) {
        if (!t?.id || seenIds.has(String(t.id))) continue;
        seenIds.add(String(t.id));
        if (!isPlayableAudiusTrack(t).ok) continue;
        candidates.push(t);
      }
    } catch (err) {
      console.warn(`[sync-catalog] Audius genre "${genre}" failed: ${err.message}`);
    }
  }
  counts.fetched = candidates.length;

  for (let i = 0; i < candidates.length && counts.inserted < limit; i++) {
    const t = candidates[i];
    const streamUrl = `${AUDIUS_API_BASE}/tracks/${encodeURIComponent(t.id)}/stream`;
    const rec = buildAudiusRecord(t, streamUrl, dbGenres, i);
    if (dryRun) {
      const known = index.findBySource('audius', rec.externalId) || index.findByName(rec.artist.name, rec.title);
      if (known) counts.duplicate++;
      else counts.inserted++;
      continue;
    }
    const r = await withTx((tx) => saveSong(tx, index, rec));
    counts[r.action] = (counts[r.action] || 0) + 1;
  }
  return counts;
}

export async function syncJamendo({ limit, dryRun, dbGenres, index, fetchImpl = fetch }) {
  const clientId = String(process.env.JAMENDO_CLIENT_ID || '').trim();
  if (!clientId) return { skipped_source: 'JAMENDO_CLIENT_ID not set', inserted: 0 };
  const counts = { fetched: 0, inserted: 0, updated: 0, duplicate: 0, skipped: 0 };
  const url = `https://api.jamendo.com/v3.0/tracks/?client_id=${encodeURIComponent(clientId)}&format=json&limit=${Math.min(100, limit * 2)}&order=popularity_week&include=musicinfo&audioformat=mp32`;
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Jamendo HTTP ${res.status}`);
  const data = await res.json();
  const tracks = Array.isArray(data?.results) ? data.results : [];
  counts.fetched = tracks.length;

  for (const t of tracks) {
    if (counts.inserted >= limit) break;
    const rec = buildJamendoRecord(t, dbGenres);
    if (!rec) { counts.skipped++; continue; }
    if (dryRun) {
      const known = index.findBySource('jamendo', rec.externalId) || index.findByName(rec.artist.name, rec.title);
      if (known) counts.duplicate++;
      else counts.inserted++;
      continue;
    }
    const r = await withTx((tx) => saveSong(tx, index, rec));
    counts[r.action] = (counts[r.action] || 0) + 1;
  }
  return counts;
}

async function main() {
  const { limit, dryRun, sources } = parseArgs(process.argv.slice(2));
  const dbGenres = await query(`SELECT genre_id, name FROM genres WHERE LEFT(genre_id, 8) <> 'gen_isl_' ORDER BY name`);
  const index = await loadCatalogIndex();

  const report = {
    started_at: new Date().toISOString(),
    dry_run: dryRun,
    limit,
    sources: {},
  };

  if (sources.includes('audius')) {
    report.sources.audius = await syncAudius({ limit, dryRun, dbGenres, index });
  }
  if (sources.includes('jamendo')) {
    report.sources.jamendo = await syncJamendo({ limit: Math.ceil(limit / 2), dryRun, dbGenres, index });
  }

  if (!dryRun) {
    // Backfill language column for newly added international tracks so language filtering works immediately
    const hasLangCol = (await query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'songs' AND column_name = 'language'`
    )).length > 0;
    if (hasLangCol) {
      await query(`UPDATE songs SET language = 'english' WHERE language IS NULL AND region = 'international'`);
    }
  }

  const [{ total }] = await query(`SELECT count(*)::int AS total FROM songs WHERE is_active = true`);
  report.total_active_songs = total;
  report.finished_at = new Date().toISOString();
  console.log(JSON.stringify(report, null, 2));
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('sync-catalog.mjs')) {
  main()
    .catch((err) => {
      console.error('[sync-catalog] fatal:', err);
      process.exitCode = 1;
    })
    .finally(() => closePool());
}
