import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { query, withTx, closePool } from '../src/db.js';
import { resolveDecisionOutcome } from '../src/next-brain.js';
import { recordPlay } from '../src/engine.js';

// Requires the disposable, seeded database described in docs/backend-verification.md.
const uid = `concurrency_${randomUUID()}`;
after(closePool);
test('parallel outcomes reward once, later likes upgrade once, and taste increments survive contention', async () => {
  await query(`INSERT INTO users (user_id, role_id, username, email, password_hash)
    SELECT @u, role_id, @u, @email, 'unused-test-hash' FROM roles LIMIT 1`, { u: uid, email: `${uid}@example.invalid` });
  try {
    await query(`INSERT INTO user_profile(user_id, habit_learning_enabled) VALUES (@u, true)`, { u: uid });
    const decision = `decision_${randomUUID()}`;
    const intent = `test_${randomUUID()}`;
    await query(`INSERT INTO next_decisions
      (decision_id,user_id,chosen_song_id,explore_rate,explore_mode,bandit_arm,intent,time_bucket,confidence,model_version)
      VALUES (@d,@u,'dev_s_01',0.2,'bandit',0.2,@i,'morning',0.8,'test')`, { d: decision, u: uid, i: intent });
    try {
      await Promise.all(Array.from({ length: 12 }, () => resolveDecisionOutcome(null, { userId: uid, decisionId: decision, listenedSec: 5 })));
      let [arm] = await query('SELECT * FROM bandit_arms WHERE intent=@i', { i: intent });
      assert.equal(arm.pulls, 1);
      assert.equal(Number(arm.alpha), 1);
      assert.equal(Number(arm.beta), 2);
      await Promise.all(Array.from({ length: 12 }, () => resolveDecisionOutcome(null, { userId: uid, decisionId: decision, liked: true })));
      [arm] = await query('SELECT * FROM bandit_arms WHERE intent=@i', { i: intent });
      assert.equal(arm.pulls, 1);
      assert.equal(Number(arm.alpha), 2);
      assert.equal(Number(arm.beta), 1);
      const late = await resolveDecisionOutcome(null, { userId: uid, decisionId: decision, listenedSec: 2 });
      assert.equal(late.outcome, 'liked');
      const retry = () => withTx(tx => recordPlay(tx,uid,{songId:'dev_s_01',decisionId:decision,completed:true,listenedSec:180}));
      const results = await Promise.all([retry(),retry()]);
      assert.equal(results.filter(r=>r.history_id).length,1);
      await Promise.all(Array.from({ length: 8 }, () => withTx(tx => recordPlay(tx, uid, { songId: 'dev_s_01', completed: true, listenedSec: 180 }))));
      const [taste] = await query('SELECT play_count,affinity_score FROM user_taste_profile WHERE user_id=@u', { u: uid });
      assert.equal(taste.play_count, 9);
      assert.equal(Number(taste.affinity_score), 3.9);
    } finally { await query('DELETE FROM bandit_arms WHERE intent=@i', { i: intent }); }
  } finally { await query('DELETE FROM users WHERE user_id=@u', { u: uid }); }
});
