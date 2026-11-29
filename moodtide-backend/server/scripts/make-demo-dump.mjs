#!/usr/bin/env node
// A48: makes db/demo.dump (catalog + demo accounts) and moodtide-demo.zip, the package for another computer.
// From the project folder, with Docker running and the development database started:
//   node moodtide-backend/server/scripts/make-demo-dump.mjs
// It builds a TEMPORARY database from db/init, copies ONLY the music catalog from your local database (no accounts,
// no history), creates the demo accounts through the API, dumps it and removes the temporary database.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const server = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(server, '../..');
process.chdir(server);                       // so .env is read from the server folder
const CONTAINER = process.env.DB_CONTAINER || 'moodtide-db';
const BUILD = 'moodtide_demo_build';
export const DEMO_PASSWORD = 'moodtide-demo'; // public on purpose: these accounts exist only in the local demo
const CATALOG = ['artists', 'albums', 'genres', 'songs', 'song_genres', 'song_features', 'song_tags', 'chart_tracks'];

const fail = (message) => { console.error(`\nSTOPPED: ${message}`); process.exit(1); };
const run = (cmd, args, options = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024, ...options });
  if (r.status !== 0) fail(`${cmd} ${args.slice(0, 4).join(' ')} ...\n${r.stderr || r.error?.message}`);
  return r.stdout;
};

await import('dotenv/config');
const host = process.env.DB_SERVER || 'localhost';
if (!['localhost', '127.0.0.1'].includes(host)) fail('DB_SERVER must be localhost: this script only works with your local database.');
const user = process.env.DB_USER, source = process.env.DB_NAME || 'moodtide';
if (!user || !process.env.DB_PASSWORD) fail('DB_USER and DB_PASSWORD must be set in moodtide-backend/server/.env');
process.env.DATABASE_URL = '';               // empty (not unset), so .env cannot point the demo at a hosted database
Object.assign(process.env, { DB_NAME: BUILD, DB_SSL: 'false', NODE_ENV: 'test', LOG_REQUESTS: 'false', BETA_INVITE_REQUIRED: 'false' });
process.env.JWT_SECRET ||= 'x'.repeat(48);

const psql = (db, args, options) => run('docker', ['exec', '-i', CONTAINER, 'psql', '-U', user, '-d', db, '-q', '-v', 'ON_ERROR_STOP=1', ...args], options);
const dropBuild = () => psql('postgres', ['-c', `DROP DATABASE IF EXISTS ${BUILD} WITH (FORCE)`]);

console.log('1/5 Creating a temporary database from db/init ...');
dropBuild();
psql('postgres', ['-c', `CREATE DATABASE ${BUILD}`]);
for (const file of readdirSync(path.join(root, 'db/init')).filter((f) => f.endsWith('.sql')).sort())
  psql(BUILD, [], { input: readFileSync(path.join(root, 'db/init', file)) });

console.log(`2/5 Copying the music catalog from "${source}" ...`);
// the seed's own accounts and audit rows are not wanted in the demo
psql(BUILD, ['-c', 'DELETE FROM audit_log', '-c', 'DELETE FROM users']);
const catalog = run('docker', ['exec', CONTAINER, 'pg_dump', '-U', user, '-d', source, '--data-only', '--column-inserts',
  '--rows-per-insert=500', '--on-conflict-do-nothing', ...CATALOG.flatMap((t) => ['-t', `public.${t}`])]);
psql(BUILD, [], { input: catalog });
// creator uploads point at private storage; the little dev_ test songs only stay when there is nothing else
psql(BUILD, ['-c', "DELETE FROM songs WHERE source = 'creator'",
  '-c', "DELETE FROM songs WHERE song_id LIKE 'dev\\_%' AND EXISTS (SELECT 1 FROM songs WHERE song_id NOT LIKE 'dev\\_%')",
  '-c', "DELETE FROM artists a WHERE a.artist_id LIKE 'dev\\_%' AND NOT EXISTS (SELECT 1 FROM songs s WHERE s.artist_id = a.artist_id)"]);

console.log('3/5 Creating the demo accounts and a little history ...');
const { app } = await import('../src/app.js');
const { query, closePool } = await import('../src/db.js');
const web = app.listen(0, '127.0.0.1');
await new Promise((ok) => web.once('listening', ok));
const call = async (token, method, url, body) => {
  const res = await fetch(`http://127.0.0.1:${web.address().port}/api${url}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${json.error}`);
  return json;
};
let summary;
try {
  const make = async (username, email) => (await call(null, 'POST', '/auth/register', { username, email, password: DEMO_PASSWORD, tz: 'Asia/Karachi' })).token;
  await make('Demo Admin', 'admin.demo@example.com');
  await query("UPDATE users SET role_id = 'rol_1' WHERE email = @e", { e: 'admin.demo@example.com' });
  const listeners = [
    { token: await make('Demo Free', 'free.demo@example.com'), moods: ['sad', 'calm'] },
    { token: await make('Demo Premium', 'premium.demo@example.com'), moods: ['happy', 'energetic'] },
  ];
  await call(listeners[1].token, 'POST', '/billing/checkout', { plan_id: 'plan_premium', card_number: '4242 4242 4242 4242', expiry: '12/35', cvc: '123' });
  for (const { token, moods } of listeners) {
    await call(token, 'POST', '/onboarding', { languages: ['urdu', 'english'], listening_times: ['evening'] });
    let songs = [];
    for (const mood of moods) {
      await call(token, 'POST', '/checkins', { mood, energy: 3 });
      songs = (await call(token, 'GET', '/suggestions')).suggestions;
      for (const s of songs.slice(0, 4)) await call(token, 'POST', '/plays', { songId: s.song_id, completed: true, listenedSec: 180, source: 'suggestion', suggestionId: s.suggestion_id });
    }
    if (songs.length < 5) throw new Error('fewer than 5 suggestions: is the catalog in your local database?');
    for (const s of songs.slice(0, 3)) await call(token, 'POST', '/ratings', { songId: s.song_id, stars: 5 });
    const { playlist_id } = await call(token, 'POST', '/playlists', { name: 'My favourites' });
    for (const s of songs.slice(0, 5)) await call(token, 'POST', `/playlists/${playlist_id}/songs`, { songId: s.song_id });
  }
  // the demo starts with unused daily limits and nobody logged in
  await query('DELETE FROM usage_counters');
  await query('DELETE FROM auth_sessions');
  [summary] = await query(`SELECT (SELECT count(*) FROM songs WHERE is_active) AS songs, (SELECT count(*) FROM users) AS users,
    (SELECT count(*) FROM listening_history) AS plays, (SELECT count(*) FROM users WHERE email NOT LIKE '%.demo' || chr(64) || 'example.com') AS strangers`);
} catch (e) {
  web.close(); await closePool(); dropBuild();
  fail(e.message);
}
web.close(); await closePool();
if (summary.users !== 3 || summary.strangers !== 0) { dropBuild(); fail('unexpected accounts in the demo database'); }

console.log('4/5 Writing db/demo.dump ...');
run('docker', ['exec', CONTAINER, 'pg_dump', '-U', user, '-d', BUILD, '-Fc', '--no-owner', '--no-privileges', '-f', '/tmp/demo.dump']);
run('docker', ['cp', `${CONTAINER}:/tmp/demo.dump`, path.join(root, 'db/demo.dump')]);
spawnSync('docker', ['exec', CONTAINER, 'rm', '-f', '/tmp/demo.dump']); // tidying up only
dropBuild();

console.log('5/5 Packing moodtide-demo.zip (the last commit plus the dump) ...');
const zip = path.join(root, 'moodtide-demo.zip');
const packed = spawnSync('git', ['-C', root, 'archive', '--format=zip', '-o', zip,
  '--prefix=moodtide/db/', '--add-file=db/demo.dump', '--prefix=moodtide/', 'HEAD'], { encoding: 'utf8' });

console.log(`\nDONE: ${summary.songs} songs, ${summary.users} demo accounts, ${summary.plays} plays.`);
console.log(`db/demo.dump       ${(statSync(path.join(root, 'db/demo.dump')).size / 1024 / 1024).toFixed(1)} MB`);
if (packed.status === 0 && existsSync(zip)) console.log(`moodtide-demo.zip  ${(statSync(zip).size / 1024 / 1024).toFixed(1)} MB  (copy this to the other computer)`);
else console.log(`The zip was not made: ${packed.stderr || packed.error?.message}`);
