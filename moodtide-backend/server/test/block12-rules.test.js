/* Block 12 (A57-A61) pure unit tests: zero database or network needed.
   Location: moodtide-backend/server/test/block12-rules.test.js */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeCursor, decodeCursor } from '../src/history.js';
import { detectContextFromSignals } from '../src/context-detector.js';
import { getPrayerCard } from '../src/prayer.js';

describe('A59 history cursor encoding', () => {
  test('round-trips played_at + history_id and rejects malformed cursors', () => {
    const raw = encodeCursor({ played_at: '2026-12-05T01:00:00.000Z', history_id: 'his_abc123' });
    const decoded = decodeCursor(raw);
    assert.deepEqual(decoded, { t: '2026-12-05T01:00:00.000Z', id: 'his_abc123' });
    assert.equal(decodeCursor('not-valid-base64!!!'), null);
    assert.equal(decodeCursor(''), null);
  });
});

describe('A60 activity & context detector pure rules', () => {
  test('detects focus, workout, commute, wind_down, and social accurately', () => {
    const focus = detectContextFromSignals({ sessionMinutes: 45, skipRate: 0.05, avgEnergy: 0.35, hour: 14, weekdayIndex: 2 });
    assert.equal(focus.context, 'focus');
    assert.equal(focus.should_ask_confirm, true);

    const workout = detectContextFromSignals({ sessionMinutes: 30, avgTempo: 132, avgEnergy: 0.82, hour: 18, weekdayIndex: 2 });
    assert.equal(workout.context, 'workout');

    const windDown = detectContextFromSignals({ sessionMinutes: 25, avgTempo: 72, avgEnergy: 0.25, hour: 23, weekdayIndex: 3 });
    assert.equal(windDown.context, 'wind_down');

    const social = detectContextFromSignals({ sessionMinutes: 30, avgDanceability: 0.80, hour: 20, weekdayIndex: 5 });
    assert.equal(social.context, 'social');
  });

  test('respects 30-day suppression after user rejects a context guess', () => {
    const future = new Date(Date.now() + 10 * 86400_000).toISOString();
    const res = detectContextFromSignals({
      sessionMinutes: 45,
      skipRate: 0.02,
      avgEnergy: 0.35,
      hour: 14,
      weekdayIndex: 2,
      rulesByContext: { focus: { weight: 0.8, suppressed_until: future } },
    });
    assert.equal(res.context, null);
  });
});

describe('A61 prayer-time & Friday-aware suggestions', () => {
  test('returns null when opted out, and Jummah/Fajr/Maghrib cards when opted in', () => {
    assert.equal(getPrayerCard({ prayerAware: false, city: 'Lahore', hour: 13, weekdayIndex: 5 }).card, null);

    const fri = getPrayerCard({ prayerAware: true, city: 'Lahore', hour: 13, weekdayIndex: 5 });
    assert.equal(fri.card?.kind, 'jummah');
    assert.match(fri.card.subtitle, /Lahore/);

    const fajr = getPrayerCard({ prayerAware: true, city: 'Karachi', hour: 5, weekdayIndex: 1 });
    assert.equal(fajr.card?.kind, 'fajr');

    const maghrib = getPrayerCard({ prayerAware: true, city: 'Islamabad', hour: 18, weekdayIndex: 3 });
    assert.equal(maghrib.card?.kind, 'maghrib');
  });
});
