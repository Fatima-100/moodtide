/* Block 17 (A89-A92) pure unit tests: zero database or network needed.
   Location: moodtide-backend/server/test/block17-rules.test.js */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRankerModel, scoreLearned, pickRankerCohort, sigmoid } from '../src/ranker.js';
import { proportionCI } from '../src/admin-phase2.js';

describe('A89 pure-JS ML ranker inference', () => {
  test('loads models/ranker_v1.json and predicts higher probability for high-taste, low-skip-risk songs', () => {
    const model = loadRankerModel();
    assert.ok(model, 'ranker_v1.json should load cleanly');
    assert.equal(model.version, 'ranker_v1');

    const good = scoreLearned({
      transition_fit: 0.7, taste: 0.9, mood_intent_fit: 0.85, context_fit: 0.9,
      freshness: 0.9, social_proof: 0.8, signup_prior: 0.8, skip_risk: 0,
    }, model);
    const bad = scoreLearned({
      transition_fit: 0, taste: 0.2, mood_intent_fit: 0.2, context_fit: 0.2,
      freshness: 0.2, social_proof: 0.2, signup_prior: 0.2, skip_risk: 1,
    }, model);
    assert.ok(good > 0.7 && good < 1);
    assert.ok(bad > 0 && bad < 0.3);
    assert.ok(good > bad);
  });

  test('pickRankerCohort is deterministic and falls back to weighted when model is unavailable', () => {
    assert.equal(pickRankerCohort('usr_1', true), pickRankerCohort('usr_1', true));
    assert.equal(pickRankerCohort('usr_1', false), 'brain_v1_weighted');
    assert.equal(sigmoid(0), 0.5);
  });
});

describe('A92 95% confidence interval math', () => {
  test('proportionCI computes valid bounds and handles n=0 cleanly', () => {
    assert.deepEqual(proportionCI(0, 0), { rate: null, ci_low: null, ci_high: null, n: 0 });
    const ci = proportionCI(80, 100);
    assert.equal(ci.rate, 0.8);
    assert.ok(ci.ci_low > 0.70 && ci.ci_low < 0.80);
    assert.ok(ci.ci_high > 0.80 && ci.ci_high < 0.90);
  });
});
