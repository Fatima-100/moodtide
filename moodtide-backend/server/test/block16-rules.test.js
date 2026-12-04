/* Block 16 (A82-A88) pure unit tests: zero database or network needed.
   Location: moodtide-backend/server/test/block16-rules.test.js */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { findBlockedWord, makePlaylistSlug, discoverScore } from '../src/social-safety.js';
import { ALLOWED_ROOM_EMOJIS } from '../src/collab-rooms.js';

describe('A82-A85 social safety pure helpers', () => {
  test('findBlockedWord catches English/Urdu blocked terms case-insensitively', () => {
    const words = ['spammer', 'bakwas_abuse'];
    assert.equal(findBlockedWord('Hey SPAMMER click here', words), 'spammer');
    assert.equal(findBlockedWord('This is clean music', words), null);
  });

  test('makePlaylistSlug generates clean URL-safe slugs', () => {
    assert.equal(makePlaylistSlug('Rainy Lahore Nights!!', 'abc123'), 'rainy-lahore-nights-abc123');
    assert.equal(makePlaylistSlug('   ', 'xyz'), 'playlist-xyz');
  });

  test('discoverScore rewards recent likes & copies with time decay', () => {
    const fresh = discoverScore({ likes14d: 5, copies14d: 3, ageDays: 1 });
    const old = discoverScore({ likes14d: 5, copies14d: 3, ageDays: 20 });
    assert.ok(fresh > old);
  });

  test('Listening Rooms allow only fixed reaction emojis (no free chat)', () => {
    assert.ok(ALLOWED_ROOM_EMOJIS.includes('🌊'));
    assert.equal(ALLOWED_ROOM_EMOJIS.includes('free text'), false);
  });
});
