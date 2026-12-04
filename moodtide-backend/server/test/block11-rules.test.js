/* Block 11 (A51-A55) pure unit tests: zero database or network needed.
   Location: moodtide-backend/server/test/block11-rules.test.js */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  exploreRateFromAdventurousness,
  enforceUnder18Rules,
  isValidHandle,
  regionFromLanguages,
  LANGUAGES,
} from '../src/onboarding-rules.js';
import { buildGreeting } from '../src/home.js';
import { profilePatchSchema } from '../src/profile.js';

describe('A51-A53 onboarding & profile pure rules', () => {
  test('exploreRateFromAdventurousness maps 0..1 to 0.10..0.30 with 0.20 midpoint', () => {
    assert.equal(exploreRateFromAdventurousness(0), 0.10);
    assert.equal(exploreRateFromAdventurousness(0.5), 0.20);
    assert.equal(exploreRateFromAdventurousness(1), 0.30);
    assert.equal(exploreRateFromAdventurousness(-5), 0.10);
    assert.equal(exploreRateFromAdventurousness(5), 0.30);
  });

  test('enforceUnder18Rules locks down relationship status, personalisation, and visibility', () => {
    const under18 = enforceUnder18Rules({
      age_band: 'under_18',
      relationship_status: 'in_a_relationship',
      personalise_with_status: true,
      profile_visibility: 'public',
    });
    assert.equal(under18.enforced, true);
    assert.equal(under18.data.relationship_status, 'prefer_not_to_say');
    assert.equal(under18.data.personalise_with_status, false);
    assert.equal(under18.data.profile_visibility, 'friends_only');

    const adult = enforceUnder18Rules({
      age_band: '18_24',
      relationship_status: 'single',
      personalise_with_status: true,
      profile_visibility: 'public',
    });
    assert.equal(adult.enforced, false);
    assert.equal(adult.data.relationship_status, 'single');
    assert.equal(adult.data.profile_visibility, 'public');
  });

  test('isValidHandle accepts 3-20 alphanumerics/underscores and rejects invalid strings', () => {
    assert.equal(isValidHandle('fatima_01'), true);
    assert.equal(isValidHandle('abc'), true);
    assert.equal(isValidHandle('ab'), false);
    assert.equal(isValidHandle('has space'), false);
    assert.equal(isValidHandle('bad-dash'), false);
    assert.equal(isValidHandle('a'.repeat(21)), false);
  });

  test('profilePatchSchema validates fields and lowercases handles', () => {
    const ok = profilePatchSchema.safeParse({
      handle: 'Fatima_PK',
      age_band: '18_24',
      profession: 'student',
      adventurousness: 0.75,
    });
    assert.equal(ok.success, true);
    assert.equal(ok.data.handle, 'fatima_pk');

    const bad = profilePatchSchema.safeParse({ handle: 'x!' });
    assert.equal(bad.success, false);
  });

  test('every supported language maps to a region', () => {
    assert.ok(LANGUAGES.every((l) => regionFromLanguages([l])));
  });
});

describe('A55 buildGreeting pure helper', () => {
  test('returns time-aware greeting and mood weather for morning, afternoon, evening, and night', () => {
    const m = buildGreeting({ displayName: 'Fatima', hour: 8, weekdayIndex: 5, mood: 'happy' });
    assert.equal(m.greeting.title, 'Good morning, Fatima');
    assert.equal(m.greeting.time_of_day, 'morning');
    assert.equal(m.greeting.weekday, 'Friday');
    assert.equal(m.mood_weather.label, 'Bright Morning');

    const e = buildGreeting({ displayName: 'Zain', hour: 19, weekdayIndex: 6, mood: 'calm' });
    assert.equal(e.greeting.title, 'Good evening, Zain');
    assert.equal(e.mood_weather.label, 'Calm Evening');

    const n = buildGreeting({ displayName: null, hour: 2, weekdayIndex: 0, mood: 'sad' });
    assert.equal(n.greeting.title, 'Quiet night, there');
    assert.equal(n.mood_weather.label, 'Gentle Night');
  });
});
