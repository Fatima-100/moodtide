/* Block 14 (A70-A75) pure unit tests: zero database or network needed.
   Location: moodtide-backend/server/test/block14-rules.test.js */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectCrisisKeywords,
  stripPII,
  scoreFreeTextRuleBased,
  parsePlaylistPromptRuleBased,
  scoreFreeText,
  setTestAIProvider,
} from '../src/ai-provider.js';
import {
  score4DToMood,
  selectNextQuestion,
  fuseMoodSignals,
} from '../src/mood-conversation.js';

after(() => setTestAIProvider(null));

describe('A73 AI adapter, PII scrubbing & crisis detection', () => {
  test('detectCrisisKeywords catches English and Roman Urdu crisis phrases, ignores normal text', () => {
    assert.equal(detectCrisisKeywords('I feel like I want to die'), true);
    assert.equal(detectCrisisKeywords('mujhe khudkushi ka khayal aa raha hai'), true);
    assert.equal(detectCrisisKeywords('Just tired after university exams'), false);
  });

  test('stripPII removes emails, handles, and phone numbers', () => {
    const clean = stripPII('Email fatima@test.com or @fatima_pk at +92 300 1234567');
    assert.ok(!clean.includes('fatima@test.com'));
    assert.ok(!clean.includes('@fatima_pk'));
    assert.ok(!clean.includes('1234567'));
  });

  test('rule-based free-text & prompt parsers understand English and Roman Urdu', () => {
    const sad = scoreFreeTextRuleBased('Feeling udaas and lonely today');
    assert.ok(sad.pleasantness < 0);

    const p1 = parsePlaylistPromptRuleBased('rainy evening in Lahore with calm ghazals');
    assert.equal(p1.target_mood, 'calm');
    assert.equal(p1.region, 'pakistani');
    assert.equal(p1.content_type, 'music');
    assert.ok(p1.genres.includes('ghazal'));

    const p2 = parsePlaylistPromptRuleBased('peaceful jummah naat and hamd');
    assert.equal(p2.content_type, 'islamic');
  });

  test('scoreFreeText falls back cleanly on malformed LLM JSON and accepts valid LLM JSON', async () => {
    setTestAIProvider(async () => ({ bad_field: 'oops' }));
    const fb = await scoreFreeText('Feeling really happy and khush today');
    assert.equal(fb.ai_assisted, false);
    assert.equal(fb.safety_triggered, false);
    assert.ok(fb.pleasantness > 0);

    setTestAIProvider(async () => ({ pleasantness: 0.7, arousal: -0.4, stress: -0.6, social: 0.1 }));
    const ok = await scoreFreeText('Quiet rainy afternoon');
    assert.equal(ok.ai_assisted, true);
    assert.equal(ok.pleasantness, 0.7);
    setTestAIProvider(null);
  });
});

describe('A71-A72 4D mood scoring, adaptive selection & 3-hour fusion', () => {
  test('score4DToMood hits all 5 moods reliably', () => {
    assert.equal(score4DToMood({ pleasantness: 0.9, arousal: 0.3, stress: -0.5, social: 0.3 }).mood, 'happy');
    assert.equal(score4DToMood({ pleasantness: 0.4, arousal: -0.6, stress: -0.7, social: -0.1 }).mood, 'calm');
    assert.equal(score4DToMood({ pleasantness: -0.8, arousal: -0.6, stress: 0.2, social: -0.3 }).mood, 'sad');
    assert.equal(score4DToMood({ pleasantness: 0.6, arousal: 0.9, stress: -0.1, social: 0.4 }).mood, 'energetic');
    assert.equal(score4DToMood({ pleasantness: -0.6, arousal: 0.5, stress: 0.9, social: -0.2 }).mood, 'stressed');
  });

  test('selectNextQuestion starts with body, respects 14-day no-repeat and world <= 2/week', () => {
    const qs = [
      { question_id: 'q1', grp: 'body', time_window: 'morning', dimensions: ['arousal'], is_active: true, answer_type: 'cards' },
      { question_id: 'q2', grp: 'world', time_window: 'any', dimensions: ['stress'], is_active: true, answer_type: 'cards' },
      { question_id: 'q3', grp: 'mind', time_window: 'any', dimensions: ['stress'], is_active: true, answer_type: 'cards' },
    ];
    const first = selectNextQuestion({ questions: qs, timeWindow: 'morning', stepIndex: 0 });
    assert.equal(first.question_id, 'q1');

    // worldAskedThisWeek = 2 -> q2 must be skipped in favour of q3
    const second = selectNextQuestion({
      questions: qs,
      answeredIds: new Set(['q1']),
      worldAskedThisWeek: 2,
      uncertainties: { pleasantness: 0.2, arousal: 0.2, stress: 1.0, social: 0.2 },
      stepIndex: 1,
    });
    assert.equal(second.question_id, 'q3');
  });

  test('fuseMoodSignals weights 0.5 conversation + 0.3 behaviour + 0.2 time', () => {
    const f = fuseMoodSignals({ convMood: 'calm', behaviourMood: 'sad', timeMood: 'sad' });
    assert.equal(f.breakdown.conversation, 0.5);
    assert.equal(f.breakdown.behaviour, 0.3);
    assert.equal(f.breakdown.time_context, 0.2);
  });
});
