import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  autoImportFromAudius,
  autoImportFromYouTube,
  checkAndConsumeImportQuota,
  clearAutoImportCooldown,
} from '../src/auto-import.js';
import {
  checkAndConsumeSearchAiQuota,
  resetSearchAiQuotas,
} from '../src/ai-provider.js';

describe('N01 & N02: Search auto-import auth/review hold & daily AI search caps', () => {
  const prevEnv = {};
  beforeEach(() => {
    prevEnv.SEARCH_AI_DAILY_USER_CAP = process.env.SEARCH_AI_DAILY_USER_CAP;
    prevEnv.SEARCH_AI_DAILY_IP_CAP = process.env.SEARCH_AI_DAILY_IP_CAP;
    prevEnv.AUTO_IMPORT_DAILY_USER_CAP = process.env.AUTO_IMPORT_DAILY_USER_CAP;
    prevEnv.AUTO_IMPORT_DAILY_IP_CAP = process.env.AUTO_IMPORT_DAILY_IP_CAP;
    prevEnv.YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY;
    clearAutoImportCooldown();
    resetSearchAiQuotas();
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    clearAutoImportCooldown();
    resetSearchAiQuotas();
  });

  test('N01: anonymous callers cannot trigger Audius or YouTube auto-import', async () => {
    let fetchCalled = false;
    const spyFetch = async () => { fetchCalled = true; throw new Error('Should not be called'); };
    process.env.YOUTUBE_API_KEY = 'fake-test-key';

    const aud = await autoImportFromAudius('some obscure track', { fetchImpl: spyFetch });
    assert.equal(aud.skipped, 'auth_required');
    assert.equal(aud.imported, 0);
    assert.equal(aud.pending_review, 0);

    const yt = await autoImportFromYouTube('some obscure track', { fetchImpl: spyFetch });
    assert.equal(yt.skipped, 'auth_required');
    assert.equal(yt.imported, 0);
    assert.equal(yt.pending_review, 0);

    assert.equal(fetchCalled, false, 'External APIs must not be called for anonymous search');
  });

  test('N01: daily per-user and per-IP import quotas block rephrased queries', async () => {
    process.env.AUTO_IMPORT_DAILY_USER_CAP = '2';
    process.env.AUTO_IMPORT_DAILY_IP_CAP = '3';
    const fixedNow = new Date('2026-12-15T12:00:00Z');

    assert.equal(checkAndConsumeImportQuota({ userId: 'u1', ip: '10.0.0.1', now: fixedNow }).allowed, true);
    assert.equal(checkAndConsumeImportQuota({ userId: 'u1', ip: '10.0.0.1', now: fixedNow }).allowed, true);
    const thirdUser = checkAndConsumeImportQuota({ userId: 'u1', ip: '10.0.0.1', now: fixedNow });
    assert.equal(thirdUser.allowed, false);
    assert.equal(thirdUser.reason, 'user_daily_cap');

    // Different user on same IP hits IP cap after 1 more
    assert.equal(checkAndConsumeImportQuota({ userId: 'u2', ip: '10.0.0.1', now: fixedNow }).allowed, true);
    const fourthIp = checkAndConsumeImportQuota({ userId: 'u2', ip: '10.0.0.1', now: fixedNow });
    assert.equal(fourthIp.allowed, false);
    assert.equal(fourthIp.reason, 'ip_daily_cap');
  });

  test('N02: daily per-user and per-IP AI lyric search caps return clear user message when reached', () => {
    process.env.SEARCH_AI_DAILY_USER_CAP = '2';
    process.env.SEARCH_AI_DAILY_IP_CAP = '3';
    const fixedNow = new Date('2026-12-15T12:00:00Z');

    const r1 = checkAndConsumeSearchAiQuota({ userId: 'u1', ip: '10.0.0.9', now: fixedNow });
    assert.equal(r1.allowed, true);
    assert.equal(r1.remaining_user, 1);

    const r2 = checkAndConsumeSearchAiQuota({ userId: 'u1', ip: '10.0.0.9', now: fixedNow });
    assert.equal(r2.allowed, true);
    assert.equal(r2.remaining_user, 0);

    const r3 = checkAndConsumeSearchAiQuota({ userId: 'u1', ip: '10.0.0.9', now: fixedNow });
    assert.equal(r3.allowed, false);
    assert.equal(r3.reason, 'user_daily_cap');
    assert.match(r3.message, /daily AI lyric search limit/i);

    // Second user on same IP uses the 3rd IP slot, 4th call blocked by IP cap
    assert.equal(checkAndConsumeSearchAiQuota({ userId: 'u2', ip: '10.0.0.9', now: fixedNow }).allowed, true);
    const r5 = checkAndConsumeSearchAiQuota({ userId: 'u3', ip: '10.0.0.9', now: fixedNow });
    assert.equal(r5.allowed, false);
    assert.equal(r5.reason, 'ip_daily_cap');
    assert.match(r5.message, /daily AI lyric search limit/i);
  });
});
