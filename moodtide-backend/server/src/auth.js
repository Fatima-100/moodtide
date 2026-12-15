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
import { validateBody, registerSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema } from './schemas.js';

const SECRET = config.jwtSecret; // validated at startup (config.js): no built-in fallback
const SESSION_DAYS_LONG = 7;
const SESSION_DAYS_SHORT = 1;
const RESET_TTL_MINUTES = 15;

/** Reads "Authorization: Bearer <token>", checks JWT + that the session row is not revoked/expired. */
export const requireAuth = wrap(async (req, _res, next) => {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Missing token');
  let payload;
  try { payload = jwt.verify(token, SECRET); } catch { throw new HttpError(401, 'Invalid or expired token'); }
  const [session] = await query(
    `SELECT s.session_id, r.role_name
     FROM Auth_Sessions s
     JOIN Users u ON u.user_id = s.user_id
     JOIN Roles r ON r.role_id = u.role_id
     WHERE s.token_hash = @h AND s.is_revoked = false AND s.expires_at > now()`,
    { h: sha256(token) }
  );
  if (!session) throw new HttpError(401, 'Session revoked or expired');
  req.user = { id: payload.sub, role: session.role_name || payload.role };
  req.token = token;
  next();
});

export const requireAdmin = (req, _res, next) =>
  req.user?.role === 'admin' ? next() : next(new HttpError(403, 'Admin only'));

/** Populates req.user if a valid non-revoked Bearer token is present; otherwise continues anonymously. */
export const optionalAuth = wrap(async (req, _res, next) => {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) { req.user = null; return next(); }
  try {
    const payload = jwt.verify(token, SECRET);
    const [session] = await query(
      `SELECT s.session_id, r.role_name
       FROM Auth_Sessions s
       JOIN Users u ON u.user_id = s.user_id
       JOIN Roles r ON r.role_id = u.role_id
       WHERE s.token_hash = @h AND s.is_revoked = false AND s.expires_at > now()`,
      { h: sha256(token) }
    );
    req.user = session ? { id: payload.sub, role: session.role_name || payload.role } : null;
  } catch {
    req.user = null;
  }
  next();
});

async function startSession(userId, role, staySignedIn = true) {
  const days = staySignedIn ? SESSION_DAYS_LONG : SESSION_DAYS_SHORT;
  const token = jwt.sign({ sub: userId, role }, SECRET, { expiresIn: `${days}d` });
  await query(
    `INSERT INTO Auth_Sessions (session_id, user_id, token_hash, created_at, expires_at, is_revoked)
     VALUES (@id, @u, @h, now(), now() + make_interval(days => @d), false)`,
    { id: newId('ses'), u: userId, h: sha256(token), d: days }
  );
  return token;
}

const publicUser = (u) => ({
  user_id: u.user_id, username: u.username, email: u.email,
  role: u.role_name, experiment_group: u.experiment_group, tz: u.tz,
});

export const authRouter = Router();

authRouter.post('/register', validateBody(registerSchema), wrap(async (req, res) => {
  const { username, email, password, tz, invite_code } = req.body || {};
  if (!username || !email || !password || password.length < 6)
    throw new HttpError(400, 'username, email and a password of 6+ characters are required');
  const userId = newId('usr');
  const group = Math.random() < 0.5 ? 'A' : 'B';
  // the browser's time zone; a missing or unknown name never blocks sign-up, it just means the default
  const zone = (await tryNormalizeTimeZone(tz)) ?? DEFAULT_TZ;
  await withTx(async (tx) => {
    await query(
      `INSERT INTO Users (user_id, role_id, username, email, password_hash, experiment_group, tz, created_at)
       VALUES (@id, 'rol_2', @n, @e, @p, @g, @tz, now())`,
      { id: userId, n: username, e: email.toLowerCase(), p: bcrypt.hashSync(password, 10), g: group, tz: zone }, tx
    );
    await audit(tx, userId, 'Users', userId, 'INSERT', null, { email, group });
    await redeemInvite(tx, userId, invite_code); // A39: invite code (required only when BETA_INVITE_REQUIRED=true), same transaction
    await startFreeSubscription(tx, userId); // A24: every new user starts on the Free plan, in the same transaction
  });
  const token = await startSession(userId, 'user');
  res.status(201).json({ token, user: { user_id: userId, username, email, role: 'user', experiment_group: group, tz: zone } });
}));

authRouter.post('/login', validateBody(loginSchema), wrap(async (req, res) => {
  const { email, password, tz, stay_signed_in = true } = req.body || {};
  const [u] = await query(
    `SELECT u.*, r.role_name FROM Users u JOIN Roles r ON r.role_id = u.role_id WHERE lower(u.email) = @e`,
    { e: String(email || '').toLowerCase() }
  );
  if (!u || !bcrypt.compareSync(String(password || ''), u.password_hash))
    throw new HttpError(401, 'Invalid email or password');
  // a valid tz sent at login updates the user's time zone; an unknown one is ignored (it must not block the login)
  const zone = await tryNormalizeTimeZone(tz);
  await query('UPDATE Users SET last_login = now(), tz = COALESCE(@z, tz) WHERE user_id = @u', { u: u.user_id, z: zone });
  const token = await startSession(u.user_id, u.role_name, stay_signed_in);
  res.json({ token, user: publicUser({ ...u, tz: zone ?? u.tz }) });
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
        { u: u.user_id }, tx
      );
      await query(
        `INSERT INTO password_resets (token_hash, user_id, expires_at, created_at)
         VALUES (@h, @u, now() + make_interval(mins => @m), now())`,
        { h: hash, u: u.user_id, m: RESET_TTL_MINUTES }, tx
      );
    });
    const origin = config.clientOrigins[0] || 'http://localhost:5173';
    const resetUrl = `${origin}/reset-password?token=${encodeURIComponent(rawToken)}`;
    await sendPasswordResetEmail({ to: u.email, resetUrl, token: rawToken });
  }
  res.json({ ok: true, message: 'If an account exists for that email, a password reset link has been sent.' });
}));

// A54: Complete password reset & revoke all existing sessions
authRouter.post('/reset-password', validateBody(resetPasswordSchema), wrap(async (req, res) => {
  const { token, new_password } = req.body;
  const hash = sha256(token);

  await withTx(async (tx) => {
    const [row] = await query(
      `SELECT token_hash, user_id FROM password_resets
       WHERE token_hash = @h AND used_at IS NULL AND expires_at > now()`,
      { h: hash }, tx
    );
    if (!row) throw new HttpError(400, 'Reset token is invalid or has expired');

    await query(
      'UPDATE users SET password_hash = @p WHERE user_id = @u',
      { p: bcrypt.hashSync(new_password, 10), u: row.user_id }, tx
    );
    // F07: Invalidate all remaining unused reset tokens for this user after a reset
    await query('UPDATE password_resets SET used_at = now() WHERE user_id = @u AND used_at IS NULL', { u: row.user_id }, tx);
    await query('UPDATE Auth_Sessions SET is_revoked = true WHERE user_id = @u', { u: row.user_id }, tx);
    await audit(tx, row.user_id, 'Users', row.user_id, 'UPDATE', null, { password_reset: true });
  });

  res.json({ ok: true, message: 'Password updated. Please sign in with your new password.' });
}));

authRouter.post('/logout', requireAuth, wrap(async (req, res) => {
  await query('UPDATE Auth_Sessions SET is_revoked = true WHERE token_hash = @h', { h: sha256(req.token) });
  res.json({ ok: true });
}));

authRouter.get('/me', requireAuth, wrap(async (req, res) => {
  const [u] = await query(
    `SELECT u.*, r.role_name FROM Users u JOIN Roles r ON r.role_id = u.role_id WHERE u.user_id = @u`,
    { u: req.user.id }
  );
  res.json(publicUser(u));
}));
