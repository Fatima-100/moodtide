#!/usr/bin/env node
// A37 "done when": similar tracks for a calm naat are calm and religious.
//   node scripts/similar-check.mjs                (picks a popular, low-energy naat)
//   node scripts/similar-check.mjs --id yt_xxx    (any song)
// Reads only. Run from moodtide-backend/server.
import 'dotenv/config';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, closePool } from '../src/db.js';
import { getFlags } from './lib/flags.js';

const f = getFlags();
try {
  let id = f.opt('id', '');
  if (!id) {
    const [naat] = await query(
      `SELECT s.song_id FROM songs s JOIN song_genres g ON g.song_id = s.song_id AND g.genre_id = 'gen_isl_naat'
       JOIN song_features x ON x.song_id = s.song_id
       WHERE s.is_active AND s.content_type = 'islamic' AND x.energy < 0.4 ORDER BY s.popularity DESC, s.song_id LIMIT 1`);
    if (!naat) throw new Error('no calm naat in this database');
    id = naat.song_id;
  }
  const seed = (await request(app).get(`/api/songs/${id}`)).body;
  const res = await request(app).get(`/api/songs/${id}/similar`);
  if (res.status !== 200) throw new Error(`similar returned ${res.status}`);
  const line = (s) => `${s.content_type.padEnd(8)} ${String(s.genre ?? '-').padEnd(26)} energy ${Number(s.energy).toFixed(2)}  ${s.artist} - ${s.title}`;
  console.log(`Engine: ${res.headers['x-similar-engine']}\n\nSong:    ${line(seed)}\n\nSimilar:`);
  for (const s of res.body) console.log(`  ${Number(s.distance).toFixed(4)}  ${line(s)}`);
  const religious = res.body.filter((s) => s.content_type === 'islamic').length;
  const calm = res.body.filter((s) => s.energy < 0.5).length;
  console.log(`\n${religious} of ${res.body.length} are religious, ${calm} of ${res.body.length} are calm (energy under 0.5).`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await closePool();
}
