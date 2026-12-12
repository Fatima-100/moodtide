// Run against a disposable, seeded stack only. Fixture changes are rolled back.
import { pool, closePool, toPositional } from '../src/db.js';
import { candidateSql } from '../src/candidates.js';

if (process.argv[2] !== '--fixture') throw Error('Pass --fixture on the isolated test database');
const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query(`
INSERT INTO songs(song_id,title,artist_id,duration_sec,popularity,language)
 SELECT 'benchmark_'||i,'fixture','dev_ar_1',180,i%100,'urdu' FROM generate_series(1,10000) i;
INSERT INTO song_genres SELECT 'benchmark_'||i,'gen_1' FROM generate_series(1,10000) i;
INSERT INTO song_features(song_id,energy,happiness,tempo,danceability,acousticness)
 SELECT 'benchmark_'||i,(i%100)*0.01,0.5,90,0.5,0.5 FROM generate_series(1,10000) i;
INSERT INTO ratings(rating_id,user_id,song_id,stars) SELECT 'bench_'||i,'usr_fatima','benchmark_'||i,1+i%5 FROM generate_series(1,1000) i;
ANALYZE songs;
ANALYZE ratings;
ANALYZE song_features;
ANALYZE song_genres;
`);
  const sql = toPositional('EXPLAIN (ANALYZE, BUFFERS) ' + candidateSql, {
    u:'usr_fatima', ct:'music', libOnly:false, excluded:[], states:[], target:0.32, mood:'calm',
  });
  const result = await client.query(sql);
  console.log(result.rows.map(row => row['QUERY PLAN']).join('\n'));
} finally {
  await client.query('ROLLBACK');
  client.release();
  await closePool();
}
