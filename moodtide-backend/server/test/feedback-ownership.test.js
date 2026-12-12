import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from '../src/app.js';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { recordPlay, recordRating } from '../src/engine.js';
import { resolveDecisionOutcome } from '../src/next-brain.js';

// Transaction double keeps these regression checks independent of a live database.
// Fixtures represent two users with suggestions and decisions for different songs.
function feedbackTransaction() {
  const suggestions = [
    { id: 'own', user: 'alice', song: 'song-a' },
    { id: 'foreign', user: 'bob', song: 'song-a' },
    { id: 'other-song', user: 'alice', song: 'song-b' },
  ];
  const statements = [];
  return {
    statements,
    release() {},
    async query(sql, values = []) {
      statements.push(sql);
      if (/count\(\*\) AS n FROM Listening_History/i.test(sql)) return {rows:[{n:1}]};
      if (/FROM suggestions s\s+JOIN suggestion_batches b/i.test(sql)) {
        assert.match(sql, /b\.user_id = \$2 AND s\.song_id = \$3/);
        const found = suggestions.find((s) => s.id === values[0] && s.user === values[1] && s.song === values[2]);
        return { rows: found ? [{ suggestion_id: found.id }] : [] };
      }
      if (/FROM next_decisions WHERE decision_id/i.test(sql)) {
        assert.match(sql, /decision_id = \$1 AND user_id = \$2/);
        const found = suggestions.find((s) => s.id === values[0] && s.user === values[1]);
        return { rows: found ? [{ decision_id: found.id, chosen_song_id: found.song, outcome: 'pending', explore_mode: 'fixed' }] : [] };
      }
      if (/FROM user_profile/i.test(sql)) return { rows: [{ history_paused: false, habit_learning_enabled: true }] };
      if (/SELECT d.decision_id, s.duration_sec/i.test(sql)) {
        const found = suggestions.find((s) => s.id === values[0] && s.user === values[1]);
        return { rows: found ? [{ decision_id: found.id, duration_sec: 200 }] : [] };
      }
      return { rows: [] };
    },
  };
}

function assertNoWrites(tx) {
  assert.deepEqual(tx.statements.filter((sql) => /^\s*(INSERT|UPDATE|DELETE)/i.test(sql)), []);
}

for (const reference of ['foreign', 'other-song', 'missing', '']) {
  test(`play rejects suggestion ${JSON.stringify(reference)} before any write`, async () => {
    const tx = feedbackTransaction();
    await assert.rejects(recordPlay(tx, 'alice', {
      songId: 'song-a', completed: true, suggestionId: reference,
    }), { status: 404 });
    assertNoWrites(tx);
  });

  test(`rating rejects suggestion ${JSON.stringify(reference)} before any write`, async () => {
    const tx = feedbackTransaction();
    await assert.rejects(recordRating(tx, 'alice', 'song-a', 5, reference), { status: 404 });
    assertNoWrites(tx);
  });

  test(`play rejects decision ${JSON.stringify(reference)} before any write`, async () => {
    const tx = feedbackTransaction();
    await assert.rejects(recordPlay(tx, 'alice', {
      songId: 'song-a', completed: true, suggestionId: 'own', decisionId: reference,
    }), { status: 404 });
    assertNoWrites(tx);
  });

  test(`resolver rejects decision ${JSON.stringify(reference)} before any write`, async () => {
    const tx = feedbackTransaction();
    await assert.rejects(resolveDecisionOutcome(tx, {
      userId: 'alice', songId: 'song-a', decisionId: reference, completed: true,
    }), { status: 404 });
    assertNoWrites(tx);
  });
}

for (const reference of [undefined, null, 'own']) {
  test(`valid and legacy feedback accepts ${String(reference)}`, async () => {
    const tx = feedbackTransaction();
    const play = await recordPlay(tx, 'alice', {
      songId: 'song-a', completed: true, suggestionId: reference, decisionId: reference,
    });
    assert.equal(play.signal, 'full_play');
    assert.match(await recordRating(tx, 'alice', 'song-a', 5, reference), /^rat_/);
    assert.ok(tx.statements.some((sql) => /INSERT INTO Implicit_Signals/.test(sql)));
    assert.ok(tx.statements.some((sql) => /INSERT INTO Ratings/.test(sql)));
    assert.equal(tx.statements.some((sql) => /UPDATE next_decisions/.test(sql)), reference === 'own');
  });
}

test('autoplay without a matching pending decision keeps the legacy no-op', async () => {
  const tx = feedbackTransaction();
  assert.equal(await resolveDecisionOutcome(tx, { userId: 'alice', songId: 'song-a' }), null);
  assertNoWrites(tx);
});

test('HTTP feedback routes reject invalid references and roll back', async () => {
  const tx = feedbackTransaction();
  const connect = mock.method(pool, 'connect', async () => tx);
  const authQuery = mock.method(pool, 'query', async (sql) => {
    assert.match(sql, /FROM Auth_Sessions/);
    return { rows: [{ session_id: 'test-session' }] };
  });
  const token = jwt.sign({ sub: 'alice', role: 'user' }, config.jwtSecret);
  try {
    for (const reference of ['foreign', 'other-song', 'missing', '']) {
      for (const [path, body] of [
        ['/api/plays', { songId: 'song-a', completed: true, suggestionId: reference }],
        ['/api/plays', { songId: 'song-a', completed: true, decisionId: reference }],
        ['/api/ratings', { songId: 'song-a', stars: 5, suggestionId: reference }],
      ]) {
        tx.statements.length = 0;
        const response = await request(app).post(path).set('Authorization', `Bearer ${token}`).send(body);
        assert.equal(response.status, 404, JSON.stringify(response.body));
        assertNoWrites(tx);
        assert.ok(tx.statements.includes('ROLLBACK'));
      }
    }
    tx.statements.length = 0;
    const foreign = await request(app).post('/api/next/foreign/outcome')
      .set('Authorization', `Bearer ${token}`).send({ completed: true });
    assert.equal(foreign.status, 404);
    assertNoWrites(tx);

    const own = await request(app).post('/api/next/own/outcome')
      .set('Authorization', `Bearer ${token}`).send({ completed: true });
    assert.equal(own.status, 200, JSON.stringify(own.body));
    assert.equal(own.body.outcome, 'completed');
  } finally {
    connect.mock.restore();
    authQuery.mock.restore();
  }
});
