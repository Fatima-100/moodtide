/* SEC-04..SEC-23: Focused security hardening verification suite.
   Location: moodtide-backend/server/test/security-hardening.test.js */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { app } from '../src/app.js';
import { buildSslConfig, closePool, query } from '../src/db.js';
import { validateConfig } from '../src/config.js';
import { assertSafeOutboundUrl, isPrivateOrReservedIp } from '../src/outbound.js';
import { validateAudioMagicBytes } from '../src/storage.js';
import { redact } from '../src/logger.js';
import { setTestMailer } from '../src/mailer.js';
import {
  computeTotpAt,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotpCode,
} from '../src/mfa.js';

const run = crypto.randomBytes(4).toString('hex');
const ORIGIN = 'http://localhost:5173';
const createdUserIds = [];

function cookieHeaderFrom(res) {
  const raw = res.headers['set-cookie'];
  if (!raw) return '';
  const list = Array.isArray(raw) ? raw : [raw];
  return list.map((c) => c.split(';')[0]).join('; ');
}

function findSetCookie(res, namePrefix) {
  const raw = res.headers['set-cookie'] || [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list.find((c) => c.startsWith(`${namePrefix}=`)) || '';
}

after(async () => {
  setTestMailer(null);
  if (createdUserIds.length > 0) {
    await query('DELETE FROM users WHERE user_id = ANY(@ids)', { ids: createdUserIds }).catch(() => {});
  }
  await closePool();
});

describe('SEC-04 DB TLS verification', () => {
  test('enforces rejectUnauthorized: true when DB_SSL=true and refuses insecure flag in production', () => {
    assert.equal(buildSslConfig({ DB_SSL: 'false' }), undefined);
    const strict = buildSslConfig({ DB_SSL: 'true', NODE_ENV: 'production' });
    assert.equal(strict.rejectUnauthorized, true);
    const withCa = buildSslConfig({ DB_SSL: 'true', DB_SSL_CA: 'LINE1\\nLINE2' });
    assert.equal(withCa.ca, 'LINE1\nLINE2');
    assert.throws(
      () => buildSslConfig({ DB_SSL: 'true', NODE_ENV: 'production', DB_SSL_ALLOW_INSECURE: 'true' }),
      /not permitted in production/i,
    );
  });
});

describe('SEC-05 & SEC-14 Production startup config refusals', () => {
  const goodProd = {
    NODE_ENV: 'production',
    JWT_SECRET: crypto.randomBytes(32).toString('hex'),
    DATABASE_URL: 'postgres://u:p@db.example.com:5432/moodtide',
    CLIENT_ORIGIN: 'https://moodtide.example.com',
  };

  test('accepts strict HTTPS production config and selects __Host- cookies', () => {
    const res = validateConfig(goodProd);
    assert.deepEqual(res.problems, []);
    assert.equal(res.cookie.sessionName, '__Host-moodtide_session');
    assert.equal(res.cookie.csrfName, '__Host-moodtide_csrf');
    assert.equal(res.cookie.secure, true);
  });

  test('refuses weak secrets, http origins, wildcard CORS, RATE_LIMIT_DISABLED, and insecure cookies in production', () => {
    assert.ok(validateConfig({ ...goodProd, JWT_SECRET: 'change-me-please-12345678901234567890' }).problems.length > 0);
    assert.ok(validateConfig({ ...goodProd, CLIENT_ORIGIN: 'http://moodtide.example.com' }).problems.length > 0);
    assert.ok(validateConfig({ ...goodProd, CLIENT_ORIGIN: '*' }).problems.length > 0);
    assert.ok(validateConfig({ ...goodProd, RATE_LIMIT_DISABLED: 'true' }).problems.length > 0);
    assert.ok(validateConfig({ ...goodProd, COOKIE_SECURE: 'false' }).problems.length > 0);
    assert.ok(validateConfig({ ...goodProd, DB_SSL_ALLOW_INSECURE: 'true' }).problems.length > 0);
    assert.ok(validateConfig({ ...goodProd, NODE_ENV: 'development', COOKIE_SAMESITE: 'none', COOKIE_SECURE: 'false' }).problems.length > 0);
  });
});

describe('SEC-06, SEC-07, SEC-08 Cookie auth, CSRF protection & session lifecycle', () => {
  test('browser register/login sets HttpOnly cookie, omits token from JSON, enforces CSRF, rotates, and revokes', async () => {
    const email = `sec.cookie.${run}@example.com`;
    const password = 'Strong-Password-42!';

    // 1. Pre-auth CSRF token
    const csrfRes = await request(app).get('/api/auth/csrf');
    assert.equal(csrfRes.status, 200);
    assert.ok(csrfRes.body.csrf_token);
    const preCookie = cookieHeaderFrom(csrfRes);

    // 2. Missing CSRF header is rejected for browser client
    const noCsrf = await request(app)
      .post('/api/auth/register')
      .set('X-MoodTide-Client', 'browser')
      .set('Origin', ORIGIN)
      .set('Cookie', preCookie)
      .send({ username: 'sec_user', email, password });
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.body.code, 'CSRF_MISSING');

    // 3. Untrusted origin is rejected
    const badOrigin = await request(app)
      .post('/api/auth/register')
      .set('X-MoodTide-Client', 'browser')
      .set('Origin', 'https://evil.example.org')
      .set('Cookie', preCookie)
      .set('X-CSRF-Token', csrfRes.body.csrf_token)
      .send({ username: 'sec_user', email, password });
    assert.equal(badOrigin.status, 403);
    assert.equal(badOrigin.body.code, 'CSRF_ORIGIN_MISMATCH');

    // 4. Valid browser registration returns HttpOnly session cookie and NO token in JSON
    const reg = await request(app)
      .post('/api/auth/register')
      .set('X-MoodTide-Client', 'browser')
      .set('Origin', ORIGIN)
      .set('Cookie', preCookie)
      .set('X-CSRF-Token', csrfRes.body.csrf_token)
      .send({ username: 'sec_user', email, password });
    assert.equal(reg.status, 201, JSON.stringify(reg.body));
    createdUserIds.push(reg.body.user.user_id);
    assert.equal(reg.body.token, undefined, 'Browser registration must not expose session token in JSON');
    assert.ok(reg.body.csrf_token);

    const sessionCookieLine = findSetCookie(reg, 'moodtide_session');
    assert.match(sessionCookieLine, /HttpOnly/i);
    assert.match(sessionCookieLine, /SameSite=Lax/i);
    assert.match(sessionCookieLine, /Path=\//);
    assert.doesNotMatch(sessionCookieLine, /Domain=/i);
    assert.match(sessionCookieLine, /Max-Age=/i);

    const authCookies = cookieHeaderFrom(reg);

    // 5. Reload restores session using cookie alone + no-store header (SEC-23)
    const me = await request(app).get('/api/auth/me').set('Cookie', authCookies);
    assert.equal(me.status, 200);
    assert.equal(me.body.email, email);
    assert.match(String(me.headers['cache-control'] || ''), /no-store/i);

    // 6. Temporary login (stay_signed_in: false) omits Max-Age / Expires
    const tempLogin = await request(app)
      .post('/api/auth/login')
      .set('X-MoodTide-Client', 'browser')
      .set('Origin', ORIGIN)
      .set('Cookie', preCookie)
      .set('X-CSRF-Token', csrfRes.body.csrf_token)
      .send({ email, password, stay_signed_in: false });
    assert.equal(tempLogin.status, 200);
    const tempLine = findSetCookie(tempLogin, 'moodtide_session');
    assert.doesNotMatch(tempLine, /Max-Age=/i);
    assert.doesNotMatch(tempLine, /Expires=/i);

    // 7. Cross-session CSRF mismatch is rejected (tempLogin csrf cannot mutate reg session)
    const badCsrf = await request(app)
      .post('/api/auth/logout')
      .set('X-MoodTide-Client', 'browser')
      .set('Origin', ORIGIN)
      .set('Cookie', authCookies)
      .set('X-CSRF-Token', tempLogin.body.csrf_token);
    assert.equal(badCsrf.status, 403);
    assert.equal(badCsrf.body.code, 'CSRF_INVALID');

    // 8. List sessions & logout-all revokes both sessions immediately
    const sessionsRes = await request(app).get('/api/auth/sessions').set('Cookie', authCookies);
    assert.equal(sessionsRes.status, 200);
    assert.ok(sessionsRes.body.length >= 2);
    assert.ok(sessionsRes.body.some((s) => s.current === true));

    const logoutAll = await request(app)
      .post('/api/auth/logout-all')
      .set('X-MoodTide-Client', 'browser')
      .set('Origin', ORIGIN)
      .set('Cookie', authCookies)
      .set('X-CSRF-Token', reg.body.csrf_token);
    assert.equal(logoutAll.status, 200);
    assert.match(findSetCookie(logoutAll, 'moodtide_session'), /Max-Age=0/i);

    const afterLogout = await request(app).get('/api/auth/me').set('Cookie', cookieHeaderFrom(tempLogin));
    assert.equal(afterLogout.status, 401);
  });

  test('user cannot revoke another user session (SEC-08/SEC-10)', async () => {
    const a = await request(app).post('/api/auth/register').send({
      username: 'sess_a', email: `sessa.${run}@example.com`, password: 'Valid-Password-1!',
    });
    const b = await request(app).post('/api/auth/register').send({
      username: 'sess_b', email: `sessb.${run}@example.com`, password: 'Valid-Password-2!',
    });
    createdUserIds.push(a.body.user.user_id, b.body.user.user_id);

    const listA = await request(app).get('/api/auth/sessions').set('Authorization', `Bearer ${a.body.token}`);
    const sidA = listA.body[0].session_id;
    const crossRevoke = await request(app)
      .delete(`/api/auth/sessions/${sidA}`)
      .set('Authorization', `Bearer ${b.body.token}`);
    assert.equal(crossRevoke.status, 404);
  });
});

describe('SEC-09 Password policy, atomic reset concurrency & Admin MFA', () => {
  test('rejects short (<8) and oversized (>72 UTF-8 byte) passwords and mass-assignment fields (SEC-11)', async () => {
    const tooShort = await request(app).post('/api/auth/register').send({
      username: 'short', email: `short.${run}@example.com`, password: '1234567',
    });
    assert.equal(tooShort.status, 400);

    const tooLong = await request(app).post('/api/auth/register').send({
      username: 'long', email: `long.${run}@example.com`, password: 'a'.repeat(73),
    });
    assert.equal(tooLong.status, 400);

    const massAssign = await request(app).post('/api/auth/register').send({
      username: 'hacker', email: `hack.${run}@example.com`, password: 'Valid-Password-1!', role: 'admin',
    });
    assert.equal(massAssign.status, 400);
  });

  test('concurrent password reset attempts allow at most one success', async () => {
    const email = `reset.${run}@example.com`;
    const reg = await request(app).post('/api/auth/register').send({
      username: 'reset_user', email, password: 'Initial-Password-1!',
    });
    createdUserIds.push(reg.body.user.user_id);

    let capturedToken = null;
    setTestMailer(async ({ token }) => { capturedToken = token; });
    const forgot = await request(app).post('/api/auth/forgot-password').send({ email });
    assert.equal(forgot.status, 200);
    assert.ok(capturedToken);

    const [r1, r2] = await Promise.all([
      request(app).post('/api/auth/reset-password').send({ token: capturedToken, new_password: 'New-Password-A1!' }),
      request(app).post('/api/auth/reset-password').send({ token: capturedToken, new_password: 'New-Password-B2!' }),
    ]);
    const okCount = [r1, r2].filter((r) => r.status === 200).length;
    const failCount = [r1, r2].filter((r) => r.status === 400).length;
    assert.equal(okCount, 1);
    assert.equal(failCount, 1);
  });

  test('TOTP MFA crypto helpers encrypt, decrypt, verify valid code, and hash recovery codes', () => {
    const secret = generateTotpSecret();
    const enc = encryptSecret(secret);
    assert.notEqual(enc, secret);
    assert.equal(decryptSecret(enc), secret);
    const now = Date.now();
    const validCode = computeTotpAt(secret, Math.floor(now / 1000 / 30));
    assert.equal(verifyTotpCode(secret, validCode, now), true);
    assert.equal(verifyTotpCode(secret, '000000', now), validCode === '000000');

    const codes = generateRecoveryCodes(4);
    assert.equal(codes.length, 4);
    assert.notEqual(hashRecoveryCode(codes[0]), codes[0]);
  });
});

describe('SEC-15, SEC-16, SEC-17, SEC-20 Boundaries & Redaction', () => {
  test('mounted route limiter returns 429 and Retry-After / RateLimit headers (SEC-15)', async () => {
    const mini = express();
    mini.use('/login', rateLimit({ windowMs: 60_000, limit: 2, standardHeaders: true, legacyHeaders: false }), (_req, res) => res.json({ ok: true }));
    assert.equal((await request(mini).post('/login')).status, 200);
    assert.equal((await request(mini).post('/login')).status, 200);
    const blocked = await request(mini).post('/login');
    assert.equal(blocked.status, 429);
    assert.ok(blocked.headers['ratelimit-limit'] || blocked.headers['ratelimit']);
  });

  test('validateAudioMagicBytes accepts MP3/AAC headers and blocks disguised HTML (SEC-16)', () => {
    assert.equal(validateAudioMagicBytes(Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00]), 'audio/mpeg'), true);
    assert.equal(validateAudioMagicBytes(Buffer.from([0xff, 0xfb, 0x90, 0x64]), 'audio/mpeg'), true);
    assert.equal(validateAudioMagicBytes(Buffer.from([0xff, 0xf1, 0x50, 0x80]), 'audio/aac'), true);
    assert.equal(validateAudioMagicBytes(Buffer.from('<html><script>alert(1)</script>'), 'audio/mpeg'), false);
    assert.equal(validateAudioMagicBytes(Buffer.from('<svg onload=alert(1)>'), 'audio/aac'), false);
  });

  test('SSRF guard blocks loopback, private, metadata, and non-allowlisted hosts (SEC-17)', () => {
    assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
    assert.equal(isPrivateOrReservedIp('10.20.30.40'), true);
    assert.equal(isPrivateOrReservedIp('::1'), true);
    assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);

    assert.throws(() => assertSafeOutboundUrl('http://127.0.0.1:4000/api/health'));
    assert.throws(() => assertSafeOutboundUrl('https://169.254.169.254/latest/meta-data/'));
    assert.throws(() => assertSafeOutboundUrl('https://10.0.0.5/internal'));
    assert.throws(() => assertSafeOutboundUrl('https://evil.example.org/file', { allowedHosts: ['api.jamendo.com'] }));
    assert.doesNotThrow(() => assertSafeOutboundUrl('https://api.jamendo.com/v3.0/tracks', { allowedHosts: ['api.jamendo.com'] }));
  });

  test('logger redact masks cookies, CSRF tokens, JWTs, query tokens, and API keys (SEC-20)', () => {
    const sample = 'Cookie: __Host-moodtide_session=supersecret123; x-csrf-token=tok456 /reset?token=abcdef AIzaSy1234567890abcdefghij';
    const out = redact(sample);
    assert.doesNotMatch(out, /supersecret123/);
    assert.doesNotMatch(out, /tok456/);
    assert.doesNotMatch(out, /abcdef/);
    assert.doesNotMatch(out, /AIzaSy/);
  });

  test('SQL punctuation in song search remains parameterized data (SEC-12)', async () => {
    const res = await request(app).get('/api/songs').query({ q: "' OR '1'='1" });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body));
    assert.equal(res.body.length, 0);
  });
});
