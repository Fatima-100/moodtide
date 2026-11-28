/* A37: embeddings and nearest-neighbour similarity. Skipped on a database without pgvector.
   Temporary songs are deleted afterwards. */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, closePool } from '../src/db.js';

delete process.env.SIMILAR_ENGINE;
const [{ ok }] = await query("SELECT to_regclass('public.song_embeddings') IS NOT NULL AS ok");

const run = `${Date.now()}`;
const artist = `a37a_${run}`;
const id = (n) => `a37_${n}_${run}`;

async function addSong(name, { type = 'islamic', features = [0.2, 0.5, 80, 0.15, 0.8], active = true } = {}) {
  await query(`INSERT INTO songs (song_id, artist_id, title, duration_sec, source, content_type, region, is_active)
    VALUES (@id, @a, @id, 200, 'demo', @t, 'pakistani', @on)`, { id: id(name), a: artist, t: type, on: active });
  if (features) {
    const [e, h, tempo, d, ac] = features;
    await query(`INSERT INTO song_features (song_id, energy, happiness, tempo, danceability, acousticness)
      VALUES (@id, @e, @h, @tempo, @d, @ac)`, { id: id(name), e, h, tempo, d, ac });
  }
}
const vector = async (name) => (await query('SELECT embedding::text AS v FROM song_embeddings WHERE song_id = @id', { id: id(name) }))
  .map((r) => JSON.parse(r.v))[0];

describe('A37 embeddings', { skip: ok ? false : 'pgvector is not installed' }, () => {
  before(async () => {
    await query("INSERT INTO artists (artist_id, name, source) VALUES (@a, 'A37 Artist', 'demo')", { a: artist });
    await addSong('seed');
    await addSong('twin');
    await addSong('loud', { features: [0.95, 0.9, 170, 0.9, 0.05] });
    await addSong('music', { type: 'music' });
    await addSong('hidden', { active: false });
    await addSong('bare', { features: null });
  });
  after(async () => {
    await query('DELETE FROM artists WHERE artist_id = @a', { a: artist });
    await closePool();
  });

  test('a song with features gets 12 numbers, one without gets none', async () => {
    const v = await vector('seed');
    assert.equal(v.length, 12);
    assert.deepEqual(v.slice(5), [0, 0, 0, 0, 0, 0.25, 0.25]);
    assert.ok(Math.abs(v[0] - -0.6) < 1e-6);
    assert.equal(await vector('bare'), undefined);
  });

  test('changed features and tags refresh the vector', async () => {
    await query('UPDATE song_features SET energy = 0.75 WHERE song_id = @id', { id: id('loud') });
    assert.ok(Math.abs((await vector('loud'))[0] - 0.5) < 1e-6);
    const [calm] = await query("SELECT tag FROM tag_mood_map WHERE mood = 'calm' ORDER BY weight DESC, tag LIMIT 1");
    await query('INSERT INTO song_tags (song_id, tag, weight) VALUES (@id, @tag, 100)', { id: id('loud'), tag: calm.tag });
    assert.equal((await vector('loud')).slice(5, 10).filter((x) => x === 0.5).length, 1);
    await query('DELETE FROM song_tags WHERE song_id = @id', { id: id('loud') });
    assert.deepEqual((await vector('loud')).slice(5, 10), [0, 0, 0, 0, 0]);
  });

  test('data loaded with an empty search_path (pg_dump files) still works', async () => {
    await query(`DO $$ BEGIN
      PERFORM set_config('search_path', '', true);
      UPDATE public.song_features SET happiness = happiness WHERE song_id = '${id('seed')}';
    END $$`);
    assert.equal((await vector('seed')).length, 12);
  });

  test('similar uses pgvector: nearest first, same section, no hidden songs or the song itself', async () => {
    const res = await request(app).get(`/api/songs/${id('seed')}/similar?limit=20`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.headers['x-similar-engine'], 'pgvector');
    const ids = res.body.map((s) => s.song_id);
    assert.equal(ids[0], id('twin'));
    assert.equal(res.body[0].distance, 0);
    assert.equal(res.body[0].similarity, 1);
    assert.ok(res.body.every((s) => s.content_type === 'islamic' && Array.isArray(s.shared_tags) && typeof s.same_genre === 'boolean'));
    for (const n of ['seed', 'hidden', 'music', 'bare']) assert.ok(!ids.includes(id(n)), `${n} should not be listed`);
    for (let i = 1; i < res.body.length; i++) assert.ok(res.body[i - 1].distance <= res.body[i].distance);
    assert.equal((await request(app).get(`/api/songs/${id('seed')}/similar?limit=1`)).body.length, 1);
  });

  test('a song without features still gives an empty list', async () => {
    const res = await request(app).get(`/api/songs/${id('bare')}/similar`);
    assert.deepEqual(res.body, []);
  });
});
if (!ok) after(closePool);
