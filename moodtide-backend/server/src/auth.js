import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Router } from 'express';
import { query, withTx } from './db.js';
import { HttpError, audit, newId, sha256, wrap } from './util.js';
import { config } from './config.js';
import { tryNormalizeTimeZone, DEFAULT_TZ } from './tz.js';
import { startFreeSubscription } from './plans.js';
import { redeemInvite } from './beta.js';
import { sendPasswordResetEmail } from './mailer.js';
import {
  clearAuthCookies,
  createCsrfToken,
  issuePreAuthCsrfCookie,
  parseCookies,
  setAuthCookies,
  serializeCookie,
  appendSetCookie,
  timingSafeEqualHex,
} from './csrf.js';
import {
  buildOtpAuthUri,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotpCode,
} from './mfa.js';
import {
  validateBody,
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  mfaVerifySchema,
} from './schemas.js';

const SECRET = config.jwtSecret; // validated at startup (config.js): no built-in fallback
const SESSION_DAYS_LONG = 7;
const SESSION_HOURS_TEMP = 24;
const INACTIVITY_MINUTES_TEMP = 120;
const INACTIVITY_DAYS_LONG = 7;
const RESET_TTL_MINUTES = 15;

function readSessionCredential(req) {
  const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (bearer) return { raw: bearer, source: 'bearer' };
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[config.cookie.sessionName];
  if (cookieToken) return { raw: String(cookieToken), source: 'cookie' };
  return null;
}

function isBrowserClient(req) {
  return String(req.headers['x-moodtide-client'] || '').toLowerCase() === 'browser';
}

function isInactive(session) {
  const lastSeenMs = session.last_seen_at ? new Date(session.last_seen_at).getTime() : Date.now();
  const idleMs = Date.now() - lastSeenMs;
  const maxIdleMs =
    session.auth_type === 'cookie'
      ? INACTIVITY_MINUTES_TEMP * 60 * 1000
      : INACTIVITY_DAYS_LONG * 24 * 60 * 60 * 1000;
  return Number.isFinite(lastSeenMs) && idleMs > maxIdleMs;
}

async function resolveSession(req) {
  const cred = readSessionCredential(req);
  if (!cred) return null;

  let jwtPayload = null;
  if (cred.source === 'bearer') {
    try {
      jwtPayload = jwt.verify(cred.raw, SECRET);
    } catch {
      return { error: 'Invalid or expired token' };
    }
  }

  const [session] = await query(
    `SELECT s.session_id, s.user_id, s.auth_type, s.csrf_secret_hash, s.last_seen_at,
            s.expires_at, r.role_name
     FROM Auth_Sessions s
     JOIN Users u ON u.user_id = s.user_id
     JOIN Roles r ON r.role_id = u.role_id
     WHERE s.token_hash = @h AND s.is_revoked = false AND s.expires_at > now()`,
    { h: sha256(cred.raw) },
  );
  if (!session) return { error: 'Session revoked or expired' };

  // SEC-08: Bind JWT subject strictly to DB session owner
  if (jwtPayload && session.user_id != null && String(jwtPayload.sub) !== String(session.user_id)) {
    return { error: 'Session identity mismatch' };
  }

  // SEC-08: Enforce inactivity timeout for cookie sessions (long remember-me sessions have 7d idle window)
  const createdMs = session.last_seen_at ? new Date(session.last_seen_at).getTime() : Date.now();
  const expiresMs = session.expires_at ? new Date(session.expires_at).getTime() : Date.now();
  const isRememberMe = expiresMs - Date.now() > SESSION_HOURS_TEMP * 3600 * 1000;
  if (session.auth_type === 'cookie' && !isRememberMe && isInactive(session)) {
    await query(
      `UPDATE auth_sessions SET is_revoked = true, revoked_at = now(), revoked_reason = 'inactivity'
       WHERE session_id = @sid`,
      { sid: session.session_id },
    );
    return { error: 'Session expired due to inactivity' };
  }

  // Touch last_seen_at at most once per minute to avoid excessive writes
  if (Date.now() - createdMs > 60_000) {
    query('UPDATE auth_sessions SET last_seen_at = now() WHERE session_id = @sid', { sid: session.session_id }).catch(() => {});
  }

  return {
    user: { id: session.user_id ?? jwtPayload?.sub, role: session.role_name || jwtPayload?.role },
    session: {
      id: session.session_id,
      authType: session.auth_type || cred.source,
      csrfSecretHash: session.csrf_secret_hash || null,
    },
    token: cred.raw,
  };
}

/** Reads Bearer JWT or HttpOnly opaque session cookie, checking DB revocation, expiry, and role. */
export const requireAuth = wrap(async (req, _res, next) => {
  const resolved = await resolveSession(req);
  if (!resolved) throw new HttpError(401, 'Missing token');
  if (resolved.error) throw new HttpError(401, resolved.error);
  req.user = resolved.user;
  req.session = resolved.session;
  req.token = resolved.token;
  next();
});

export const requireAdmin = (req, _res, next) =>
  req.user?.role === 'admin' ? next() : next(new HttpError(403, 'Admin only'));

/** Populates req.user & req.session if a valid non-revoked credential is present; otherwise continues anonymously. */
export const optionalAuth = wrap(async (req, _res, next) => {
  const resolved = await resolveSession(req);
  if (resolved && !resolved.error) {
    req.user = resolved.user;
    req.session = resolved.session;
    req.token = resolved.token;
  } else {
    req.user = null;
    req.session = null;
  }
  next();
});

async function startSession(userId, role, staySignedIn = true, { mode = 'bearer', req = null } = {}) {
  const maxAgeSec = staySignedIn
    ? SESSION_DAYS_LONG * 24 * 60 * 60
    : SESSION_HOURS_TEMP * 60 * 60;
  const sessionToken =
    mode === 'cookie'
      ? crypto.randomBytes(32).toString('base64url') // SEC-06: opaque CSPRNG session identifier
      : jwt.sign({ sub: userId, role }, SECRET, { expiresIn: staySignedIn ? `${SESSION_DAYS_LONG}d` : `${SESSION_HOURS_TEMP}h` });
  const csrfToken = createCsrfToken();
  const userAgent = req ? String(req.headers['user-agent'] || '').slice(0, 200) : null;
  const ipHint = req?.ip ? sha256(String(req.ip)).slice(0, 16) : null;

  await query(
    `INSERT INTO auth_sessions
       (session_id, user_id, token_hash, created_at, expires_at, is_revoked, last_seen_at, auth_type, csrf_secret_hash, ip_hint, user_agent)
     VALUES
       (@id, @u, @h, now(), now() + make_interval(secs => @sec), false, now(), @at, @ch, @ip, @ua)`,
    {
      id: newId('ses'),
      u: userId,
      h: sha256(sessionToken),
      sec: maxAgeSec,
      at: mode,
      ch: sha256(csrfToken),
      ip: ipHint,
      ua: userAgent,
    },
  );
  return { sessionToken, csrfToken, maxAgeSec };
}

/** SEC-08: Purge expired and long-revoked sessions (> 24h past expiry/revocation). */
export async function cleanupExpiredSessions() {
  const deleted = await query(
    `DELETE FROM auth_sessions
     WHERE expires_at < now() - interval '24 hours'
        OR (is_revoked = true AND COALESCE(revoked_at, created_at) < now() - interval '24 hours')`,
  );
  return { deleted_sessions: deleted.length };
}

const publicUser = (u) => ({
  user_id: u.user_id,
  username: u.username,
  email: u.email,
  role: u.role_name,
  experiment_group: u.experiment_group,
  tz: u.tz,
});

export const authRouter = Router();

/** SEC-07: Issue pre-auth double-submit CSRF token, or rotate CSRF token bound to the active cookie session. */
authRouter.get('/csrf', optionalAuth, wrap(async (req, res) => {
  if (req.session?.id && req.session.authType === 'cookie') {
    const csrfToken = createCsrfToken();
    await query(
      'UPDATE auth_sessions SET csrf_secret_hash = @ch WHERE session_id = @sid',
      { ch: sha256(csrfToken), sid: req.session.id },
    );
    appendSetCookie(
      res,
      serializeCookie(config.cookie.csrfName, csrfToken, {
        httpOnly: false,
        secure: config.cookie.secure,
        sameSite: config.cookie.sameSite,
        path: '/',
      }),
    );
    return res.json({ csrf_token: csrfToken });
  }
  const csrfToken = issuePreAuthCsrfCookie(req, res);
  return res.json({ csrf_token: csrfToken });
}));

authRouter.post('/register', validateBody(registerSchema), wrap(async (req, res) => {
  const { username, email, password, tz, invite_code } = req.body || {};
  const userId = newId('usr');
  const group = Math.random() < 0.5 ? 'A' : 'B';
  const zone = (await tryNormalizeTimeZone(tz)) ?? DEFAULT_TZ;
  await withTx(async (tx) => {
    await query(
      `INSERT INTO Users (user_id, role_id, username, email, password_hash, experiment_group, tz, created_at)
       VALUES (@id, 'rol_2', @n, @e, @p, @g, @tz, now())`,
      { id: userId, n: username, e: email.toLowerCase(), p: bcrypt.hashSync(password, 10), g: group, tz: zone },
      tx,
    );
    await audit(tx, userId, 'Users', userId, 'INSERT', null, { email: email.toLowerCase(), group });
    await redeemInvite(tx, userId, invite_code);
    await startFreeSubscription(tx, userId);
  });

  const browserMode = isBrowserClient(req);
  const { sessionToken, csrfToken, maxAgeSec } = await startSession(userId, 'user', true, {
    mode: browserMode ? 'cookie' : 'bearer',
    req,
  });
  const user = { user_id: userId, username, email: email.toLowerCase(), role: 'user', experiment_group: group, tz: zone };

  if (browserMode) {
    setAuthCookies(res, { sessionToken, csrfToken, persistent: true, maxAgeSec });
    return res.status(201).json({ user, csrf_token: csrfToken });
  }
  res.status(201).json({ token: sessionToken, user, csrf_token: csrfToken });
}));

authRouter.post('/login', validateBody(loginSchema), wrap(async (req, res) => {
  const { email, password, tz, stay_signed_in = true, mfa_code } = req.body || {};
  const [u] = await query(
    `SELECT u.*, r.role_name FROM Users u JOIN Roles r ON r.role_id = u.role_id WHERE lower(u.email) = @e`,
    { e: String(email || '').toLowerCase() },
  );
  if (!u || !bcrypt.compareSync(String(password || ''), u.password_hash)) {
    throw new HttpError(401, 'Invalid email or password');
  }

  // SEC-09: Enforce MFA when enabled on the account (admins or opted-in accounts)
  const [mfa] = await query(
    'SELECT totp_secret_enc, enabled, recovery_code_hashes FROM user_mfa WHERE user_id = @u AND enabled = true',
    { u: u.user_id },
  );
  if (mfa) {
    if (!mfa_code) {
      return res.status(401).json({ error: 'MFA verification code required', code: 'MFA_REQUIRED' });
    }
    const secret = decryptSecret(mfa.totp_secret_enc);
    const validTotp = verifyTotpCode(secret, mfa_code);
    let validRecovery = false;
    if (!validTotp && Array.isArray(mfa.recovery_code_hashes)) {
      const codeHash = hashRecoveryCode(mfa_code);
      const matchIdx = mfa.recovery_code_hashes.findIndex((h) => timingSafeEqualHex(h, codeHash));
      if (matchIdx !== -1) {
        validRecovery = true;
        const remaining = mfa.recovery_code_hashes.filter((_h, idx) => idx !== matchIdx);
        await query('UPDATE user_mfa SET recovery_code_hashes = @r WHERE user_id = @u', {
          r: remaining,
          u: u.user_id,
        });
      }
    }
    if (!validTotp && !validRecovery) {
      throw new HttpError(401, 'Invalid MFA verification code');
    }
  }

  const zone = await tryNormalizeTimeZone(tz);
  await query('UPDATE Users SET last_login = now(), tz = COALESCE(@z, tz) WHERE user_id = @u', {
    u: u.user_id,
    z: zone,
  });

  // SEC-08: Always mint a fresh session identifier on login (defeats session fixation)
  const browserMode = isBrowserClient(req);
  const { sessionToken, csrfToken, maxAgeSec } = await startSession(u.user_id, u.role_name, stay_signed_in, {
    mode: browserMode ? 'cookie' : 'bearer',
    req,
  });
  const user = publicUser({ ...u, tz: zone ?? u.tz });

  if (browserMode) {
    setAuthCookies(res, { sessionToken, csrfToken, persistent: Boolean(stay_signed_in), maxAgeSec });
    return res.json({ user, csrf_token: csrfToken });
  }
  if (req.headers['x-set-cookie'] === 'true') {
    setAuthCookies(res, { sessionToken, csrfToken, persistent: Boolean(stay_signed_in), maxAgeSec });
  }
  res.json({ token: sessionToken, user, csrf_token: csrfToken });
}));

// A54: Request password reset link (always returns 200 to prevent email enumeration)
authRouter.post('/forgot-password', validateBody(forgotPasswordSchema), wrap(async (req, res) => {
  const email = req.body.email.toLowerCase();
  const [u] = await query('SELECT user_id, email FROM users WHERE lower(email) = @e', { e: email });
  if (u) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const hash = sha256(rawToken);
    await withTx(async (tx) => {
      // F07: Cancel any older unused reset tokens for this user
      await query(
        'UPDATE password_resets SET used_at = now() WHERE user_id = @u AND used_at IS NULL',
        { u: u.user_id },
        tx,
      );
      await query(
        `INSERT INTO password_resets (token_hash, user_id, expires_at, created_at)
         VALUES (@h, @u, now() + make_interval(mins => @m), now())`,
        { h: hash, u: u.user_id, m: RESET_TTL_MINUTES },
        tx,
      );
    });
    const origin = config.clientOrigins[0] || 'http://localhost:5173';
    const resetUrl = `${origin}/reset-password?token=${encodeURIComponent(rawToken)}`;
    await sendPasswordResetEmail({ to: u.email, resetUrl, token: rawToken });
  }
  res.json({ ok: true, message: 'If an account exists for that email, a password reset link has been sent.' });
}));

// SEC-09: Atomic single-use password reset & full session revocation
authRouter.post('/reset-password', validateBody(resetPasswordSchema), wrap(async (req, res) => {
  const { token, new_password } = req.body;
  const hash = sha256(token);

  await withTx(async (tx) => {
    // Atomic UPDATE ... RETURNING prevents concurrent double-consumption race conditions
    const [consumed] = await query(
      `UPDATE password_resets
       SET used_at = now()
       WHERE token_hash = @h AND used_at IS NULL AND expires_at > now()
       RETURNING user_id`,
      { h: hash },
      tx,
    );
    if (!consumed) throw new HttpError(400, 'Reset token is invalid or has expired');

    await query(
      'UPDATE users SET password_hash = @p WHERE user_id = @u',
      { p: bcrypt.hashSync(new_password, 10), u: consumed.user_id },
      tx,
    );
    await query('UPDATE password_resets SET used_at = now() WHERE user_id = @u AND used_at IS NULL', { u: consumed.user_id }, tx);
    await query(
      `UPDATE auth_sessions SET is_revoked = true, revoked_at = now(), revoked_reason = 'password_reset'
       WHERE user_id = @u AND is_revoked = false`,
      { u: consumed.user_id },
      tx,
    );
    await audit(tx, consumed.user_id, 'Users', consumed.user_id, 'UPDATE', null, { password_reset: true });
  });

  clearAuthCookies(res);
  res.json({ ok: true, message: 'Password updated. Please sign in with your new password.' });
}));

authRouter.post('/logout', requireAuth, wrap(async (req, res) => {
  await query(
    `UPDATE auth_sessions SET is_revoked = true, revoked_at = now(), revoked_reason = 'logout'
     WHERE token_hash = @h`,
    { h: sha256(req.token) },
  );
  clearAuthCookies(res);
  res.json({ ok: true });
}));

/** SEC-08: Revoke all active sessions for the signed-in user. */
authRouter.post('/logout-all', requireAuth, wrap(async (req, res) => {
  await query(
    `UPDATE auth_sessions SET is_revoked = true, revoked_at = now(), revoked_reason = 'logout_all'
     WHERE user_id = @u AND is_revoked = false`,
    { u: req.user.id },
  );
  clearAuthCookies(res);
  res.json({ ok: true });
}));

/** SEC-08: List active sessions for the signed-in user (never exposes token hashes). */
authRouter.get('/sessions', requireAuth, wrap(async (req, res) => {
  const rows = await query(
    `SELECT session_id, auth_type, created_at, last_seen_at, expires_at, user_agent
     FROM auth_sessions
     WHERE user_id = @u AND is_revoked = false AND expires_at > now()
     ORDER BY last_seen_at DESC`,
    { u: req.user.id },
  );
  res.json(
    rows.map((r) => ({
      session_id: r.session_id,
      auth_type: r.auth_type || 'bearer',
      created_at: r.created_at,
      last_seen_at: r.last_seen_at,
      expires_at: r.expires_at,
      user_agent: r.user_agent || null,
      current: r.session_id === req.session?.id,
    })),
  );
}));

/** SEC-08: Revoke a single session owned by the signed-in user. */
authRouter.delete('/sessions/:id', requireAuth, wrap(async (req, res) => {
  const [revoked] = await query(
    `UPDATE auth_sessions
     SET is_revoked = true, revoked_at = now(), revoked_reason = 'user_revoke'
     WHERE session_id = @sid AND user_id = @u AND is_revoked = false
     RETURNING session_id`,
    { sid: req.params.id, u: req.user.id },
  );
  if (!revoked) throw new HttpError(404, 'Session not found');
  if (req.params.id === req.session?.id) clearAuthCookies(res);
  res.json({ ok: true, session_id: revoked.session_id });
}));

/** SEC-09: Administrator TOTP MFA setup (returns otpauth URI + one-time recovery codes). */
authRouter.post('/mfa/setup', requireAuth, requireAdmin, wrap(async (req, res) => {
  const [u] = await query('SELECT email FROM users WHERE user_id = @u', { u: req.user.id });
  if (!u) throw new HttpError(404, 'User not found');

  const secret = generateTotpSecret();
  const recoveryCodes = generateRecoveryCodes(8);
  const recoveryHashes = recoveryCodes.map(hashRecoveryCode);
  const encrypted = encryptSecret(secret);

  await query(
    `INSERT INTO user_mfa (user_id, totp_secret_enc, enabled, recovery_code_hashes, created_at)
     VALUES (@u, @s, false, @r, now())
     ON CONFLICT (user_id) DO UPDATE SET
       totp_secret_enc = EXCLUDED.totp_secret_enc,
       enabled = false,
       recovery_code_hashes = EXCLUDED.recovery_code_hashes,
       created_at = now(),
       verified_at = NULL`,
    { u: req.user.id, s: encrypted, r: recoveryHashes },
  );

  res.status(201).json({
    otpauth_uri: buildOtpAuthUri({ secret, accountEmail: u.email }),
    secret_masked: `${secret.slice(0, 4)}****${secret.slice(-4)}`,
    recovery_codes: recoveryCodes,
  });
}));

/** SEC-09: Verify TOTP code and enable MFA for the administrator account. */
authRouter.post('/mfa/verify', requireAuth, requireAdmin, validateBody(mfaVerifySchema), wrap(async (req, res) => {
  const [mfa] = await query('SELECT totp_secret_enc FROM user_mfa WHERE user_id = @u', { u: req.user.id });
  if (!mfa) throw new HttpError(400, 'Start MFA setup first (POST /api/auth/mfa/setup)');
  const secret = decryptSecret(mfa.totp_secret_enc);
  if (!verifyTotpCode(secret, req.body.code)) {
    throw new HttpError(400, 'Invalid authenticator code');
  }
  await withTx(async (tx) => {
    await query('UPDATE user_mfa SET enabled = true, verified_at = now() WHERE user_id = @u', { u: req.user.id }, tx);
    await audit(tx, req.user.id, 'User_MFA', req.user.id, 'UPDATE', { enabled: false }, { enabled: true });
  });
  res.json({ ok: true, mfa_enabled: true });
}));

authRouter.get('/me', requireAuth, wrap(async (req, res) => {
  const [u] = await query(
    `SELECT u.*, r.role_name FROM Users u JOIN Roles r ON r.role_id = u.role_id WHERE u.user_id = @u`,
    { u: req.user.id },
  );
  res.json(publicUser(u));
}));
