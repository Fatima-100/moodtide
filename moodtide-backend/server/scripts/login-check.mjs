// A44: starts the API on a free port against a RESTORED local database and logs in.
// Used by restore-test.sh. Needs DATABASE_URL (local only), JWT_SECRET, LOGIN_EMAIL and LOGIN_PASSWORD.
const host = (() => { try { return new URL(process.env.DATABASE_URL).hostname; } catch { return ''; } })();
if (!['127.0.0.1', 'localhost'].includes(host)) {
  console.error('login-check only runs against a restored database on this computer.');
  process.exit(1);
}
const { app } = await import('../src/app.js');
const { closePool } = await import('../src/db.js');

const server = app.listen(0, '127.0.0.1');
await new Promise((ok) => server.once('listening', ok));
const base = `http://127.0.0.1:${server.address().port}/api`;
const call = async (path, options = {}) => {
  const res = await fetch(base + path, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} answered ${res.status}: ${body.error || JSON.stringify(body)}`);
  return body;
};

try {
  await call('/health');
  const { token, user } = await call('/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: process.env.LOGIN_EMAIL, password: process.env.LOGIN_PASSWORD }),
  });
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  await call('/auth/me', auth);
  const songs = await call('/songs?limit=5', auth);
  const list = Array.isArray(songs) ? songs : songs.songs;
  if (!list?.length) throw new Error('/songs returned no songs');
  console.log(`  health ok, login ok (role ${user.role ?? user.role_name}), profile ok, ${list.length} songs listed`);
} catch (e) {
  console.error(`LOGIN CHECK FAILED: ${e.message}`);
  process.exitCode = 1;
} finally {
  server.close();
  await closePool();
}
