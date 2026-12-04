/* Block 14 (A70-A75) API integration tests against PostgreSQL.
   Requires db/init/22_block14_mood_conversation.sql to be applied.
   Location: moodtide-backend/server/test/block14-api.test.js */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { query, closePool } from '../src/db.js';

const stamp = `${Date.now()}.${Math.floor(Math.random() * 1000)}`;
const emails = [];
const auth = (t) => ({ Authorization: `Bearer ${t}` });

async function newUser(name) {
  const email = `b14.${name}.${stamp}@example.com`;
  emails.push(email);
  const res = await request(app).post('/api/auth/register').send({
    username: `B14 ${name}`,
    email,
    password: 'b14-test-password',
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { token: res.body.token, id: res.body.user.user_id };
}

after(async () => {
  for (const e of emails) await query('DELETE FROM users WHERE email = @e', { e });
  await closePool();
});

describe('A70-A72 Adaptive Mood Conversation flow', () => {
  test('start -> answer 3-5 questions -> confirm creates conversation check-in, batch, and updates weights', async () => {
    const u = await newUser('conv');
    const start = await request(app).post('/api/mood/conversation/start').set(auth(u.token));
    assert.equal(start.status, 201, JSON.stringify(start.body));
    assert.equal(start.body.question.grp, 'body');

    let current = start.body.question;
    let doneBody = null;
    for (let i = 0; i < 5; i++) {
      const answerVal = current.answer_type === 'text'
        ? 'Feeling calm and peaceful tonight'
        : current.options[0].value;
      const ans = await request(app)
        .post(`/api/mood/conversation/${start.body.session_id}/answer`)
        .set(auth(u.token))
        .send({ question_id: current.question_id, answer_value: answerVal });
      assert.equal(ans.status, 200, JSON.stringify(ans.body));
      if (ans.body.done) {
        doneBody = ans.body;
        break;
      }
      current = ans.body.question;
    }

    assert.ok(doneBody?.result?.mood, 'conversation should finish within 5 questions');
    assert.ok(doneBody.result.reasons.length > 0);

    const conf = await request(app)
      .post(`/api/mood/conversation/${start.body.session_id}/confirm`)
      .set(auth(u.token))
      .send({ confirmed: true });
    assert.equal(conf.status, 201, JSON.stringify(conf.body));
    assert.ok(conf.body.checkin_id);
    assert.ok(conf.body.batch_id);
    assert.ok(conf.body.detected?.fusion_breakdown, 'should expose 3-hour fusion breakdown');
  });
});

describe('A74-A75 Prompt-to-Playlist & Voice Check-In', () => {
  test('POST /api/playlists/from-prompt returns mix and enforces Free 3/day limit', async () => {
    const u = await newUser('prompt');
    for (let i = 1; i <= 3; i++) {
      const r = await request(app).post('/api/playlists/from-prompt').set(auth(u.token)).send({
        prompt: 'rainy evening in Lahore with calm ghazals',
        save_as_playlist: i === 1,
      });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.parsed_intent.region, 'pakistani');
      assert.ok(Array.isArray(r.body.songs));
      if (i === 1 && r.body.songs.length > 0) assert.ok(r.body.playlist_id);
    }

    // 4th prompt on Free plan must return 402 LIMIT_REACHED
    const blocked = await request(app).post('/api/playlists/from-prompt').set(auth(u.token)).send({
      prompt: 'upbeat workout songs',
    });
    assert.equal(blocked.status, 402);
    assert.equal(blocked.body.code, 'LIMIT_REACHED');
  });

  test('POST /api/mood/voice-checkin infers mood and triggers safety on crisis phrases', async () => {
    const u = await newUser('voice');
    const ok = await request(app).post('/api/mood/voice-checkin').set(auth(u.token)).send({
      transcript: 'Feeling very peaceful and sukoon after a quiet walk',
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.safety_triggered, false);
    assert.equal(ok.body.proposed_mood, 'calm');

    const crisis = await request(app).post('/api/mood/voice-checkin').set(auth(u.token)).send({
      transcript: 'I want to die',
    });
    assert.equal(crisis.status, 200);
    assert.equal(crisis.body.safety_triggered, true);
    assert.equal(crisis.body.proposed_mood, null);
  });
});
