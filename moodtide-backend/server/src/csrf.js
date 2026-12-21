/**
 * SEC-06 & SEC-07: Zero-dependency cookie serialization, parsing, and CSRF protection.
 *
 * - Production cookies use the __Host- prefix (Secure, Path=/, no Domain attribute).
 * - Session cookies are always HttpOnly and SameSite=Lax (configurable to Strict/None+Secure).
 * - Persistent (remember-me) sessions set Max-Age; temporary logins omit Max-Age/Expires.
 * - Authenticated cookie mutations verify a session-bound synchronizer token (SHA-256 hash stored
 *   in auth_sessions.csrf_secret_hash) via crypto.timingSafeEqual.
 * - Pre-auth browser mutations (login/register/forgot/reset) verify an HMAC-signed double-submit
 *   CSRF cookie + X-CSRF-Token header.
 * - Non-browser Bearer-token clients (no session cookie, no X-MoodTide-Client: browser header)
 *   and anonymous zero-cookie class-room guest routes are explicitly documented and exempted.
 */
import crypto from 'node:crypto';
import { config } from './config.js';
import { query } from './db.js';
import { HttpError, sha256 } from './util.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function sameSiteHeader(val) {
  const s = String(val || 'lax').toLowerCase();
  if (s === 'strict') return 'Strict';
  if (s === 'none') return 'None';
  return 'Lax';
}

export function timingSafeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length || a.length === 0) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

export function parseCookies(cookieHeader) {
  const out = Object.create(null);
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

export function serializeCookie(name, value, { httpOnly = false, secure = config.cookie.secure, sameSite = config.cookie.sameSite, path = '/', maxAge } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, `SameSite=${sameSiteHeader(sameSite)}`];
  if (typeof maxAge === 'number' && Number.isFinite(maxAge)) {
    parts.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`);
  }
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  // Intentionally NEVER emit Domain so __Host- cookies remain strictly host-only.
  return parts.join('; ');
}

export function appendSetCookie(res, cookieStr) {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) res.setHeader('Set-Cookie', [cookieStr]);
  else if (Array.isArray(prev)) res.setHeader('Set-Cookie', [...prev, cookieStr]);
  else res.setHeader('Set-Cookie', [String(prev), cookieStr]);
}

export function signPreAuthCsrf(nonce, secret = config.jwtSecret) {
  const mac = crypto.createHmac('sha256', `csrf:${secret}`).update(nonce).digest('base64url');
  return `${nonce}.${mac}`;
}

export function verifyPreAuthCsrf(token, secret = config.jwtSecret) {
  if (typeof token !== 'string') return false;
  const dot = token.indexOf('.');
  if (dot <= 10 || dot >= token.length - 10) return false;
  const nonce = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', `csrf:${secret}`).update(nonce).digest('base64url');
  return timingSafeEqualHex(sig, expected);
}

export function createCsrfToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function issuePreAuthCsrfCookie(_req, res) {
  const nonce = crypto.randomBytes(24).toString('base64url');
  const token = signPreAuthCsrf(nonce);
  appendSetCookie(
    res,
    serializeCookie(config.cookie.csrfName, token, {
      httpOnly: false, // readable by same-origin SPA to mirror in X-CSRF-Token if needed
      secure: config.cookie.secure,
      sameSite: config.cookie.sameSite,
      path: '/',
      maxAge: 24 * 60 * 60,
    }),
  );
  return token;
}

export function setAuthCookies(res, { sessionToken, csrfToken, persistent, maxAgeSec }) {
  appendSetCookie(
    res,
    serializeCookie(config.cookie.sessionName, sessionToken, {
      httpOnly: true,
      secure: config.cookie.secure,
      sameSite: config.cookie.sameSite,
      path: '/',
      // SEC-06: Temporary login omits Max-Age/Expires; remember-me sets explicit Max-Age.
      maxAge: persistent ? maxAgeSec : undefined,
    }),
  );
  appendSetCookie(
    res,
    serializeCookie(config.cookie.csrfName, csrfToken, {
      httpOnly: false,
      secure: config.cookie.secure,
      sameSite: config.cookie.sameSite,
      path: '/',
      maxAge: persistent ? maxAgeSec : undefined,
    }),
  );
}

export function clearAuthCookies(res) {
  appendSetCookie(
    res,
    serializeCookie(config.cookie.sessionName, '', {
      httpOnly: true,
      secure: config.cookie.secure,
      sameSite: config.cookie.sameSite,
      path: '/',
      maxAge: 0,
    }),
  );
  appendSetCookie(
    res,
    serializeCookie(config.cookie.csrfName, '', {
      httpOnly: false,
      secure: config.cookie.secure,
      sameSite: config.cookie.sameSite,
      path: '/',
      maxAge: 0,
    }),
  );
}

function originMatchesAllowlist(req) {
  const originHeader = req.headers.origin;
  if (originHeader) {
    const clean = String(originHeader).trim().replace(/\/+$/, '');
    return config.clientOrigins.includes(clean);
  }
  const referer = req.headers.referer;
  if (referer) {
    try {
      const refOrigin = new URL(String(referer)).origin;
      return config.clientOrigins.includes(refOrigin);
    } catch {
      return false;
    }
  }
  return true;
}

function isExemptPath(path) {
  if (path === '/api/health' || path === '/api/health/live' || path === '/api/features') return true;
  // Anonymous class-room guest endpoints use room-scoped Bearer JWTs with credentials: 'omit' (zero cookies)
  if (/^\/api\/class-rooms\/code\//.test(path)) return true;
  if (/^\/api\/class-rooms\/[^/]+\/vote$/.test(path)) return true;
  return false;
}

/**
 * SEC-07: Global CSRF middleware mounted on /api.
 */
export async function csrfProtection(req, _res, next) {
  try {
    if (SAFE_METHODS.has(req.method)) return next();
    const path = String(req.originalUrl || req.url || '').split('?')[0];
    if (isExemptPath(path)) return next();

    const cookies = parseCookies(req.headers.cookie);
    const sessionCookie = cookies[config.cookie.sessionName];
    const isBrowserClient = String(req.headers['x-moodtide-client'] || '').toLowerCase() === 'browser';
    const hasBearerHeader = /^Bearer\s+.+/i.test(String(req.headers.authorization || ''));

    // Non-browser Bearer API clients (without a session cookie and not flagged as browser) bypass cookie CSRF.
    if (!sessionCookie && !isBrowserClient && hasBearerHeader) return next();
    // Direct non-browser API scripts hitting login/register/etc. without cookies or browser marker also pass.
    if (!sessionCookie && !isBrowserClient) return next();

    // 1. Defence-in-depth Origin / Referer check
    if (!originMatchesAllowlist(req)) {
      return next(Object.assign(new HttpError(403, 'Untrusted request origin'), { code: 'CSRF_ORIGIN_MISMATCH' }));
    }

    // 2. Require X-CSRF-Token header
    const headerToken = String(req.headers['x-csrf-token'] || '').trim();
    if (!headerToken) {
      return next(Object.assign(new HttpError(403, 'Missing CSRF token'), { code: 'CSRF_MISSING' }));
    }

    // 3. Authenticated cookie session -> verify SHA-256 hash stored server-side on auth_sessions
    if (sessionCookie) {
      let csrfHash = req.session?.csrfSecretHash || null;
      if (!csrfHash) {
        const [row] = await query(
          `SELECT csrf_secret_hash FROM auth_sessions
           WHERE token_hash = @h AND is_revoked = false AND expires_at > now()`,
          { h: sha256(sessionCookie) },
        );
        csrfHash = row?.csrf_secret_hash || null;
      }
      if (csrfHash) {
        if (!timingSafeEqualHex(sha256(headerToken), csrfHash)) {
          return next(Object.assign(new HttpError(403, 'Invalid CSRF token'), { code: 'CSRF_INVALID' }));
        }
        return next();
      }
      // If session cookie is stale/revoked, fall through to pre-auth verification for login/register/logout
    }

    // 4. Pre-auth browser double-submit verification
    const csrfCookie = cookies[config.cookie.csrfName];
    if (!csrfCookie || !timingSafeEqualHex(headerToken, csrfCookie) || !verifyPreAuthCsrf(headerToken)) {
      return next(Object.assign(new HttpError(403, 'Invalid CSRF token'), { code: 'CSRF_INVALID' }));
    }
    return next();
  } catch (err) {
    return next(err);
  }
}
