/* U12: Mood-aware search matching tests.
   Location: moodtide-backend/server/test/u12-mood-search.test.js */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { closePool } from '../src/db.js';
import { matchMoodQuery } from '../src/routes.js';

after(closePool);

describe('U12 Mood search matching', () => {
  test('matchMoodQuery maps English, Roman Urdu, and synonym mood words to audio predicates', () => {
    assert.equal(matchMoodQuery('calm')?.key, 'calm');
    assert.equal(matchMoodQuery('sukoon')?.key, 'calm');
    assert.equal(matchMoodQuery('happy upbeat')?.key, 'happy');
    assert.equal(matchMoodQuery('sad heartbreak')?.key, 'sad');
    assert.equal(matchMoodQuery('workout gym')?.key, 'energetic');
    assert.equal(matchMoodQuery('stressed')?.key, 'stressed');
    assert.equal(matchMoodQuery('Atif Aslam'), null);
  });

  test('GET /api/songs?q=calm and /api/songs/smart-search?q=energetic return matching tracks', async () => {
    const calmRes = await request(app).get('/api/songs?q=calm&limit=10');
    assert.equal(calmRes.status, 200);
    assert.ok(Array.isArray(calmRes.body) && calmRes.body.length > 0, 'expected calm mood search results');

    const energyRes = await request(app).get('/api/songs/smart-search?q=energetic&limit=10');
    assert.equal(energyRes.status, 200);
    assert.ok(Array.isArray(energyRes.body.songs) && energyRes.body.songs.length > 0, 'expected energetic smart-search results');
  });
});
