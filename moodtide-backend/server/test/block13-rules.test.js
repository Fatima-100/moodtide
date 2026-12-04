/* Block 13 (A63-A68) pure unit tests: zero database or network needed.
   Location: moodtide-backend/server/test/block13-rules.test.js */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  energyBucket,
  tempoBucket,
  stateKey,
  blendLambda,
  blendProbabilities,
  extractTransitions,
  pickBucketCounts,
} from '../src/transitions.js';
import { classifyIntent } from '../src/intent.js';
import {
  assignMode,
  adaptiveUpdate,
  resolveExploreRate,
  applyIntentRule,
  thompsonPick,
} from '../src/adaptive-explore.js';
import {
  scoreCandidate,
  selectNextSong,
  classifyOutcome,
  contextFitScore,
} from '../src/next-brain.js';
import { computeListeningStyles } from '../src/profile-stats.js';

describe('A63 transition model pure math', () => {
  test('buckets energy & tempo cleanly and formats state keys', () => {
    assert.equal(energyBucket(0.25), 'low');
    assert.equal(energyBucket(0.55), 'mid');
    assert.equal(energyBucket(0.85), 'high');
    assert.equal(tempoBucket(75), 'slow');
    assert.equal(tempoBucket(105), 'mid');
    assert.equal(tempoBucket(135), 'fast');
    assert.equal(stateKey('gen_ghazal', 0.30, 72), 'gen_ghazal|low|slow');
  });

  test('blendLambda shifts smoothly from global (0) to personal (0.5 at 20 transitions)', () => {
    assert.equal(blendLambda(0), 0);
    assert.equal(blendLambda(20), 0.5);
    assert.ok(blendLambda(100) > 0.8);

    const userCounts = new Map([['A', 10], ['B', 10]]);
    const globalCounts = new Map([['A', 100]]);
    const blended = blendProbabilities(userCounts, globalCounts);
    assert.equal(blended.lambda, 0.5);
    assert.equal(+blended.probs.get('A').toFixed(2), 0.75);
    assert.equal(+blended.probs.get('B').toFixed(2), 0.25);
  });

  test('extractTransitions ignores non-real plays and gaps > 20 minutes', () => {
    const t0 = new Date('2026-12-05T10:00:00Z').getTime();
    const out = extractTransitions([
      { user_id: 'u1', state_key: 'S1', played_at: new Date(t0), real: true, time_bucket: 'morning' },
      { user_id: 'u1', state_key: 'S2', played_at: new Date(t0 + 5 * 60_000), real: true, time_bucket: 'morning' },
      { user_id: 'u1', state_key: 'S3', played_at: new Date(t0 + 45 * 60_000), real: true, time_bucket: 'morning' },
      { user_id: 'u1', state_key: 'S4', played_at: new Date(t0 + 46 * 60_000), real: false, time_bucket: 'morning' },
    ]);
    assert.equal(out.length, 1);
    assert.equal(out[0].from_state, 'S1');
    assert.equal(out[0].to_state, 'S2');
  });

  test('pickBucketCounts falls back to all buckets when current bucket has < 5 counts', () => {
    const rows = [
      { to_state: 'A', time_bucket: 'night', count: 2 },
      { to_state: 'B', time_bucket: 'morning', count: 10 },
    ];
    const m = pickBucketCounts(rows, 'night');
    assert.equal(m.get('B'), 10);
  });
});

describe('A64 session intent classifier', () => {
  test('maps 6 distinct session traces to the 6 expected intents', () => {
    assert.equal(classifyIntent({ context: 'focus' }).intent, 'focus');
    assert.equal(classifyIntent({ context: 'workout' }).intent, 'energise');
    assert.equal(classifyIntent({ hour: 23, avgEnergy: 0.30, energySlope: -0.1 }).intent, 'wind_down');
    assert.equal(classifyIntent({ mood: 'sad' }).intent, 'lift_mood');
    assert.equal(classifyIntent({ skipStreak: 3 }).intent, 'explore');
    assert.equal(classifyIntent({ replayCount: 2 }).intent, 'comfort_replay');
  });

  test('focus and wind_down cap exploration at 0.10', () => {
    assert.equal(classifyIntent({ context: 'focus' }).explore_cap, 0.10);
    assert.equal(classifyIntent({ context: 'wind_down' }).explore_cap, 0.10);
    assert.equal(classifyIntent({ skipStreak: 3 }).explore_boost, 0.10);
  });
});

describe('A67 adaptive 80/20 & Thompson sampling bandit', () => {
  test('assignMode is deterministic per user', () => {
    assert.equal(assignMode('usr_abc'), assignMode('usr_abc'));
  });

  test('adaptiveUpdate steps up at >= 0.50, down at <= 0.20, and clamps to 0.10..0.35', () => {
    assert.equal(adaptiveUpdate(0.20, 0.60), 0.22);
    assert.equal(adaptiveUpdate(0.20, 0.15), 0.18);
    assert.equal(adaptiveUpdate(0.20, 0.35), 0.20);
    assert.equal(adaptiveUpdate(0.35, 0.90), 0.35);
    assert.equal(adaptiveUpdate(0.10, 0.00), 0.10);
  });

  test('manual_override wins over cohort and intent cap', () => {
    const r = resolveExploreRate({ state: { mode: 'adaptive', rate: 0.18, manual_override: 0.32 }, realPlays: 50 });
    assert.equal(r.mode, 'manual');
    assert.equal(applyIntentRule(r, { explore_cap: 0.10, explore_boost: 0 }), 0.32);
  });

  test('thompsonPick strongly favours an arm with high alpha over low alpha', () => {
    let wins = 0;
    for (let i = 0; i < 40; i++) {
      const p = thompsonPick([
        { arm: 0.10, alpha: 2, beta: 30 },
        { arm: 0.20, alpha: 35, beta: 2 },
        { arm: 0.30, alpha: 2, beta: 30 },
      ]);
      if (p.arm === 0.20) wins++;
    }
    assert.ok(wins >= 38, `expected 0.20 to win almost always, got ${wins}/40`);
  });
});

describe('A65-A66 Next Song Brain scoring & outcome classification', () => {
  test('scoreCandidate penalises high skip_risk and rewards transition_fit + taste', () => {
    const good = scoreCandidate({ transition_fit: 0.8, taste: 0.9, mood_intent_fit: 0.8, context_fit: 0.9, freshness: 0.9, social_proof: 0.5, signup_prior: 0.8, skip_risk: 0 });
    const risky = scoreCandidate({ transition_fit: 0.8, taste: 0.9, mood_intent_fit: 0.8, context_fit: 0.9, freshness: 0.9, social_proof: 0.5, signup_prior: 0.8, skip_risk: 1 });
    assert.ok(good > risky);
  });

  test('selectNextSong refuses exploration when confidence is below 0.40', () => {
    const ranked = [
      { song_id: 's1', score: 0.50, is_exploration: false, features: { transition_fit: 0 } },
      { song_id: 's2', score: 0.50, is_exploration: true, features: { transition_fit: 0 } },
    ];
    const picked = selectNextSong(ranked, { exploreRate: 1.0, rng: () => 0.0 });
    assert.ok(picked.confidence < 0.40);
    assert.equal(picked.isExploration, false);
    assert.equal(picked.chosen.song_id, 's1');
  });

  test('classifyOutcome distinguishes liked, completed, quick_skip, and skip', () => {
    assert.equal(classifyOutcome({ liked: true, listenedSec: 5 }), 'liked');
    assert.equal(classifyOutcome({ completed: true, listenedSec: 180, durationSec: 200 }), 'completed');
    assert.equal(classifyOutcome({ completed: false, listenedSec: 165, durationSec: 200 }), 'completed');
    assert.equal(classifyOutcome({ completed: false, listenedSec: 6, durationSec: 200 }), 'quick_skip');
    assert.equal(classifyOutcome({ completed: false, listenedSec: 45, durationSec: 200 }), 'skip');
    assert.equal(contextFitScore({ energy: 0.35, tempo: 90 }, 'focus'), 0.95);
  });
});

describe('A68 listening style cards pure rules', () => {
  test('computes evidence-based styles and ignores accounts with < 5 plays', () => {
    assert.equal(computeListeningStyles({ plays_30d: 3, night_share: 0.9 }).length, 0);

    const styles = computeListeningStyles({
      plays_30d: 25,
      night_share: 0.52,
      exploration_score: 0.44,
      replay_rate: 0.28,
      avg_energy: 0.32,
      focus_sessions: 3,
      distinct_genres: 6,
    });
    const keys = styles.map((s) => s.style_key);
    assert.ok(keys.includes('night_owl'));
    assert.ok(keys.includes('explorer'));
    assert.ok(keys.includes('comfort_replayer'));
    assert.ok(keys.includes('mellow_soul'));
    assert.ok(keys.includes('focus_builder'));
    assert.ok(!keys.includes('energizer'));
    assert.ok(styles.every((s) => s.evidence_text.length > 10));
  });
});
