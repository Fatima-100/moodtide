/* A39: closed beta. Invite codes, the tester bug log, and the admin endpoints for both.
   Location: moodtide-backend/server/src/beta.js

   Invite codes are required at sign-up only when the environment variable BETA_INVITE_REQUIRED is "true"
   (set it on Render when the beta starts; leave it out of your local .env so the test suite keeps working).
   Without it, sign-up is open, but a code that is sent anyway must still be valid (a typo is not ignored). */
import { randomInt } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from './db.js';
import { HttpError, audit, newId, wrap } from './util.js';
import { validateBody } from './schemas.js';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // no I, L, O, 0 or 1: easy to read out over the phone
export const SEVERITIES = ['low', 'medium', 'high', 'blocker'];
export const BUG_STATUSES = ['open', 'investigating', 'fixed', 'wontfix', 'duplicate'];
const CLOSED = ['fixed', 'wontfix', 'duplicate'];

export const inviteRequired = () => process.env.BETA_INVITE_REQUIRED === 'true';
export const normalizeCode = (c) => String(c ?? '').trim().toUpperCase();

export function makeCode() {
  let s = '';
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `MT-${s.slice(0, 4)}-${s.slice(4)}`;
}

/* ---------- invites ---------- */

/** Uses one place on an invite, atomically (two people cannot both take the last place).
    Returns the invite_id, or null when no code was sent and none is required. Throws 403 otherwise. */
export async function claimInvite(tx, rawCode) {
  const code = normalizeCode(rawCode);
  if (!code) {
    if (inviteRequired()) throw new HttpError(403, 'An invite code is required to sign up during the beta');
    return null;
  }
  const [row] = await query(
    `UPDATE invites SET used_count = used_count + 1
     WHERE code = @code AND is_active AND used_count < max_uses AND (expires_at IS NULL OR expires_at > now())
     RETURNING invite_id`, { code }, tx);
  if (!row) throw new HttpError(403, 'This invite code is not valid, has expired or has been used up');
  return row.invite_id;
}

/** Called inside the sign-up transaction: claims the invite and records it on the new user. */
export async function redeemInvite(tx, userId, rawCode) {
  const inviteId = await claimInvite(tx, rawCode);
  if (inviteId) await query('UPDATE users SET invite_id = @i WHERE user_id = @u', { i: inviteId, u: userId }, tx);
  return inviteId;
}

export async function createInvites({ count = 1, maxUses = 1, expiresInDays = null, note = null, createdBy = null }, tx = null) {
  const expiresAt = expiresInDays ? new Date(Date.now() + expiresInDays * 86400000) : null;
  const made = [];
  while (made.length < count) {
    const rows = await query(
      `INSERT INTO invites (invite_id, code, note, max_uses, expires_at, created_by)
       VALUES (@id, @code, @note, @max, @exp, @by)
       ON CONFLICT (code) DO NOTHING
       RETURNING invite_id, code, note, max_uses, used_count, expires_at, is_active, created_at`,
      { id: newId('inv'), code: makeCode(), note, max: maxUses, exp: expiresAt, by: createdBy }, tx);
    if (rows.length) made.push(rows[0]);      // a code that already exists is simply drawn again
  }
  return made;
}

const INVITE_STATE = `CASE WHEN NOT is_active THEN 'disabled'
                          WHEN used_count >= max_uses THEN 'used_up'
                          WHEN expires_at IS NOT NULL AND expires_at <= now() THEN 'expired'
                          ELSE 'usable' END`;

/* ---------- bug log ---------- */

export async function createBug({ title, details = null, page = null, reporter = null, severity = 'medium', createdBy = null }, tx = null) {
  const id = newId('bug');
  const [row] = await query(
    `INSERT INTO beta_bugs (bug_id, title, details, page, reporter, severity, created_by)
     VALUES (@id, @title, @details, @page, @reporter, @sev, @by) RETURNING *`,
    { id, title, details, page, reporter, sev: severity, by: createdBy }, tx);
  return row;
}

export async function updateBug(id, { status = null, severity = null, details = null, fixed_in = null }, tx = null) {
  const resolve = status === null ? 'keep' : (CLOSED.includes(status) ? 'set' : 'clear');
  const [row] = await query(
    `UPDATE beta_bugs SET status = COALESCE(@status, status), severity = COALESCE(@sev, severity),
            details = COALESCE(@details, details), fixed_in = COALESCE(@fixed, fixed_in), updated_at = now(),
            resolved_at = CASE @resolve WHEN 'set' THEN COALESCE(resolved_at, now()) WHEN 'clear' THEN NULL ELSE resolved_at END
     WHERE bug_id = @id RETURNING *`,
    { id, status, sev: severity, details, fixed: fixed_in, resolve }, tx);
  return row ?? null;
}

export async function listBugs({ status, severity, limit = 50, offset = 0 } = {}, tx = null) {
  const where = [];
  const params = {};
  if (status) { where.push('status = @status'); params.status = status; }
  if (severity) { where.push('severity = @sev'); params.sev = severity; }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ n }] = await query(`SELECT count(*)::int AS n FROM beta_bugs ${clause}`, params, tx);
  const bugs = await query(
    `SELECT * FROM beta_bugs ${clause}
     ORDER BY (status IN ('fixed', 'wontfix', 'duplicate')),
              CASE severity WHEN 'blocker' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
              created_at DESC, bug_id
     LIMIT @lim OFFSET @off`, { ...params, lim: limit, off: offset }, tx);
  return { total: n, bugs };
}

/* ---------- admin endpoints (mounted under /api/admin, which already requires an admin) ---------- */

const optionalText = (field, max) => z.string().trim().max(max, `${field} must be ${max} characters or fewer`).optional();
const whole = (field, min, max) => z.number(`${field} must be a number`).int(`${field} must be a whole number`)
  .min(min, `${field} must be from ${min} to ${max}`).max(max, `${field} must be from ${min} to ${max}`);

const createInvitesSchema = z.object({
  count: whole('count', 1, 50).optional().default(1),
  max_uses: whole('max_uses', 1, 100).optional().default(1),
  expires_in_days: whole('expires_in_days', 1, 365).optional(),
  note: optionalText('note', 200),
});
const setInviteSchema = z.object({ is_active: z.boolean('is_active must be true or false') });
const createBugSchema = z.object({
  title: z.string().trim().min(1, 'title is required').max(200, 'title must be 200 characters or fewer'),
  details: optionalText('details', 4000),
  page: optionalText('page', 100),
  reporter: optionalText('reporter', 100),
  severity: z.enum(SEVERITIES, `severity must be one of ${SEVERITIES.join(', ')}`).optional().default('medium'),
});
const updateBugSchema = z.object({
  status: z.enum(BUG_STATUSES, `status must be one of ${BUG_STATUSES.join(', ')}`).optional(),
  severity: z.enum(SEVERITIES, `severity must be one of ${SEVERITIES.join(', ')}`).optional(),
  details: optionalText('details', 4000),
  fixed_in: optionalText('fixed_in', 100),
}).refine((d) => Object.values(d).some((v) => v !== undefined), { message: 'Send at least one of status, severity, details, fixed_in' });

function paging(q) {
  const limit = q.limit === undefined ? 50 : Number(q.limit);
  const offset = q.offset === undefined ? 0 : Number(q.offset);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new HttpError(400, 'limit must be a whole number from 1 to 200');
  if (!Number.isInteger(offset) || offset < 0) throw new HttpError(400, 'offset must be a whole number, 0 or more');
  return { limit, offset };
}
function oneOf(value, allowed, field) {
  if (value === undefined) return undefined;
  if (!allowed.includes(value)) throw new HttpError(400, `${field} must be one of ${allowed.join(', ')}`);
  return value;
}

export const betaAdmin = Router();

betaAdmin.post('/invites', validateBody(createInvitesSchema), wrap(async (req, res) => {
  const { count, max_uses, expires_in_days, note } = req.body;
  const invites = await withTx(async (tx) => {
    const made = await createInvites({ count, maxUses: max_uses, expiresInDays: expires_in_days ?? null, note: note || null, createdBy: req.user.id }, tx);
    for (const inv of made) await audit(tx, req.user.id, 'Invites', inv.invite_id, 'INSERT', null, { note: note || null, max_uses });
    return made;
  });
  res.status(201).json({ invites });
}));

betaAdmin.get('/invites', wrap(async (req, res) => {
  const { limit, offset } = paging(req.query);
  const state = oneOf(req.query.state, ['usable', 'used_up', 'expired', 'disabled'], 'state');
  const where = state ? `WHERE ${INVITE_STATE} = @state` : '';
  const params = state ? { state } : {};
  const [{ n }] = await query(`SELECT count(*)::int AS n FROM invites ${where}`, params);
  const invites = await query(
    `SELECT invite_id, code, note, max_uses, used_count, (max_uses - used_count) AS remaining, expires_at, is_active, created_at,
            ${INVITE_STATE} AS state
     FROM invites ${where} ORDER BY created_at DESC, invite_id LIMIT @lim OFFSET @off`, { ...params, lim: limit, off: offset });
  res.json({ total: n, invites });
}));

betaAdmin.put('/invites/:id', validateBody(setInviteSchema), wrap(async (req, res) => {
  const row = await withTx(async (tx) => {
    const [r] = await query('UPDATE invites SET is_active = @a WHERE invite_id = @id RETURNING invite_id, code, is_active, used_count, max_uses',
      { a: req.body.is_active, id: req.params.id }, tx);
    if (!r) throw new HttpError(404, 'Invite not found');
    await audit(tx, req.user.id, 'Invites', r.invite_id, 'UPDATE', null, { is_active: r.is_active });
    return r;
  });
  res.json(row);
}));

betaAdmin.post('/bugs', validateBody(createBugSchema), wrap(async (req, res) => {
  const { title, details, page, reporter, severity } = req.body;
  const bug = await withTx(async (tx) => {
    const b = await createBug({ title, details: details || null, page: page || null, reporter: reporter || null, severity, createdBy: req.user.id }, tx);
    await audit(tx, req.user.id, 'Beta_Bugs', b.bug_id, 'INSERT', null, { title, severity });
    return b;
  });
  res.status(201).json(bug);
}));

betaAdmin.get('/bugs', wrap(async (req, res) => {
  const { limit, offset } = paging(req.query);
  const status = oneOf(req.query.status, BUG_STATUSES, 'status');
  const severity = oneOf(req.query.severity, SEVERITIES, 'severity');
  res.json(await listBugs({ status, severity, limit, offset }));
}));

betaAdmin.put('/bugs/:id', validateBody(updateBugSchema), wrap(async (req, res) => {
  const { status, severity, details, fixed_in } = req.body;
  const bug = await withTx(async (tx) => {
    const b = await updateBug(req.params.id, { status: status ?? null, severity: severity ?? null, details: details || null, fixed_in: fixed_in || null }, tx);
    if (!b) throw new HttpError(404, 'Bug not found');
    await audit(tx, req.user.id, 'Beta_Bugs', b.bug_id, 'UPDATE', null, { status: b.status, severity: b.severity });
    return b;
  });
  res.json(bug);
}));
