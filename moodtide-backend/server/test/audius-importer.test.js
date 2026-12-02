/* A13: unit tests for the Audius importer (scripts/lib/audius.js) using fake API responses.
   Location: moodtide-backend/server/test/audius-importer.test.js */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isPlayableAudiusTrack,
  normalizeAudiusTags,
  estimateAudiusFeatures,
  pickAudiusGenres,
  buildAudiusRecord,
  createAudiusClient,
} from '../scripts/lib/audius.js';

const SAMPLE_TRACK = {
  id: 'D7KyD',
  title: 'Midnight Drive',
  duration: 215,
  genre: 'Electronic',
  mood: 'Energizing',
  tags: 'synth,night,Upbeat,electronic',
  bpm: 124,
  permalink: '/djnova/midnight-drive',
  release_date: '2025-04-12T00:00:00Z',
  artwork: { '150x150': 'https://cdn.audius.test/150.jpg', '480x480': 'https://cdn.audius.test/480.jpg' },
  is_streamable: true,
  is_stream_gated: false,
  is_unlisted: false,
  is_available: true,
  user: { id: 'u99', handle: 'djnova', name: 'DJ Nova' },
};

const DB_GENRES = [
  { genre_id: 'gen_1', name: 'Deep Melodic Techno' },
  { genre_id: 'gen_2', name: 'Lo-Fi Chillhop' },
  { genre_id: 'gen_3', name: 'Hip-Hop' },
  { genre_id: 'gen_4', name: 'Qawwali' },
  { genre_id: 'gen_5', name: 'Indie Folk & Acoustic' },
];

describe('A13 Audius importer helpers', () => {
  test('isPlayableAudiusTrack keeps valid tracks and drops gated, unlisted, unavailable, and <= 30s tracks', () => {
    assert.equal(isPlayableAudiusTrack(SAMPLE_TRACK).ok, true);
    assert.equal(isPlayableAudiusTrack({ ...SAMPLE_TRACK, is_stream_gated: true }).reason, 'gated');
    assert.equal(isPlayableAudiusTrack({ ...SAMPLE_TRACK, is_unlisted: true }).reason, 'unlisted');
    assert.equal(isPlayableAudiusTrack({ ...SAMPLE_TRACK, is_available: false }).reason, 'unavailable');
    assert.equal(isPlayableAudiusTrack({ ...SAMPLE_TRACK, is_streamable: false }).reason, 'unstreamable');
    assert.equal(isPlayableAudiusTrack({ ...SAMPLE_TRACK, duration: 30 }).reason, 'length');
    assert.equal(isPlayableAudiusTrack({ ...SAMPLE_TRACK, duration: 31 }).ok, true);
  });

  test('estimateAudiusFeatures uses bpm, mood, genre, and tags within valid bounds', () => {
    const f = estimateAudiusFeatures(SAMPLE_TRACK);
    assert.equal(f.tempo, 124); // real BPM preserved
    assert.ok(f.energy >= 0 && f.energy <= 1);
    assert.ok(f.happiness >= 0 && f.happiness <= 1);
    assert.ok(f.danceability >= 0 && f.danceability <= 1);
    assert.ok(f.acousticness >= 0 && f.acousticness <= 1);

    const calmTrack = { ...SAMPLE_TRACK, id: 'calm1', genre: 'Ambient', mood: 'Peaceful', tags: 'sleep,calm', bpm: null };
    const fc = estimateAudiusFeatures(calmTrack);
    assert.ok(fc.energy < f.energy, `expected calm energy (${fc.energy}) < energetic (${f.energy})`);
  });

  test('buildAudiusRecord formats source, license, attribution, sourceUrl, and tags correctly', () => {
    const rec = buildAudiusRecord(SAMPLE_TRACK, 'https://node.audius.test/stream.mp3', DB_GENRES, 0);
    assert.equal(rec.source, 'audius');
    assert.equal(rec.externalId, 'D7KyD');
    assert.equal(rec.license, 'audius-platform');
    assert.equal(rec.attribution, 'DJ Nova (@djnova) on Audius');
    assert.equal(rec.sourceUrl, 'https://audius.co/djnova/midnight-drive');
    assert.equal(rec.audioUrl, 'https://node.audius.test/stream.mp3');
    assert.equal(rec.album.cover, 'https://cdn.audius.test/480.jpg');
    assert.equal(rec.featureSource, 'tags');
    assert.equal(rec.year, 2025);
    assert.deepEqual(rec.genreIds, ['gen_1']);
    assert.ok(rec.tags.includes('energizing'));
    assert.ok(rec.tags.includes('synth'));
    assert.ok(!pickAudiusGenres('Electronic', ['synth'], DB_GENRES).includes('gen_4')); // never maps to Qawwali
    assert.deepEqual(normalizeAudiusTags(' #Chill, chill , Lo-Fi ', 'Peaceful'), ['chill', 'lo-fi', 'peaceful']);
  });

  test('createAudiusClient sends x-api-key, caches trending/search, and resolves stream URLs', async () => {
    const calls = [];
    const fakeFetch = async (url, opts) => {
      calls.push({ url, headers: opts.headers });
      if (url.includes('/stream')) {
        return { ok: true, status: 200, json: async () => ({ data: 'https://cn.audius.test/mp3/D7KyD' }) };
      }
      return { ok: true, status: 200, json: async () => ({ data: [SAMPLE_TRACK] }) };
    };

    const mem = new Map();
    const fakeCache = { get: (k) => mem.get(k), set: (k, v) => mem.set(k, v) };
    const client = createAudiusClient({
      apiKey: 'secret-key-123',
      baseUrl: 'https://api.audius.test/v1',
      cache: fakeCache,
      delayMs: 0,
      fetchImpl: fakeFetch,
    });

    const first = await client.getTrending({ genre: 'Electronic', limit: 10 });
    const second = await client.getTrending({ genre: 'Electronic', limit: 10 }); // cache hit
    assert.equal(first.length, 1);
    assert.equal(second.length, 1);
    assert.equal(client.stats.apiCalls, 1);
    assert.equal(client.stats.cacheHits, 1);
    assert.equal(calls[0].headers['x-api-key'], 'secret-key-123');
    // API key must never appear in cache keys
    for (const k of mem.keys()) assert.ok(!k.includes('secret-key-123'));

    const stream = await client.resolveStreamUrl('D7KyD');
    assert.equal(stream, 'https://cn.audius.test/mp3/D7KyD');
    assert.ok(calls[1].url.includes('/tracks/D7KyD/stream?no_redirect=true'));
  });
});
