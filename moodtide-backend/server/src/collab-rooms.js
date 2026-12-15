// Collaborative Playlists (A86), Mood Buddies (A86) & Synchronized Listening Rooms (A87):
//   POST/DELETE /api/playlists/:id/collaborators  -> owner invites/removes friend editors
//   POST        /api/playlists/:id/collab-songs   -> owner or collaborator adds a song
//   GET/POST    /api/buddies, /api/buddies/nudge  -> opt-in pair gentle wave + song (zero wellbeing data!)
//   POST/GET/DELETE /api/rooms, /:id/join, /:id/sync -> friends-only synced playback & fixed emoji reactions
import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from './db.js';
import { HttpError, newId, wrap } from './util.js';
import { IN_FORCE, PREMIUM_PLAN_ID } from './plans.js';
import { areFriends, isBlockedPair } from './social-safety.js';

export const ALLOWED_ROOM_EMOJIS = ['❤️', '🔥', '🌊', '✨', '🎵', '👏'];

export const collabRouter = Router(); // mounted at /api/playlists
export const buddiesRouter = Router(); // mounted at /api/buddies
export const roomsRouter = Router(); // mounted at /api/rooms

/* ------------------------------------------------------------ Collaborative Playlists */
const addCollabSchema = z.object({ user_id: z.string().trim().min(1).max(100) });

collabRouter.post('/:id/collaborators', wrap(async (req, res) => {
  const parsed = addCollabSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'user_id is required');
  const me = req.user.id;
  const target = parsed.data.user_id;

  const [pl] = await query('SELECT playlist_id, user_id FROM playlists WHERE playlist_id = @id', { id: req.params.id });
  if (!pl) throw new HttpError(404, 'Playlist not found');
  if (pl.user_id !== me) throw new HttpError(403, 'Only the playlist owner can add collaborators');
  if (await isBlockedPair(me, target)) throw new HttpError(404, 'User not found');
  if (!(await areFriends(me, target))) throw new HttpError(403, 'Collaborators must be accepted friends');

  await query(
    `INSERT INTO playlist_collaborators (playlist_id, user_id, role, created_at)
     VALUES (@p, @u, 'editor', now()) ON CONFLICT DO NOTHING`,
    { p: pl.playlist_id, u: target }
  );
  res.status(201).json({ ok: true, playlist_id: pl.playlist_id, collaborator_id: target });
}));

collabRouter.delete('/:id/collaborators/:userId', wrap(async (req, res) => {
  const [pl] = await query('SELECT playlist_id, user_id FROM playlists WHERE playlist_id = @id', { id: req.params.id });
  if (!pl) throw new HttpError(404, 'Playlist not found');
  if (pl.user_id !== req.user.id && req.params.userId !== req.user.id) {
    throw new HttpError(403, 'Not allowed to remove this collaborator');
  }
  await query('DELETE FROM playlist_collaborators WHERE playlist_id = @p AND user_id = @u', { p: pl.playlist_id, u: req.params.userId });
  res.json({ ok: true, removed_user_id: req.params.userId });
}));

const collabSongSchema = z.object({ song_id: z.string().trim().min(1).max(100) });

collabRouter.post('/:id/collab-songs', wrap(async (req, res) => {
  const parsed = collabSongSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'song_id is required');
  const me = req.user.id;
  const playlistId = req.params.id;

  const [pl] = await query('SELECT playlist_id, user_id FROM playlists WHERE playlist_id = @id', { id: playlistId });
  if (!pl) throw new HttpError(404, 'Playlist not found');
  if (pl.user_id !== me) {
    if (await isBlockedPair(me, pl.user_id)) throw new HttpError(403, 'Cannot edit this playlist');
    const [col] = await query('SELECT 1 FROM playlist_collaborators WHERE playlist_id = @p AND user_id = @u', { p: playlistId, u: me });
    if (!col) throw new HttpError(403, 'Only the owner or an invited collaborator can edit this playlist');
  }

  const [{ pos }] = await query('SELECT COALESCE(MAX("position"), 0)::int + 1 AS pos FROM playlist_songs WHERE playlist_id = @p', { p: playlistId });
  await query(
    `INSERT INTO playlist_songs (playlist_id, song_id, "position", added_at) VALUES (@p, @s, @pos, now())`,
    { p: playlistId, s: parsed.data.song_id, pos }
  );
  res.status(201).json({ ok: true, playlist_id: playlistId, song_id: parsed.data.song_id, position: pos });
}));

/* ------------------------------------------------------------ Mood Buddies */
const buddyReqSchema = z.object({ friend_id: z.string().trim().min(1).max(100) });

buddiesRouter.get('/', wrap(async (req, res) => {
  const me = req.user.id;
  const rows = await query(
    `SELECT mb.status, mb.requested_by, mb.created_at,
            u.user_id AS buddy_id, p.handle, COALESCE(p.display_name, u.username) AS display_name
     FROM mood_buddies mb
     JOIN users u ON u.user_id = CASE WHEN mb.user_a = @u THEN mb.user_b ELSE mb.user_a END
     LEFT JOIN user_profile p ON p.user_id = u.user_id
     WHERE mb.user_a = @u OR mb.user_b = @u`,
    { u: me }
  );
  res.json({ count: rows.length, buddies: rows });
}));

buddiesRouter.post('/request', wrap(async (req, res) => {
  const parsed = buddyReqSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'friend_id is required');
  const me = req.user.id;
  const friend = parsed.data.friend_id;
  if (await isBlockedPair(me, friend)) throw new HttpError(404, 'User not found');
  if (!(await areFriends(me, friend))) throw new HttpError(403, 'Mood Buddies must be accepted friends');

  const [ua, ub] = me < friend ? [me, friend] : [friend, me];
  const [existing] = await query('SELECT * FROM mood_buddies WHERE user_a = @a AND user_b = @b', { a: ua, b: ub });
  if (existing && existing.requested_by !== me && existing.status === 'pending') {
    await query(`UPDATE mood_buddies SET status = 'active' WHERE user_a = @a AND user_b = @b`, { a: ua, b: ub });
    return res.json({ ok: true, status: 'active' });
  }
  await query(
    `INSERT INTO mood_buddies (user_a, user_b, requested_by, status, created_at)
     VALUES (@a, @b, @me, 'pending', now()) ON CONFLICT (user_a, user_b) DO NOTHING`,
    { a: ua, b: ub, me }
  );
  res.status(201).json({ ok: true, status: existing?.status || 'pending' });
}));

const nudgeSchema = z.object({
  buddy_id: z.string().trim().min(1).max(100),
  song_id: z.string().trim().min(1).max(100).optional(),
});

buddiesRouter.post('/nudge', wrap(async (req, res) => {
  const parsed = nudgeSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'buddy_id is required');
  const me = req.user.id;
  const buddy = parsed.data.buddy_id;
  if (await isBlockedPair(me, buddy)) throw new HttpError(403, 'Cannot nudge this user');
  const [ua, ub] = me < buddy ? [me, buddy] : [buddy, me];
  const [pair] = await query(`SELECT 1 FROM mood_buddies WHERE user_a = @a AND user_b = @b AND status = 'active'`, { a: ua, b: ub });
  if (!pair) throw new HttpError(403, 'Active Mood Buddy opt-in required');

  const id = newId('inb');
  await query(
    `INSERT INTO inbox_items (item_id, recipient_id, sender_id, kind, payload, note, status, created_at)
     VALUES (@id, @rec, @snd, 'share', @pay::jsonb, 'Sending you a gentle wave', 'unread', now())`,
    { id, rec: buddy, snd: me, pay: JSON.stringify({ buddy_wave: true, song_id: parsed.data.song_id || null }) }
  );
  res.status(201).json({ ok: true, item_id: id });
}));

/* ------------------------------------------------------------ Synchronized Listening Rooms (A87) */
const createRoomSchema = z.object({
  name: z.string().trim().min(1).max(80),
  song_id: z.string().trim().min(1).max(100).optional().nullable(),
});

roomsRouter.post('/', wrap(async (req, res) => {
  const parsed = createRoomSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'name (1-80 chars) is required');
  const me = req.user.id;

  const [sub] = await query(`SELECT plan_id FROM subscriptions s WHERE s.user_id = @u AND ${IN_FORCE} ORDER BY s.started_at DESC LIMIT 1`, { u: me });
  const maxListeners = sub?.plan_id === PREMIUM_PLAN_ID ? 20 : 6;
  const roomId = newId('rom');

  const [row] = await query(
    `INSERT INTO listening_rooms (room_id, host_user_id, name, current_song_id, members, max_listeners, last_activity_at, created_at)
     VALUES (@id, @h, @n, @s, @m::jsonb, @ml, now(), now())
     RETURNING *`,
    { id: roomId, h: me, n: parsed.data.name, s: parsed.data.song_id || null, m: JSON.stringify([me]), ml: maxListeners }
  );
  res.status(201).json({ ...row, server_ts: Date.now() });
}));

roomsRouter.get('/:id', wrap(async (req, res) => {
  const me = req.user.id;
  const [room] = await query('SELECT * FROM listening_rooms WHERE room_id = @id AND is_active = true', { id: req.params.id });
  if (!room) throw new HttpError(404, 'Listening room not found');

  const members = Array.isArray(room.members) ? room.members : [];
  if (room.host_user_id !== me) {
    if (await isBlockedPair(me, room.host_user_id)) throw new HttpError(403, 'Listening room unavailable');
    if (!members.includes(me) && !(await areFriends(me, room.host_user_id))) {
      throw new HttpError(403, 'Listening rooms are friends-only');
    }
  }
  res.json({ ...room, server_ts: Date.now() });
}));

roomsRouter.post('/:id/join', wrap(async (req, res) => {
  const me = req.user.id;
  const updated = await withTx(async (tx) => {
    const [room] = await query(
      'SELECT * FROM listening_rooms WHERE room_id = @id AND is_active = true FOR UPDATE',
      { id: req.params.id },
      tx
    );
    if (!room) throw new HttpError(404, 'Listening room not found');
    if (room.host_user_id !== me) {
      if (await isBlockedPair(me, room.host_user_id)) throw new HttpError(403, 'Cannot join this room');
      if (!(await areFriends(me, room.host_user_id))) throw new HttpError(403, 'Listening rooms are friends-only');
    }

    const members = Array.isArray(room.members) ? [...room.members] : [];
    if (!members.includes(me)) {
      if (members.length >= room.max_listeners) throw new HttpError(409, `Room is full (max ${room.max_listeners})`);
      members.push(me);
    }
    const [row] = await query(
      `UPDATE listening_rooms SET members = @m::jsonb, last_activity_at = now() WHERE room_id = @id RETURNING *`,
      { m: JSON.stringify(members), id: room.room_id },
      tx
    );
    return row;
  });
  res.json({ ...updated, server_ts: Date.now() });
}));

const syncSchema = z.object({
  action: z.enum(['play', 'pause', 'seek', 'queue_add', 'react']),
  song_id: z.string().trim().min(1).max(100).optional(),
  position_sec: z.number().min(0).optional(),
  emoji: z.string().optional(),
});

roomsRouter.post('/:id/sync', wrap(async (req, res) => {
  const parsed = syncSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'Invalid room sync action');
  const me = req.user.id;
  const { action, song_id, position_sec, emoji } = parsed.data;

  const updated = await withTx(async (tx) => {
    const [room] = await query(
      'SELECT * FROM listening_rooms WHERE room_id = @id AND is_active = true FOR UPDATE',
      { id: req.params.id },
      tx
    );
    if (!room) throw new HttpError(404, 'Listening room not found');

    const members = Array.isArray(room.members) ? room.members : [];
    if (room.host_user_id !== me && (await isBlockedPair(me, room.host_user_id))) {
      throw new HttpError(403, 'Cannot interact with this room');
    }
    if (room.host_user_id !== me && !members.includes(me)) throw new HttpError(403, 'Join the room first');

    if (['play', 'pause', 'seek'].includes(action) && room.host_user_id !== me) {
      throw new HttpError(403, 'Only the host can control playback');
    }

    let curSong = room.current_song_id;
    let pos = Number(room.position_sec || 0);
    let playing = !!room.is_playing;
    const queue = Array.isArray(room.queue) ? [...room.queue] : [];
    const reactions = Array.isArray(room.reactions) ? [...room.reactions] : [];

    if (action === 'play') {
      if (song_id) curSong = song_id;
      if (position_sec != null) pos = position_sec;
      playing = true;
    } else if (action === 'pause') {
      if (position_sec != null) pos = position_sec;
      playing = false;
    } else if (action === 'seek') {
      if (position_sec != null) pos = position_sec;
    } else if (action === 'queue_add') {
      if (!song_id) throw new HttpError(400, 'song_id required for queue_add');
      queue.push({ song_id, added_by: me, at: Date.now() });
    } else if (action === 'react') {
      if (!ALLOWED_ROOM_EMOJIS.includes(emoji)) throw new HttpError(400, `emoji must be one of ${ALLOWED_ROOM_EMOJIS.join(' ')}`);
      reactions.push({ user_id: me, emoji, at: Date.now() });
      if (reactions.length > 20) reactions.shift();
    }

    const [row] = await query(
      `UPDATE listening_rooms
       SET current_song_id = @s, position_sec = @p, is_playing = @pl,
           queue = @q::jsonb, reactions = @r::jsonb, last_activity_at = now()
       WHERE room_id = @id RETURNING *`,
      { s: curSong, p: pos, pl: playing, q: JSON.stringify(queue), r: JSON.stringify(reactions), id: room.room_id },
      tx
    );
    return row;
  });
  res.json({ ...updated, server_ts: Date.now() });
}));

roomsRouter.delete('/:id', wrap(async (req, res) => {
  const rows = await query(
    `UPDATE listening_rooms SET is_active = false WHERE room_id = @id AND host_user_id = @u RETURNING room_id`,
    { id: req.params.id, u: req.user.id }
  );
  if (!rows.length) throw new HttpError(404, 'Room not found or not host');
  res.json({ ok: true, closed_room_id: rows[0].room_id });
}));
