/* Automated Catalog Sync & On-Demand Auto-Import unit tests (zero DB or live network needed). */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildJamendoRecord, syncAudius } from '../scripts/sync-catalog.mjs';
import { autoImportFromAudius, clearAutoImportCooldown } from '../src/auto-import.js';
import { fuzzySongScore } from '../src/fuzzy-search.js';

const MOCK_GENRES = [
  { genre_id: 'gen_lofi', name: 'Lo-Fi Chillhop' },
  { genre_id: 'gen_pop', name: 'Pop' },
  { genre_id: 'gen_electronic', name: 'Electronic' },
];

describe('Automated catalog sync pipeline (Audius & Jamendo)', () => {
  test('buildJamendoRecord maps valid CC tracks and rejects short or unplayable tracks', () => {
    const valid = buildJamendoRecord({
      id: '99123',
      name: 'Sunset Lo-Fi',
      artist_name: 'Chill Beats',
      artist_id: 'art_9',
      album_name: 'Evening',
      album_id: 'alb_9',
      duration: 185,
      releasedate: '2025-04-12',
      audio: 'https://mp3d.jamendo.com/track/99123.mp3',
      shareurl: 'https://www.jamendo.com/track/99123',
      musicinfo: { tags: { genres: ['pop'], vartags: ['chill'] } },
    }, MOCK_GENRES);
    assert.equal(valid.source, 'jamendo');
    assert.equal(valid.externalId, '99123');
    assert.equal(valid.year, 2025);
    assert.deepEqual(valid.genreIds, ['gen_lofi', 'gen_pop']);

    assert.equal(buildJamendoRecord({ id: '1', name: 'Too Short', artist_name: 'X', duration: 15, audio: 'https://x' }, MOCK_GENRES), null);
    assert.equal(buildJamendoRecord({ id: '2', name: 'No Audio', artist_name: 'X', duration: 180 }, MOCK_GENRES), null);
  });

  test('syncAudius dry-run fetches, filters unplayable tracks, and deduplicates', async () => {
    const mockIndex = {
      findBySource: (src, id) => (src === 'audius' && id === 'existing_1' ? { song_id: 'aud_existing_1' } : null),
      findByName: () => null,
    };
    const fakeFetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          { id: 'new_1', title: 'Midnight Drift', duration: 210, genre: 'Electronic', mood: 'Peaceful', is_streamable: true, user: { id: 'u1', handle: 'drift', name: 'Drift' } },
          { id: 'existing_1', title: 'Already Here', duration: 190, genre: 'Pop', is_streamable: true, user: { id: 'u2', handle: 'pop', name: 'Pop' } },
          { id: 'gated_1', title: 'Paywalled', duration: 200, genre: 'Pop', is_stream_gated: true, user: { id: 'u3', handle: 'pay', name: 'Pay' } },
        ],
      }),
    });

    const counts = await syncAudius({ limit: 5, dryRun: true, dbGenres: MOCK_GENRES, index: mockIndex, fetchImpl: fakeFetch });
    assert.equal(counts.fetched, 2); // gated_1 filtered out
    assert.equal(counts.inserted, 1); // new_1 would be inserted
    assert.equal(counts.duplicate, 1); // existing_1 deduplicated
  });

  test('autoImportFromAudius respects short queries, cooldowns, and graceful network failure', async () => {
    clearAutoImportCooldown();
    assert.equal((await autoImportFromAudius('ab', { userId: 'u_test' })).skipped, 'query_length');

    let fetchCalls = 0;
    const failingFetch = async () => {
      fetchCalls++;
      throw new Error('offline');
    };
    const r1 = await autoImportFromAudius('ambient rain', { userId: 'u_test', fetchImpl: failingFetch });
    assert.equal(r1.imported, 0);
    assert.equal(r1.skipped, 'network_error');
    assert.equal(fetchCalls, 1);

    // Second identical search within cooldown skips network call
    const r2 = await autoImportFromAudius('ambient rain', { userId: 'u_test', fetchImpl: failingFetch });
    assert.equal(r2.skipped, 'cooldown');
    assert.equal(fetchCalls, 1);
  });

  test('fuzzySongScore handles spelling mismatches and phonetic variants', () => {
    assert.ok(fuzzySongScore('excusess', 'Excuses', 'AP Dhillon') >= 0.9);
    assert.ok(fuzzySongScore('ap dhilon', 'Excuses', 'AP Dhillon') >= 0.85);
    assert.ok(fuzzySongScore('atf aslm', 'Tera Hone Laga Hoon', 'Atif Aslam') >= 0.7);
    assert.ok(fuzzySongScore('kesrya', 'Kesariya', 'Arijit Singh') >= 0.7);
    assert.equal(fuzzySongScore('completely unrelated', 'Excuses', 'AP Dhillon'), 0);
  });
});
