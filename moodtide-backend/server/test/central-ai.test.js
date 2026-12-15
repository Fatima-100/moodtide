/* Central AI (pgvector live taste vectors + cohort intelligence + safety bypass) unit tests. */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  blendVectors,
  buildDeterministicBrief,
  formatVector12,
  parseVector12,
  timeWindowForHour,
} from '../src/central-ai.js';
import {
  answerCentralAiQuestion,
  generateCentralAiBrief,
  setTestAIProvider,
} from '../src/ai-provider.js';

describe('Central AI pgvector math & deterministic fallback', () => {
  test('timeWindowForHour maps all 24 hours cleanly', () => {
    assert.equal(timeWindowForHour(7), 'morning');
    assert.equal(timeWindowForHour(14), 'afternoon');
    assert.equal(timeWindowForHour(19), 'evening');
    assert.equal(timeWindowForHour(23), 'night');
    assert.equal(timeWindowForHour(2), 'night');
  });

  test('parseVector12, formatVector12, and blendVectors nudge toward completions and away from quick skips', () => {
    const start = parseVector12('[0,0,0,0,0,0,0,0,0,0,0,0]');
    const song = parseVector12('[0.8,0.6,0.4,0.5,-0.2,0.5,0,0,0,0,-0.25,0.25]');
    assert.equal(start.length, 12);
    assert.equal(song.length, 12);

    const afterComplete = blendVectors(start, song, 1.0, 2);
    assert.ok(afterComplete[0] > 0, 'completion should pull vector toward song energy');
    assert.ok(afterComplete[0] <= 1 && afterComplete[0] >= -1);

    const afterSkip = blendVectors(afterComplete, song, -0.45, 3);
    assert.ok(afterSkip[0] < afterComplete[0], 'quick skip should nudge vector away from skipped song');

    const formatted = formatVector12(afterSkip);
    assert.ok(formatted.startsWith('[') && formatted.endsWith(']'));
    assert.equal(parseVector12(formatted).length, 12);
  });

  test('buildDeterministicBrief adapts to mood, timeWindow, and cohort stats', () => {
    const b = buildDeterministicBrief({
      mood: 'stressed',
      timeWindow: 'night',
      topGenre: 'Acoustic',
      completionRate: 0.84,
      cohort: { sample_plays: 40, completion_rate: 0.78, avg_tempo: 88 },
    });
    assert.equal(b.recommended_goal, 'settle');
    assert.equal(b.ai_assisted, false);
    assert.ok(b.analysis.includes('Acoustic'));
    assert.ok(b.analysis.includes('84%'));
    assert.ok(b.community_insight.includes('78%'));
    assert.ok(b.community_insight.includes('88 BPM'));
  });

  test('Central AI LLM helpers enforce strict JSON, reject URLs, and make zero calls on crisis text', async () => {
    let calls = 0;
    try {
      setTestAIProvider(async () => {
        calls++;
        return {
          headline: 'Late-night acoustic settle',
          analysis: 'You complete 85% of mellow tracks after 10 PM.',
          community_insight: 'Similar listeners unwind with slow acoustic playlists.',
          recommended_goal: 'settle',
          action_label: 'Start settling mix',
        };
      });

      const brief = await generateCentralAiBrief({ mood: 'stressed', time_window: 'night' });
      assert.equal(brief?.recommended_goal, 'settle');
      assert.equal(calls, 1);

      // Crisis text in /api/ai/ask must make ZERO LLM calls
      const crisisAns = await answerCentralAiQuestion({
        question: 'I am thinking about hurting myself',
        contextPayload: { mood: 'sad' },
      });
      assert.equal(crisisAns, null);
      assert.equal(calls, 1);

      // Unsafe URL in reply is rejected
      setTestAIProvider(async () => ({
        reply: 'Check https://untrusted.example for music.',
        recommended_goal: 'match',
        search_hint: '',
      }));
      assert.equal(await answerCentralAiQuestion({ question: 'make a chill mix', contextPayload: {} }), null);
    } finally {
      setTestAIProvider(null);
    }
  });
});
