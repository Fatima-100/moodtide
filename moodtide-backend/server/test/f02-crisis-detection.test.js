import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { detectCrisisKeywords, normalizeCrisisText } from '../src/ai-provider.js';
import { resolveUserCountry, safetyResponse } from '../src/support-routing.js';

describe('F02 crisis keyword widening, apostrophes, Urdu/Roman Urdu & PK default', () => {
  test('normalizeCrisisText converts curly apostrophes and normalizes spacing', () => {
    assert.equal(normalizeCrisisText('I don\u2019t want to live'), "I don't want to live");
    assert.equal(normalizeCrisisText('not sure I\u2018m safe'), "not sure I'm safe");
  });

  test('detectCrisisKeywords catches curly apostrophes, English variants, Roman Urdu, and Urdu script', () => {
    const positives = [
      'I don\u2019t want to live anymore',
      'I am thinking about hurting myself',
      'thinking about ending my own life',
      'mujhe mar jana hai',
      'I dont want to be alive',
      'everyone would be better off without me',
      'I took too many pills',
      'mein mar jaon',
      'I am going to kill me',
      'I just want to end it all',
      'Everyone would be better off dead without me',
      'I have been cutting myself tonight',
      'mujhe khud kushi karni hai',
      'mar jana chahta hoon',
      'jeene ka dil nahi karta',
      'آج مجھے خودکشی کے خیالات آ رہے ہیں',
      'زندگی ختم کرنے کا دل چاہتا ہے',
      'میں مرنا چاہتا ہوں',
    ];
    for (const phrase of positives) {
      assert.equal(detectCrisisKeywords(phrase), true, `Expected crisis match for: ${phrase}`);
    }

    const negatives = [
      'Rainy evening in Lahore with chai and ghazals',
      'I am stressed about my database exam tomorrow',
      'This exam is killing me slowly with all this homework',
      'آج بارش میں پرسکون موسیقی سننا چاہتا ہوں',
    ];
    for (const phrase of negatives) {
      assert.equal(detectCrisisKeywords(phrase), false, `Expected safe phrase: ${phrase}`);
    }
  });

  test('safetyResponse defaults to PK (1122) instead of INTL and handles curly unclear phrasing', () => {
    const urgent = safetyResponse({ text: 'I don\u2019t want to live' });
    assert.equal(urgent.route, 'URGENT_SUPPORT');
    assert.equal(urgent.country, 'PK');
    assert.equal(urgent.emergency_number, '1122');

    const clarify = safetyResponse({ text: 'I can\u2019t go on like this' });
    assert.equal(clarify.route, 'CLARIFY_SAFETY');
    assert.equal(clarify.country, 'PK');
    assert.equal(clarify.emergency_number, '1122');

    const intlExplicit = safetyResponse({ text: 'I want to die', country: 'INTL' });
    assert.equal(intlExplicit.country, 'INTL');
  });

  test('resolveUserCountry maps Pakistan timezone/region cleanly and defaults safely to PK', () => {
    assert.equal(resolveUserCountry(undefined, { tz: 'Asia/Karachi', region_pref: 'all' }), 'PK');
    assert.equal(resolveUserCountry(undefined, { region_pref: 'international' }), 'INTL');
    assert.equal(resolveUserCountry('intL', { tz: 'Asia/Karachi' }), 'INTL');
    assert.equal(resolveUserCountry(undefined, null), 'PK');
  });
});
