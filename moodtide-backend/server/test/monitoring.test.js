/* A45: health checks and logs. No test data is written.
   Location: moodtide-backend/server/test/monitoring.test.js */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { app } from '../src/app.js';
import { closePool } from '../src/db.js';
import { createHealthCheck } from '../src/health.js';
import { requestLogger, errorLine, redact } from '../src/logger.js';

after(closePool);

describe('health endpoints', () => {
  test('/api/health/live answers without the database', async () => {
    const r = await request(app).get('/api/health/live');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true });
  });

  test('/api/health reports the database, and answers HEAD (used by monitors)', async () => {
    const r = await request(app).get('/api/health');
    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    assert.equal(r.body.db, 'connected');
    assert.ok(!Number.isNaN(Date.parse(r.body.checked_at)));
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal((await request(app).head('/api/health')).status, 200);
  });
});

describe('createHealthCheck', () => {
  const setup = (options = {}) => {
    const state = { calls: 0, down: false, time: 1000 };
    const health = createHealthCheck({
      ping: async () => { state.calls++; if (state.down) throw new Error('down'); },
      now: () => state.time, ...options,
    });
    return { state, health };
  };

  test('reuses a success until the cache time is over', async () => {
    const { state, health } = setup({ cacheMs: 60000 });
    await health.check();
    state.time += 59000;
    assert.equal((await health.check()).checkedAt, 1000);
    assert.equal(state.calls, 1);
    state.time += 1000;
    await health.check();
    assert.equal(state.calls, 2);
  });

  test('never reuses a failure, so recovery is seen at once', async () => {
    const { state, health } = setup({ cacheMs: 60000 });
    state.down = true;
    assert.equal((await health.check()).ok, false);
    state.down = false;
    assert.equal((await health.check()).ok, true);
    assert.equal(state.calls, 2);
  });

  test('forget() makes the next check ask the database again', async () => {
    const { state, health } = setup({ cacheMs: 60000 });
    await health.check();
    state.down = true;
    health.forget();
    assert.equal((await health.check()).ok, false);
  });

  test('without a cache every check asks, but simultaneous ones share a query', async () => {
    const { state, health } = setup();
    await Promise.all([health.check(), health.check(), health.check()]);
    assert.equal(state.calls, 1);
    await health.check();
    assert.equal(state.calls, 2);
  });

  test('a database that does not answer counts as down', async () => {
    const health = createHealthCheck({ ping: () => new Promise(() => {}), timeoutMs: 20 });
    const r = await health.check();
    assert.equal(r.ok, false);
    assert.match(r.error.message, /no answer in 20 ms/);
  });
});

describe('request log', () => {
  const run = async (send) => {
    const lines = [];
    const small = express();
    small.use(requestLogger({ write: (l) => lines.push(l), enabled: true }));
    small.use(express.json());
    small.all('/api/*', (req, res) => {
      if (req.headers.authorization) req.user = { id: 'usr_1' };
      res.status(201).json({ token: 'secret-response-token' });
    });
    await send(request(small));
    await new Promise((r) => setImmediate(r));
    return lines;
  };

  test('one JSON line with exactly the agreed fields', async () => {
    const lines = await run((r) => r.get('/api/songs?q=private+search').set('Authorization', 'Bearer abc'));
    assert.equal(lines.length, 1);
    assert.ok(!lines[0].includes('\n'));
    const o = JSON.parse(lines[0]);
    assert.deepEqual(Object.keys(o), ['time', 'req_id', 'method', 'path', 'status', 'ms', 'user_id']);
    assert.equal(typeof o.req_id, 'string');
    assert.ok(o.req_id.length >= 8);
    assert.deepEqual([o.method, o.path, o.status, o.user_id], ['GET', '/api/songs', 201, 'usr_1']);
    assert.equal(typeof o.ms, 'number');
  });

  test('never contains passwords, tokens, card data, emails or query strings', async () => {
    const [line] = await run((r) => r.post('/api/billing/checkout?token=query-secret')
      .set('Authorization', 'Bearer header-secret').set('Cookie', 'sid=cookie-secret')
      .send({ email: 'someone@example.com', password: 'body-secret', card_number: '4242424242424242', cvv: '987' }));
    for (const secret of ['query-secret', 'header-secret', 'cookie-secret', 'body-secret', 'secret-response-token', '4242', '987"', 'someone@'])
      assert.ok(!line.includes(secret), `${secret} is in the log line`);
  });

  test('a request without a login has user_id null', async () => {
    const [line] = await run((r) => r.get('/api/songs'));
    assert.equal(JSON.parse(line).user_id, null);
  });

  test('redact hides secrets and leaves normal text alone', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1In0.c2lnbmF0dXJl';
    assert.equal(redact(`/api/x/${jwt}`), '/api/x/[token]');
    assert.equal(redact('/api/users/a.b%40example.com'), '/api/users/[email]');
    assert.equal(redact('card 4242 4242 4242 4242 refused'), 'card [number] refused');
    assert.equal(redact('postgresql://u:pw@host/db failed'), '[connection string] failed');
    assert.equal(redact('/api/songs/yt_dQw4w9WgXcQ/similar'), '/api/songs/yt_dQw4w9WgXcQ/similar');
  });

  test('an error line leaves out row values the database attaches', () => {
    const err = Object.assign(new Error('bad value for someone@example.com'), { code: '22001', detail: 'row contains hidden-value' });
    const line = errorLine(err, { method: 'POST', originalUrl: '/api/x?y=hidden-query' });
    assert.ok(!/hidden|someone@/.test(line), line);
    assert.equal(JSON.parse(line).code, '22001');
  });
});
