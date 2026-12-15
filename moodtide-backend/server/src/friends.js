// Friends, Exact-Handle Lookup, Invite Links & Blocks (task A83):
//   GET    /api/users/by-handle/:handle       -> exact handle lookup (minimal fields; 404 if blocked or under-18 stranger)
//   POST   /api/friends/requests              -> send friend request (max 20 pending/day)
//   PUT    /api/friends/requests/:id          -> accept or decline request
//   GET    /api/friends                       -> list accepted friends
//   DELETE /api/friends/:id                   -> remove friend
//   POST   /api/friends/invite-link           -> create 7-day invite token for QR/link sharing
//   POST   /api/friends/invite/:token/accept  -> become friends via invite token
//   POST   /api/blocks, GET /api/blocks, DELETE /api/blocks/:id -> block/list/unblock
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from './db.js';
import { HttpError, newId, wrap } from './util.js';
import { areFriends, isBlockedPair } from './social-safety.js';

const MAX_DAILY_FRIEND_REQUESTS = 20;

export const usersSocialRouter = Router();
export const friendsRouter = Router();
export const blocksRouter = Router();

// Exact-handle lookup ONLY (never returns history, taste, styles, mood, or wellbeing)
usersSocialRouter.get('/by-handle/:handle', wrap(async (req, res) => {
  const handle = String(req.params.handle || '').trim().toLowerCase();
  if (!handle) throw new HttpError(400, 'handle is required');

  const [target] = await query(
    `SELECT u.user_id, p.handle, COALESCE(p.display_name, u.username) AS display_name,
            p.age_band, p.profile_visibility
     FROM user_profile p
     JOIN users u ON u.user_id = p.user_id
     WHERE lower(p.handle) = @h`,
    { h: handle }
  );
  if (!target) throw new HttpError(404, 'User not found');

  if (target.user_id !== req.user.id) {
    if (await isBlockedPair(req.user.id, target.user_id)) {
      throw new HttpError(404, 'User not found');
    }
    const friend = await areFriends(req.user.id, target.user_id);
    // Under-18 users are never discoverable by strangers
    if (target.age_band === 'under_18' && !friend) {
      throw new HttpError(404, 'User not found');
    }
    return res.json({
      user_id: target.user_id,
      handle: target.handle,
      display_name: target.display_name,
      is_friend: friend,
    });
  }

  res.json({
    user_id: target.user_id,
    handle: target.handle,
    display_name: target.display_name,
    is_friend: false,
    is_self: true,
  });
}));

const sendReqSchema = z.object({
  recipient_id: z.string().trim().min(1).max(100),
});

friendsRouter.post('/requests', wrap(async (req, res) => {
  const parsed = sendReqSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'recipient_id is required');
  const me = req.user.id;
  const targetId = parsed.data.recipient_id;
  if (me === targetId) throw new HttpError(400, 'Cannot send a friend request to yourself');

  if (await isBlockedPair(me, targetId)) throw new HttpError(404, 'User not found');

  const [target] = await query(
    `SELECT u.user_id, p.age_band FROM users u LEFT JOIN user_profile p ON p.user_id = u.user_id WHERE u.user_id = @t`,
    { t: targetId }
  );
  if (!target || target.age_band === 'under_18') throw new HttpError(404, 'User not found');

  const [{ n: sentToday }] = await query(
    `SELECT count(*)::int AS n FROM friendships
     WHERE requester_id = @u AND status = 'pending' AND created_at >= now() - interval '24 hours'`,
    { u: me }
  );
  if (sentToday >= MAX_DAILY_FRIEND_REQUESTS) {
    throw new HttpError(429, `Daily friend request limit (${MAX_DAILY_FRIEND_REQUESTS}) reached`);
  }

  const out = await withTx(async (tx) => {
    const existing = await query(
      `SELECT friendship_id, status FROM friendships
       WHERE LEAST(requester_id, addressee_id) = LEAST(@a, @b)
         AND GREATEST(requester_id, addressee_id) = GREATEST(@a, @b)`,
      { a: me, b: targetId }, tx
    );
    if (existing.length) {
      if (existing[0].status === 'accepted') throw new HttpError(409, 'Already friends');
      if (existing[0].status === 'pending') throw new HttpError(409, 'Friend request already pending');
      await query('DELETE FROM friendships WHERE friendship_id = @id', { id: existing[0].friendship_id }, tx);
    }

    const fid = newId('frd');
    await query(
      `INSERT INTO friendships (friendship_id, requester_id, addressee_id, status, created_at, updated_at)
       VALUES (@id, @req, @add, 'pending', now(), now())`,
      { id: fid, req: me, add: targetId }, tx
    );
    await query(
      `INSERT INTO inbox_items (item_id, recipient_id, sender_id, kind, payload, status, created_at)
       VALUES (@iid, @rec, @snd, 'friend_request', @pay::jsonb, 'unread', now())`,
      { iid: newId('inb'), rec: targetId, snd: me, pay: JSON.stringify({ friendship_id: fid }) }, tx
    );
    return { friendship_id: fid, status: 'pending' };
  });

  res.status(201).json(out);
}));

const respondSchema = z.object({ action: z.enum(['accept', 'decline']) });

friendsRouter.put('/requests/:id', wrap(async (req, res) => {
  const parsed = respondSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'action must be accept or decline');
  const me = req.user.id;
  const fid = req.params.id;
  const nextStatus = parsed.data.action === 'accept' ? 'accepted' : 'declined';

  const row = await withTx(async (tx) => {
    const [f] = await query(
      `SELECT * FROM friendships WHERE friendship_id = @id AND addressee_id = @u AND status = 'pending'`,
      { id: fid, u: me }, tx
    );
    if (!f) throw new HttpError(404, 'Pending friend request not found');

    await query(
      'UPDATE friendships SET status = @st, updated_at = now() WHERE friendship_id = @id',
      { st: nextStatus, id: fid }, tx
    );
    await query(
      `UPDATE inbox_items SET status = @ist
       WHERE recipient_id = @u AND kind = 'friend_request' AND payload->>'friendship_id' = @fid`,
      { ist: nextStatus === 'accepted' ? 'accepted' : 'dismissed', u: me, fid }, tx
    );
    return { friendship_id: fid, status: nextStatus };
  });

  res.json(row);
}));

friendsRouter.get('/', wrap(async (req, res) => {
  const me = req.user.id;
  const rows = await query(
    `SELECT f.friendship_id, f.updated_at AS friends_since,
            u.user_id, p.handle, COALESCE(p.display_name, u.username) AS display_name
     FROM friendships f
     JOIN users u ON u.user_id = CASE WHEN f.requester_id = @u THEN f.addressee_id ELSE f.requester_id END
     LEFT JOIN user_profile p ON p.user_id = u.user_id
     WHERE f.status = 'accepted' AND (f.requester_id = @u OR f.addressee_id = @u)
     ORDER BY f.updated_at DESC`,
    { u: me }
  );
  res.json({ count: rows.length, friends: rows });
}));

friendsRouter.delete('/:id', wrap(async (req, res) => {
  const me = req.user.id;
  const target = req.params.id;
  if (target === me) throw new HttpError(400, 'Cannot remove yourself as a friend');
  const rows = await query(
    `DELETE FROM friendships
     WHERE (friendship_id = @t OR requester_id = @t OR addressee_id = @t)
       AND (requester_id = @u OR addressee_id = @u)
     RETURNING friendship_id`,
    { t: target, u: me }
  );
  if (!rows.length) throw new HttpError(404, 'Friendship not found');
  res.json({ ok: true, removed: rows[0].friendship_id });
}));

friendsRouter.post('/invite-link', wrap(async (req, res) => {
  const token = crypto.randomBytes(16).toString('hex');
  await query(
    `INSERT INTO friend_invites (token, user_id, expires_at, created_at)
     VALUES (@tok, @u, now() + interval '7 days', now())`,
    { tok: token, u: req.user.id }
  );
  res.status(201).json({ token, invite_path: `/invite/${token}`, expires_in_days: 7 });
}));

friendsRouter.post('/invite/:token/accept', wrap(async (req, res) => {
  const me = req.user.id;
  const [inv] = await query(
    'SELECT user_id FROM friend_invites WHERE token = @tok AND expires_at > now()',
    { tok: req.params.token }
  );
  if (!inv) throw new HttpError(404, 'Invite link is invalid or has expired');
  if (inv.user_id === me) throw new HttpError(400, 'Cannot accept your own invite');
  if (await isBlockedPair(me, inv.user_id)) throw new HttpError(404, 'Invite unavailable');

  const fid = newId('frd');
  await query(
    `INSERT INTO friendships (friendship_id, requester_id, addressee_id, status, created_at, updated_at)
     VALUES (@id, @req, @add, 'accepted', now(), now())
     ON CONFLICT (LEAST(requester_id, addressee_id), GREATEST(requester_id, addressee_id))
     DO UPDATE SET status = 'accepted', updated_at = now()`,
    { id: fid, req: inv.user_id, add: me }
  );
  res.status(201).json({ ok: true, friend_user_id: inv.user_id });
}));

/* ------------------------------------------------------------ Blocks */
const blockSchema = z.object({ user_id: z.string().trim().min(1).max(100) });

blocksRouter.get('/', wrap(async (req, res) => {
  const rows = await query(
    `SELECT b.blocked_id AS user_id, b.created_at, p.handle, COALESCE(p.display_name, u.username) AS display_name
     FROM user_blocks b
     JOIN users u ON u.user_id = b.blocked_id
     LEFT JOIN user_profile p ON p.user_id = u.user_id
     WHERE b.blocker_id = @u
     ORDER BY b.created_at DESC`,
    { u: req.user.id }
  );
  res.json({ count: rows.length, blocked: rows });
}));

blocksRouter.post('/', wrap(async (req, res) => {
  const parsed = blockSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'user_id is required');
  const me = req.user.id;
  const target = parsed.data.user_id;
  if (me === target) throw new HttpError(400, 'Cannot block yourself');

  await withTx(async (tx) => {
    await query(
      `INSERT INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (@me, @t, now()) ON CONFLICT DO NOTHING`,
      { me, t: target }, tx
    );
    // Remove any friendship & pending inbox items between both users
    await query(
      `DELETE FROM friendships
       WHERE LEAST(requester_id, addressee_id) = LEAST(@me, @t)
         AND GREATEST(requester_id, addressee_id) = GREATEST(@me, @t)`,
      { me, t: target }, tx
    );
    await query(
      `DELETE FROM inbox_items
       WHERE (sender_id = @me AND recipient_id = @t) OR (sender_id = @t AND recipient_id = @me)`,
      { me, t: target }, tx
    );
    // F03: Also revoke Mood Buddies, collaborative playlist editors, and active Listening Room membership
    await query(
      `DELETE FROM mood_buddies WHERE user_a = LEAST(@me, @t) AND user_b = GREATEST(@me, @t)`,
      { me, t: target }, tx
    );
    await query(
      `DELETE FROM playlist_collaborators
       WHERE (user_id = @t AND playlist_id IN (SELECT playlist_id FROM playlists WHERE user_id = @me))
          OR (user_id = @me AND playlist_id IN (SELECT playlist_id FROM playlists WHERE user_id = @t))`,
      { me, t: target }, tx
    );
    await query(
      `UPDATE listening_rooms
       SET members = COALESCE((SELECT jsonb_agg(m) FROM jsonb_array_elements_text(members) AS m WHERE m <> @t), '[]'::jsonb)
       WHERE host_user_id = @me AND is_active = true AND members ? @t`,
      { me, t: target }, tx
    );
    await query(
      `UPDATE listening_rooms
       SET members = COALESCE((SELECT jsonb_agg(m) FROM jsonb_array_elements_text(members) AS m WHERE m <> @me), '[]'::jsonb)
       WHERE host_user_id = @t AND is_active = true AND members ? @me`,
      { me, t: target }, tx
    );
  });
  res.status(201).json({ ok: true, blocked_user_id: target });
}));

blocksRouter.delete('/:id', wrap(async (req, res) => {
  await query('DELETE FROM user_blocks WHERE blocker_id = @me AND blocked_id = @t', { me: req.user.id, t: req.params.id });
  res.json({ ok: true, unblocked_user_id: req.params.id });
}));
