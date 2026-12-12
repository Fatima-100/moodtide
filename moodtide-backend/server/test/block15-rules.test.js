/* Block 15 (A76-A81) pure unit tests: zero database or network needed.
   Location: moodtide-backend/server/test/block15-rules.test.js */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { getSafetyResources, isSafetyTriggered, loadVerifiedDirectory } from '../src/safety.js';
import {
  scoreGentleCheck,
  scoreStandardQuestionnaire,
  selectKindnessSuggestions,
  DISCLAIMER,
} from '../src/wellbeing.js';

describe('A77 safety path & verified resources', () => {
  test('isSafetyTriggered catches PHQ-9 Q9 > 0 and crisis phrases', () => {
    assert.equal(isSafetyTriggered({ phq9Q9: 0 }), false);
    assert.equal(isSafetyTriggered({ phq9Q9: 1 }), true);
    assert.equal(isSafetyTriggered({ text: 'I want to die' }), true);
    assert.equal(isSafetyTriggered({ text: 'Had a long day at university' }), false);
  });

  test('getSafetyResources returns Pakistan emergency number & verified helplines', () => {
    const pk = getSafetyResources('PK');
    assert.equal(pk.safety_triggered, true);
    assert.equal(pk.country, 'PK');
    assert.equal(pk.emergency_number, '1122');
    assert.ok(pk.resource_version);
    assert.ok(pk.helplines.length >= 3);

    for (const h of pk.helplines) {
      assert.ok(h.name && !/verify current number/i.test(h.name), `unverified placeholder in ${h.name}`);
      assert.ok(h.hours, `missing hours for ${h.name}`);
      assert.ok(Array.isArray(h.languages) && h.languages.length >= 1, `missing languages for ${h.name}`);
      assert.ok(h.region && h.coverage && h.service_type, `missing region/coverage/service_type for ${h.name}`);
      assert.ok(h.source_url && h.verification_source, `missing source provenance for ${h.name}`);
      assert.match(h.last_verified_date, /^\d{4}-\d{2}-\d{2}$/, `invalid date for ${h.name}`);
    }

    const punjab = getSafetyResources('PK-PB');
    assert.equal(punjab.country, 'PK');
    assert.equal(punjab.resource_version, pk.resource_version);

    const fallback = getSafetyResources('ZZ');
    assert.equal(fallback.country, 'INTL');
    assert.equal(fallback.resource_version, pk.resource_version);
    assert.ok(fallback.helplines.length >= 1);
  });

  test('loadVerifiedDirectory filters by city and language', () => {
    const lahore = loadVerifiedDirectory({ city: 'Lahore' });
    assert.ok(lahore.entries.length >= 1);
    assert.ok(lahore.entries.every((e) => e.city === 'Lahore' && e.is_sample === true));
  });
});

describe('A78-A79 non-diagnostic wellbeing scoring & kindness cards', () => {
  test('scoreGentleCheck maps burden into doing_okay, bit_stretched, and carrying_a_lot', () => {
    assert.equal(scoreGentleCheck({ sleep: 5, energy: 4, connection: 5, overwhelmed: 1 }).band, 'doing_okay');
    assert.equal(scoreGentleCheck({ sleep: 3, energy: 3, connection: 3, overwhelmed: 3 }).band, 'bit_stretched');
    assert.equal(scoreGentleCheck({ sleep: 1, energy: 1, connection: 1, overwhelmed: 5 }).band, 'carrying_a_lot');
  });

  test('scoreStandardQuestionnaire intercepts PHQ-9 Q9 > 0 and never uses diagnostic labels', () => {
    const phq2Low = scoreStandardQuestionnaire({ level: 'phq2', answers: [1, 0] });
    assert.equal(phq2Low.needs_full_check, false);
    assert.equal(phq2Low.disclaimer, DISCLAIMER);

    const phq2High = scoreStandardQuestionnaire({ level: 'phq2', answers: [2, 2] });
    assert.equal(phq2High.needs_full_check, true);
    assert.equal(phq2High.next_level, 'phq9');

    const q9Triggered = scoreStandardQuestionnaire({ level: 'phq9', answers: [0, 0, 0, 0, 0, 0, 0, 0, 1] });
    assert.equal(q9Triggered.safety_triggered, true);

    const gad7 = scoreStandardQuestionnaire({ level: 'gad7', answers: [2, 2, 2, 2, 1, 1, 1] });
    assert.equal(gad7.band, 'moderate');
    assert.equal(gad7.disclaimer, DISCLAIMER);
  });

  test('A12 questionnaire scoring boundaries, invalid payloads, and PHQ-9 item 9 priority', () => {
    // PHQ-2 / GAD-2 boundary: 2 -> low, 3 -> mild + needs_full_check
    assert.equal(scoreStandardQuestionnaire({ level: 'phq2', answers: [1, 1] }).needs_full_check, false);
    assert.equal(scoreStandardQuestionnaire({ level: 'phq2', answers: [2, 1] }).needs_full_check, true);
    assert.equal(scoreStandardQuestionnaire({ level: 'phq2', answers: [2, 1] }).next_level, 'phq9');
    assert.equal(scoreStandardQuestionnaire({ level: 'gad2', answers: [1, 1] }).needs_full_check, false);
    assert.equal(scoreStandardQuestionnaire({ level: 'gad2', answers: [2, 1] }).needs_full_check, true);
    assert.equal(scoreStandardQuestionnaire({ level: 'gad2', answers: [2, 1] }).next_level, 'gad7');

    // PHQ-9 boundaries (with item 9 = 0): 0..4 low, 5..9 mild, 10..14 moderate, 15..24 elevated
    assert.equal(scoreStandardQuestionnaire({ level: 'phq9', answers: [1, 1, 1, 1, 0, 0, 0, 0, 0] }).band, 'low');
    assert.equal(scoreStandardQuestionnaire({ level: 'phq9', answers: [1, 1, 1, 1, 1, 0, 0, 0, 0] }).band, 'mild');
    assert.equal(scoreStandardQuestionnaire({ level: 'phq9', answers: [2, 2, 2, 2, 1, 0, 0, 0, 0] }).band, 'mild');
    assert.equal(scoreStandardQuestionnaire({ level: 'phq9', answers: [2, 2, 2, 2, 2, 0, 0, 0, 0] }).band, 'moderate');
    assert.equal(scoreStandardQuestionnaire({ level: 'phq9', answers: [2, 2, 2, 2, 2, 2, 2, 0, 0] }).band, 'moderate');
    assert.equal(scoreStandardQuestionnaire({ level: 'phq9', answers: [3, 3, 3, 3, 3, 0, 0, 0, 0] }).band, 'elevated');

    // GAD-7 boundaries: 0..4 low, 5..9 mild, 10..14 moderate, 15..21 elevated
    assert.equal(scoreStandardQuestionnaire({ level: 'gad7', answers: [1, 1, 1, 1, 0, 0, 0] }).band, 'low');
    assert.equal(scoreStandardQuestionnaire({ level: 'gad7', answers: [1, 1, 1, 1, 1, 0, 0] }).band, 'mild');
    assert.equal(scoreStandardQuestionnaire({ level: 'gad7', answers: [2, 2, 2, 2, 2, 0, 0] }).band, 'moderate');
    assert.equal(scoreStandardQuestionnaire({ level: 'gad7', answers: [3, 3, 3, 3, 3, 0, 0] }).band, 'elevated');

    // PHQ-9 Item 9 > 0 ALWAYS overrides scoring regardless of other answers
    for (const q9 of [1, 2, 3]) {
      const res = scoreStandardQuestionnaire({ level: 'phq9', answers: [0, 0, 0, 0, 0, 0, 0, 0, q9] });
      assert.equal(res.safety_triggered, true);
      assert.equal(res.score, null);
      assert.equal(res.band, null);
    }

    // Non-diagnostic wording check across all bands
    const sampleSummaries = [
      scoreStandardQuestionnaire({ level: 'phq9', answers: [0, 0, 0, 0, 0, 0, 0, 0, 0] }).summary,
      scoreStandardQuestionnaire({ level: 'phq9', answers: [1, 1, 1, 1, 1, 0, 0, 0, 0] }).summary,
      scoreStandardQuestionnaire({ level: 'phq9', answers: [2, 2, 2, 2, 2, 0, 0, 0, 0] }).summary,
      scoreStandardQuestionnaire({ level: 'phq9', answers: [3, 3, 3, 3, 3, 0, 0, 0, 0] }).summary,
    ];
    for (const text of sampleSummaries) {
      assert.ok(!/\b(diagnos|depression|anxiety disorder|clinical)\b/i.test(text), `diagnostic wording found: ${text}`);
    }

    // Invalid lengths and out-of-range answers throw 400
    assert.throws(() => scoreStandardQuestionnaire({ level: 'phq2', answers: [1] }), { status: 400 });
    assert.throws(() => scoreStandardQuestionnaire({ level: 'phq9', answers: [0, 0, 0, 0, 0, 0, 0, 0] }), { status: 400 });
    assert.throws(() => scoreStandardQuestionnaire({ level: 'gad7', answers: [0, 0, 0, 0, 0, 0, 4] }), { status: 400 });
    assert.throws(() => scoreStandardQuestionnaire({ level: 'gad2', answers: [-1, 0] }), { status: 400 });
  });

  test('selectKindnessSuggestions returns at most 2 cards and respects muted/snoozed keys', () => {
    const cards = selectKindnessSuggestions({ wellbeingBand: 'carrying_a_lot' });
    assert.equal(cards.length, 2);
    assert.equal(cards[0].key, 'professional_directory');

    const filtered = selectKindnessSuggestions({
      wellbeingBand: 'carrying_a_lot',
      mutedKeys: new Set(['professional_directory']),
      snoozedKeys: new Set(['call_friend']),
    });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].key, 'breathing_break');
  });
});
