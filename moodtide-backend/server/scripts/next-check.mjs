// A40 check on your own catalog: shows the next picks before and after two skips of fast songs.
// Everything happens in one transaction that is rolled back, so nothing is saved.
//   node scripts/next-check.mjs
import { query, withTx, closePool } from '../src/db.js';
import { insertEvents, parseEvents } from '../src/events.js';
import { recordPlay } from '../src/engine.js';
import { generateNext } from '../src/next.js';

const rollback = new Error('rollback');
try {
  await withTx(async (tx) => {
    const user = `a40check_${Date.now()}`;
    await query(`INSERT INTO users (user_id, role_id, username, email, password_hash, experiment_group)
                 VALUES (@u, 'rol_2', 'A40 check', @u || chr(64) || 'example.com', 'x', 'B')`, { u: user }, tx);
    await query("INSERT INTO mood_scores (score_id, user_id, detected_mood, mood_score, time_of_day) VALUES (@s, @u, 'energetic', 80, 'morning')",
      { s: `${user}_ms`, u: user }, tx);
    const show = async (title, sessionId, after) => {
      const { batchId, rule } = await generateNext(user, { sessionId, after }, tx);
      const rows = await query(
        `SELECT s.title, ar.name AS artist, f.energy, f.tempo, sg.is_exploration FROM suggestions sg
         JOIN songs s ON s.song_id = sg.song_id JOIN artists ar ON ar.artist_id = s.artist_id
         JOIN song_features f ON f.song_id = s.song_id WHERE sg.batch_id = @b ORDER BY sg.rank_position`, { b: batchId }, tx);
      console.log(`\n${title}  (rule ${rule ? 'ON' : 'off'})`);
      for (const r of rows) console.log(`  energy ${r.energy.toFixed(2)}  tempo ${String(r.tempo).padStart(3)}  ${r.is_exploration ? 'explore ' : '        '}${r.artist} - ${r.title}`.slice(0, 110));
      const avg = (k) => rows.reduce((a, r) => a + r[k], 0) / rows.length;
      console.log(`  average energy ${avg('energy').toFixed(2)}, average tempo ${Math.round(avg('tempo'))}`);
    };
    await show('Energetic user, nothing skipped', 'check-1', null);
    const fast = await query(
      `SELECT s.song_id, s.title, f.energy, f.tempo FROM songs s JOIN song_features f ON f.song_id = s.song_id
       WHERE s.is_active AND s.content_type = 'music' ORDER BY f.energy DESC, f.tempo DESC, s.song_id LIMIT 2`, {}, tx);
    if (fast.length < 2) throw new Error('Need at least 2 songs with features');
    console.log('\nSkipped:');
    for (const f of fast) console.log(`  energy ${f.energy.toFixed(2)}  tempo ${f.tempo}  ${f.title}`.slice(0, 110));
    await insertEvents(user, parseEvents({ session_id: 'check-2', events: fast.map((f) => ({ event_type: 'skip', song_id: f.song_id })) }), tx);
    for (const f of fast) await recordPlay(tx, user, { songId: f.song_id, listenedSec: 4 });   // as the app does
    await show('After the two skips', 'check-2', fast[1].song_id);
    throw rollback;
  });
} catch (e) {
  if (e !== rollback) { console.error(e.message); process.exitCode = 1; }
} finally {
  await closePool();
}
