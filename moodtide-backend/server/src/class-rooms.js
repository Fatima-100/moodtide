// CR05-CR11 & CR17: Class Mood Room backend router, room-scoped guest JWTs,
// 3-vote privacy threshold, ETag + SSE live updates, wrong-code lockout, and expiry cleanup.
import crypto from 'node:crypto';
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { query, withTx } from './db.js';
import { config, isFeatureEnabled } from './config.js';
import { requireAuth } from './auth.js';
import { parseCookies } from './csrf.js';
import { checkAndCount } from './plans.js';
import { HttpError, audit, newId, sha256, wrap } from './util.js';

const SECRET = config.jwtSecret;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars, no 0/O/1/I look-alikes
const ALLOWED_MOODS = ['happy', 'calm', 'sad', 'energetic', 'stressed'];
const ALLOWED_EMOJIS = ['🌊', '✨', '☀️', '🌧️', '⚡', '🎧'];
const GUEST_TOKEN_TTL = '2h';
const ROOM_TTL_MINUTES = 90;
const WRONG_CODE_LIMIT = 10;
const WRONG_CODE_WINDOW_MS = 15 * 60 * 1000;
const VOTE_MIN_INTERVAL_MS = 2000;

const ADJECTIVES = ['Calm', 'Bright', 'Gentle', 'Steady', 'Quiet', 'Warm', 'Swift', 'Kind', 'Clear', 'Sunny'];
const ANIMALS = ['Otter', 'Falcon', 'Cedar', 'Sparrow', 'Dolphin', 'Lynx', 'Finch', 'Panda', 'Heron', 'Fox'];

const MOOD_CENTROIDS = {
  happy:     { p:  0.75, a:  0.45, st: -0.40, so:  0.50 },
  calm:      { p:  0.35, a: -0.60, st: -0.70, so: -0.25 },
  sad:       { p: -0.75, a: -0.45, st:  0.35, so: -0.45 },
  energetic: { p:  0.55, a:  0.85, st: -0.10, so:  0.60 },
  stressed:  { p: -0.55, a:  0.55, st:  0.85, so: -0.35 },
};

// In-memory guards (resettable in unit tests)
const wrongCodeAttempts = new Map(); // ip -> { count, resetAt }
const lastVoteByGuest = new Map();   // guestId -> timestamp ms
const sseSubscribers = new Map();    // roomId -> Set<res>

export function resetClassRoomGuards() {
  wrongCodeAttempts.clear();
  lastVoteByGuest.clear();
}

export function generateRoomCode() {
  const bytes = crypto.randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

export function generateGuestName() {
  const adj = ADJECTIVES[crypto.randomInt(ADJECTIVES.length)];
  const ani = ANIMALS[crypto.randomInt(ANIMALS.length)];
  return `${adj} ${ani}`;
}

/** CR07: Short-lived (2h) room-scoped guest JWT. No cookies, cannot call any other app route. */
export function signGuestToken({ guestId, roomId, guestName }) {
  return jwt.sign(
    { sub: guestId, room_id: roomId, guest_name: guestName, scope: 'class_room_guest' },
    SECRET,
    { expiresIn: GUEST_TOKEN_TTL }
  );
}

export function verifyGuestToken(token) {
  const payload = jwt.verify(token, SECRET);
  if (payload?.scope !== 'class_room_guest' || !payload?.sub || !payload?.room_id) {
    throw new HttpError(403, 'Invalid guest token scope');
  }
  return {
    guestId: String(payload.sub),
    roomId: String(payload.room_id),
    guestName: String(payload.guest_name || 'Guest'),
  };
}

/** CR08: IP lockout after 10 wrong room codes in 15 minutes. */
export function checkWrongCodeLockout(ip, nowMs = Date.now()) {
  const key = String(ip || 'unknown');
  const rec = wrongCodeAttempts.get(key);
  if (!rec) return { locked: false, attempts: 0 };
  if (nowMs >= rec.resetAt) {
    wrongCodeAttempts.delete(key);
    return { locked: false, attempts: 0 };
  }
  return { locked: rec.count >= WRONG_CODE_LIMIT, attempts: rec.count };
}

export function recordWrongCodeAttempt(ip, nowMs = Date.now()) {
  const key = String(ip || 'unknown');
  const rec = wrongCodeAttempts.get(key);
  if (!rec || nowMs >= rec.resetAt) {
    wrongCodeAttempts.set(key, { count: 1, resetAt: nowMs + WRONG_CODE_WINDOW_MS });
    return 1;
  }
  rec.count += 1;
  return rec.count;
}

/** CR10: At most 1 vote every 2 seconds per guest token. */
export function checkGuestVoteThrottle(guestId, nowMs = Date.now()) {
  const prev = lastVoteByGuest.get(guestId);
  if (prev && nowMs - prev < VOTE_MIN_INTERVAL_MS) {
    return { allowed: false, retryAfterMs: VOTE_MIN_INTERVAL_MS - (nowMs - prev) };
  }
  lastVoteByGuest.set(guestId, nowMs);
  return { allowed: true, retryAfterMs: 0 };
}

/** CR05: Pure JS mirror of v_class_room_blend for deterministic unit testing & fallback. */
export function computeGroupBlend(votes = []) {
  const count = votes.length;
  if (count === 0) {
    return {
      vote_count: 0,
      waiting_for_more: true,
      blended_mood: null,
      avg_energy: null,
      class_satisfaction: null,
      mood_counts: null,
    };
  }
  const denom = Math.max(count, 3); // Cap single-vote pull
  let sumP = 0, sumA = 0, sumSt = 0, sumSo = 0, sumE = 0;
  const moodCounts = { happy: 0, calm: 0, sad: 0, energetic: 0, stressed: 0 };
  for (const v of votes) {
    const c = MOOD_CENTROIDS[v.mood_label] || MOOD_CENTROIDS.calm;
    sumP += c.p; sumA += c.a; sumSt += c.st; sumSo += c.so;
    sumE += Number(v.energy ?? 50);
    if (moodCounts[v.mood_label] !== undefined) moodCounts[v.mood_label] += 1;
  }
  const avgP = sumP / denom;
  const avgA = sumA / denom;
  const avgSt = sumSt / denom;
  const avgSo = sumSo / denom;
  const avgEnergy = Math.round(sumE / count);

  let bestMood = 'calm';
  let bestDist = Infinity;
  for (const [m, c] of Object.entries(MOOD_CENTROIDS)) {
    const d2 = (avgP - c.p) ** 2 + (avgA - c.a) ** 2 + (avgSt - c.st) ** 2 + (avgSo - c.so) ** 2;
    if (d2 < bestDist) { bestDist = d2; bestMood = m; }
  }

  let totalDist = 0;
  for (const v of votes) {
    const c = MOOD_CENTROIDS[v.mood_label] || MOOD_CENTROIDS.calm;
    totalDist += Math.sqrt(((c.p - avgP) ** 2 + (c.a - avgA) ** 2 + (c.st - avgSt) ** 2 + (c.so - avgSo) ** 2) / 4);
  }
  const avgDist = totalDist / count;
  const satisfaction = Math.max(0, Math.min(100, Math.round((1 - avgDist / 1.5) * 100)));

  if (count < 3) {
    // CR02: Suppress group totals until at least 3 people have voted
    return {
      vote_count: count,
      waiting_for_more: true,
      blended_mood: null,
      avg_energy: null,
      class_satisfaction: null,
      mood_counts: null,
    };
  }

  return {
    vote_count: count,
    waiting_for_more: false,
    blended_mood: bestMood,
    avg_energy: avgEnergy,
    class_satisfaction: satisfaction,
    mood_counts: moodCounts,
  };
}

function broadcastRoomEvent(roomId, eventName, payload) {
  const subs = sseSubscribers.get(roomId);
  if (!subs || subs.size === 0) return;
  const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of subs) {
    try { res.write(data); } catch { /* closed stream */ }
  }
}

/** CR11: Close expired rooms, delete their votes, and purge rooms older than 24 hours. */
export async function cleanupExpiredClassRooms() {
  const closed = await query(
    `UPDATE class_rooms
     SET status = 'ended', ended_at = COALESCE(ended_at, now())
     WHERE status <> 'ended' AND expires_at <= now()
     RETURNING room_id`
  );
  const deletedVotes = await query(
    `DELETE FROM class_room_votes
     WHERE room_id IN (SELECT room_id FROM class_rooms WHERE status = 'ended' OR expires_at <= now())`
  );
  const purgedRooms = await query(
    `DELETE FROM class_rooms
     WHERE created_at < now() - interval '24 hours'`
  );
  return {
    closed_rooms: closed.length,
    deleted_votes: deletedVotes.length,
    purged_rooms: purgedRooms.length,
  };
}

// Strict Zod schemas (CR03: zero free-text fields for guests!)
export const createClassRoomSchema = z.object({
  max_guests: z.number().int().min(3).max(120).optional().default(60),
}).strict();

export const guestVoteSchema = z.object({
  mood: z.enum(ALLOWED_MOODS),
  energy: z.number().int().min(0).max(100).optional().default(50),
  emoji: z.enum(ALLOWED_EMOJIS).nullable().optional().default(null),
}).strict();

export const lockClassRoomSchema = z.object({
  locked: z.boolean(),
}).strict();

/** Middleware: accepts a room-scoped guest JWT, a host Bearer JWT, OR a host HttpOnly session cookie (SEC-06). */
const requireRoomParticipant = wrap(async (req, _res, next) => {
  const bearerOrQuery = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim()
    || String(req.query.token || '').trim();
  const cookies = parseCookies(req.headers.cookie);
  const cookieSession = cookies[config.cookie.sessionName];
  const raw = bearerOrQuery || cookieSession;
  if (!raw) throw new HttpError(401, 'Missing room token');

  // If authenticated via HttpOnly opaque session cookie (host EventSource withCredentials: true)
  if (!bearerOrQuery && cookieSession) {
    const [session] = await query(
      `SELECT s.session_id, s.user_id, r.role_name
       FROM auth_sessions s
       JOIN users u ON u.user_id = s.user_id
       JOIN roles r ON r.role_id = u.role_id
       WHERE s.token_hash = @h AND s.is_revoked = false AND s.expires_at > now()`,
      { h: sha256(cookieSession) },
    );
    if (!session) throw new HttpError(401, 'Session revoked or expired');
    req.user = { id: session.user_id, role: session.role_name };
    return next();
  }

  let payload;
  try {
    payload = jwt.verify(raw, SECRET);
  } catch {
    throw new HttpError(401, 'Invalid or expired token');
  }

  if (payload?.scope === 'class_room_guest') {
    if (String(payload.room_id) !== String(req.params.id)) {
      throw new HttpError(403, 'Guest token is not valid for this room');
    }
    const [removed] = await query(
      'SELECT 1 FROM class_room_removed_guests WHERE room_id = @r AND guest_id = @g',
      { r: req.params.id, g: payload.sub }
    );
    if (removed) throw new HttpError(403, 'You have been removed from this room by the host');
    req.guest = { id: String(payload.sub), roomId: String(payload.room_id), name: String(payload.guest_name || 'Guest') };
    return next();
  }

  // Otherwise verify as a normal signed-in MoodTide user (host)
  const [session] = await query(
    `SELECT s.session_id, r.role_name
     FROM Auth_Sessions s
     JOIN Users u ON u.user_id = s.user_id
     JOIN Roles r ON r.role_id = u.role_id
     WHERE s.token_hash = @h AND s.is_revoked = false AND s.expires_at > now()`,
    { h: sha256(raw) }
  );
  if (!session) throw new HttpError(401, 'Session revoked or expired');
  req.user = { id: payload.sub, role: session.role_name || payload.role };
  next();
});

const requireRoomGuestOnly = wrap(async (req, _res, next) => {
  const raw = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!raw) throw new HttpError(401, 'Missing guest token');
  let guest;
  try {
    guest = verifyGuestToken(raw);
  } catch (err) {
    throw err instanceof HttpError ? err : new HttpError(401, 'Invalid or expired guest token');
  }
  if (guest.roomId !== String(req.params.id)) {
    throw new HttpError(403, 'Guest token is not valid for this room');
  }
  const [removed] = await query(
    'SELECT 1 FROM class_room_removed_guests WHERE room_id = @r AND guest_id = @g',
    { r: req.params.id, g: guest.guestId }
  );
  if (removed) throw new HttpError(403, 'You have been removed from this room by the host');
  req.guest = guest;
  next();
});

async function fetchBlendSongs(blendedMood, avgEnergy) {
  if (!blendedMood) return [];
  const targetEnergy = Math.max(0.1, Math.min(0.95, Number(avgEnergy ?? 50) / 100));
  const targetHappiness = blendedMood === 'happy' ? 0.8 : blendedMood === 'sad' ? 0.25 : blendedMood === 'energetic' ? 0.72 : blendedMood === 'stressed' ? 0.45 : 0.6;
  return query(
    `SELECT s.song_id, s.title, ar.name AS artist, al.cover_url, s.source, s.external_id, s.audio_url, s.duration_sec
     FROM songs s
     JOIN artists ar ON ar.artist_id = s.artist_id
     LEFT JOIN albums al ON al.album_id = s.album_id
     LEFT JOIN song_features f ON f.song_id = s.song_id
     WHERE s.is_active = true AND s.content_type = 'music'
     ORDER BY (ABS(COALESCE(f.energy, 0.5) - @te) + ABS(COALESCE(f.happiness, 0.5) - @th)) ASC, s.popularity DESC
     LIMIT 8`,
    { te: targetEnergy, th: targetHappiness }
  );
}

async function buildRoomState(roomId, isHost) {
  const [room] = await query(
    `SELECT room_id, host_user_id, code, status, max_guests, expires_at, created_at, ended_at
     FROM class_rooms WHERE room_id = @id`,
    { id: roomId }
  );
  if (!room) throw new HttpError(404, 'Class room not found');
  const expired = new Date(room.expires_at).getTime() <= Date.now();
  const effectiveStatus = expired ? 'ended' : room.status;

  const votes = await query(
    'SELECT guest_id, guest_name, mood_label, energy, emoji, voted_at FROM class_room_votes WHERE room_id = @id ORDER BY voted_at DESC',
    { id: roomId }
  );
  const blend = computeGroupBlend(votes);
  const recommendedSongs = !blend.waiting_for_more && effectiveStatus !== 'ended'
    ? await fetchBlendSongs(blend.blended_mood, blend.avg_energy)
    : [];

  return {
    room_id: room.room_id,
    code: room.code.trim(),
    status: effectiveStatus,
    max_guests: room.max_guests,
    expires_at: room.expires_at,
    vote_count: blend.vote_count,
    waiting_for_more: blend.waiting_for_more,
    message: blend.waiting_for_more ? 'Waiting for at least 3 votes before showing group mood totals.' : null,
    blend: blend.waiting_for_more
      ? null
      : {
          mood: blend.blended_mood,
          avg_energy: blend.avg_energy,
          class_satisfaction: blend.class_satisfaction,
          mood_counts: blend.mood_counts,
        },
    recommended_songs: recommendedSongs,
    // Host sees anonymous guest list (only random names & ids for moderation, never individual mood when < 3)
    ...(isHost
      ? {
          guests: votes.map((v) => ({
            guest_id: v.guest_id,
            guest_name: v.guest_name,
            voted_at: v.voted_at,
          })),
        }
      : {}),
  };
}

export const classRoomsRouter = Router();

// BF01: Keep Class Mood Room disabled (503) unless FEATURE_CLASS_MOOD_ROOM=true
classRoomsRouter.use((_req, _res, next) => {
  if (!isFeatureEnabled('FEATURE_CLASS_MOOD_ROOM')) {
    return next(new HttpError(503, 'Class Mood Room is currently disabled'));
  }
  next();
});

/** CR06 + CR17: Host creates a 90-minute Class Mood Room (Free plan: 1/day, Premium: unlimited). */
classRoomsRouter.post('/', requireAuth, wrap(async (req, res) => {
  const parsed = createClassRoomSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => i.message).join('; '));
  }
  const { max_guests } = parsed.data;

  const created = await withTx(async (tx) => {
    await checkAndCount(tx, req.user.id, 'class_rooms_per_day');
    const roomId = newId('crm');
    let code = generateRoomCode();
    for (let i = 0; i < 5; i++) {
      const [exists] = await query('SELECT 1 FROM class_rooms WHERE code = @c', { c: code }, tx);
      if (!exists) break;
      code = generateRoomCode();
    }
    const [row] = await query(
      `INSERT INTO class_rooms (room_id, host_user_id, code, status, max_guests, expires_at)
       VALUES (@id, @host, @code, 'open', @max, now() + make_interval(mins => @mins))
       RETURNING room_id, code, status, max_guests, expires_at, created_at`,
      { id: roomId, host: req.user.id, code, max: max_guests, mins: ROOM_TTL_MINUTES },
      tx
    );
    await audit(tx, req.user.id, 'Class_Rooms', roomId, 'INSERT', null, { max_guests });
    return row;
  });

  res.status(201).json({
    room_id: created.room_id,
    code: created.code.trim(),
    join_path: `/join/${created.code.trim()}`,
    status: created.status,
    max_guests: created.max_guests,
    expires_at: created.expires_at,
  });
}));

/** CR06 + CR08: Public room status by 6-char code. Expired/ended returns 404; 10 wrong codes lock IP. */
classRoomsRouter.get('/code/:code', wrap(async (req, res) => {
  const lock = checkWrongCodeLockout(req.ip);
  if (lock.locked) throw new HttpError(429, 'Too many invalid room codes. Please try again in 15 minutes.');

  const code = String(req.params.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    recordWrongCodeAttempt(req.ip);
    throw new HttpError(404, 'Room not found or expired');
  }

  const [room] = await query(
    `SELECT r.room_id, r.code, r.status, r.max_guests, r.expires_at,
            (SELECT COUNT(*)::int FROM class_room_votes v WHERE v.room_id = r.room_id) AS vote_count
     FROM class_rooms r
     WHERE r.code = @c AND r.status <> 'ended' AND r.expires_at > now()`,
    { c: code }
  );
  if (!room) {
    recordWrongCodeAttempt(req.ip);
    throw new HttpError(404, 'Room not found or expired');
  }

  res.json({
    room_id: room.room_id,
    code: room.code.trim(),
    status: room.status,
    max_guests: room.max_guests,
    vote_count: room.vote_count,
    waiting_for_more: room.vote_count < 3,
    expires_at: room.expires_at,
  });
}));

/** CR06 + CR07 + CR08: Anonymous guest join by code -> returns 2h room-scoped guest JWT (no cookies). */
classRoomsRouter.post('/code/:code/join', wrap(async (req, res) => {
  const lock = checkWrongCodeLockout(req.ip);
  if (lock.locked) throw new HttpError(429, 'Too many invalid room codes. Please try again in 15 minutes.');

  const code = String(req.params.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    recordWrongCodeAttempt(req.ip);
    throw new HttpError(404, 'Room not found or expired');
  }

  const [room] = await query(
    `SELECT r.room_id, r.code, r.status, r.max_guests, r.expires_at,
            (SELECT COUNT(*)::int FROM class_room_votes v WHERE v.room_id = r.room_id) AS vote_count
     FROM class_rooms r
     WHERE r.code = @c AND r.status <> 'ended' AND r.expires_at > now()`,
    { c: code }
  );
  if (!room) {
    recordWrongCodeAttempt(req.ip);
    throw new HttpError(404, 'Room not found or expired');
  }
  if (room.status === 'locked') throw new HttpError(403, 'This class room is locked by the host');
  if (room.vote_count >= room.max_guests) throw new HttpError(403, 'This class room has reached its guest limit');

  const guestId = newId('gst');
  const guestName = generateGuestName();
  const guestToken = signGuestToken({ guestId, roomId: room.room_id, guestName });

  res.status(201).json({
    room_id: room.room_id,
    code: room.code.trim(),
    guest_id: guestId,
    guest_name: guestName,
    guest_token: guestToken,
    expires_at: room.expires_at,
  });
}));

/** CR06 + CR10: Guest submits or updates vote (INSERT ... ON CONFLICT, 1 vote / 2s, zero free text). */
classRoomsRouter.post('/:id/vote', requireRoomGuestOnly, wrap(async (req, res) => {
  const parsed = guestVoteSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new HttpError(400, parsed.error.issues.map((i) => i.message).join('; '));
  }

  const throttle = checkGuestVoteThrottle(req.guest.guestId);
  if (!throttle.allowed) {
    res.set('Retry-After', String(Math.ceil(throttle.retryAfterMs / 1000)));
    throw new HttpError(429, 'Please wait 2 seconds between mood updates');
  }

  const [room] = await query(
    'SELECT room_id, status, max_guests, expires_at FROM class_rooms WHERE room_id = @id',
    { id: req.params.id }
  );
  if (!room || room.status === 'ended' || new Date(room.expires_at).getTime() <= Date.now()) {
    throw new HttpError(404, 'Room not found or expired');
  }

  const { mood, energy, emoji } = parsed.data;
  await withTx(async (tx) => {
    const [existing] = await query(
      'SELECT 1 FROM class_room_votes WHERE room_id = @r AND guest_id = @g',
      { r: room.room_id, g: req.guest.guestId }, tx
    );
    if (!existing) {
      const [{ cnt }] = await query(
        'SELECT COUNT(*)::int AS cnt FROM class_room_votes WHERE room_id = @r',
        { r: room.room_id }, tx
      );
      if (cnt >= room.max_guests) throw new HttpError(403, 'Room has reached its guest limit');
    }
    await query(
      `INSERT INTO class_room_votes (room_id, guest_id, guest_name, mood_label, energy, emoji, voted_at)
       VALUES (@r, @g, @n, @m, @e, @em, now())
       ON CONFLICT (room_id, guest_id) DO UPDATE SET
         mood_label = EXCLUDED.mood_label,
         energy = EXCLUDED.energy,
         emoji = EXCLUDED.emoji,
         voted_at = now()`,
      { r: room.room_id, g: req.guest.guestId, n: req.guest.guestName, m: mood, e: energy, em: emoji },
      tx
    );
  });

  const state = await buildRoomState(room.room_id, false);
  broadcastRoomEvent(room.room_id, 'state', state);
  res.json({ ok: true, guest_id: req.guest.guestId, ...state });
}));

/** CR06 + CR09: Room state with ETag (304 Not Modified) for light polling. */
classRoomsRouter.get('/:id/state', requireRoomParticipant, wrap(async (req, res) => {
  let isHost = false;
  if (req.user) {
    const [room] = await query('SELECT host_user_id FROM class_rooms WHERE room_id = @id', { id: req.params.id });
    if (!room) throw new HttpError(404, 'Class room not found');
    if (room.host_user_id !== req.user.id) throw new HttpError(403, 'Only the host or room guests may view this room');
    isHost = true;
  }

  const state = await buildRoomState(req.params.id, isHost);
  const etag = `"${sha256(JSON.stringify(state)).slice(0, 16)}"`;
  res.set('ETag', etag);
  res.set('Cache-Control', 'no-cache');
  if (req.headers['if-none-match'] === etag) {
    return res.status(304).end();
  }
  res.json(state);
}));

/** CR09: Server-Sent Events (SSE) live stream for real-time classroom updates. */
classRoomsRouter.get('/:id/events', requireRoomParticipant, wrap(async (req, res) => {
  let isHost = false;
  if (req.user) {
    const [room] = await query('SELECT host_user_id FROM class_rooms WHERE room_id = @id', { id: req.params.id });
    if (!room) throw new HttpError(404, 'Class room not found');
    if (room.host_user_id !== req.user.id) throw new HttpError(403, 'Only the host or room guests may subscribe');
    isHost = true;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const initial = await buildRoomState(req.params.id, isHost);
  res.write(`event: state\ndata: ${JSON.stringify(initial)}\n\n`);

  let set = sseSubscribers.get(req.params.id);
  if (!set) { set = new Set(); sseSubscribers.set(req.params.id, set); }
  set.add(res);

  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { /* ignore */ }
  }, 25000);
  heartbeat.unref?.();

  req.on('close', () => {
    clearInterval(heartbeat);
    set.delete(res);
    if (set.size === 0) sseSubscribers.delete(req.params.id);
  });
}));

/** CR06 + CR03: Host locks or unlocks room. */
classRoomsRouter.post('/:id/lock', requireAuth, wrap(async (req, res) => {
  const parsed = lockClassRoomSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, 'locked boolean is required');

  const [room] = await query('SELECT room_id, host_user_id, status FROM class_rooms WHERE room_id = @id', { id: req.params.id });
  if (!room) throw new HttpError(404, 'Class room not found');
  if (room.host_user_id !== req.user.id) throw new HttpError(403, 'Only the host can lock this room');
  if (room.status === 'ended') throw new HttpError(400, 'Room has already ended');

  const nextStatus = parsed.data.locked ? 'locked' : 'open';
  await query('UPDATE class_rooms SET status = @s WHERE room_id = @id', { s: nextStatus, id: room.room_id });
  const state = await buildRoomState(room.room_id, true);
  broadcastRoomEvent(room.room_id, 'state', state);
  res.json({ ok: true, status: nextStatus });
}));

/** CR06 + CR03: Host removes a guest and revokes their vote/token. */
classRoomsRouter.delete('/:id/guests/:guestId', requireAuth, wrap(async (req, res) => {
  const [room] = await query('SELECT room_id, host_user_id FROM class_rooms WHERE room_id = @id', { id: req.params.id });
  if (!room) throw new HttpError(404, 'Class room not found');
  if (room.host_user_id !== req.user.id) throw new HttpError(403, 'Only the host can remove guests');

  await withTx(async (tx) => {
    await query(
      `INSERT INTO class_room_removed_guests (room_id, guest_id)
       VALUES (@r, @g) ON CONFLICT DO NOTHING`,
      { r: room.room_id, g: req.params.guestId }, tx
    );
    await query(
      'DELETE FROM class_room_votes WHERE room_id = @r AND guest_id = @g',
      { r: room.room_id, g: req.params.guestId }, tx
    );
  });

  const state = await buildRoomState(room.room_id, true);
  broadcastRoomEvent(room.room_id, 'state', state);
  res.json({ ok: true, removed_guest_id: req.params.guestId });
}));

/** CR06 + CR08: Host ends room immediately and invalidates join code. */
classRoomsRouter.post('/:id/end', requireAuth, wrap(async (req, res) => {
  const [room] = await query('SELECT room_id, host_user_id FROM class_rooms WHERE room_id = @id', { id: req.params.id });
  if (!room) throw new HttpError(404, 'Class room not found');
  if (room.host_user_id !== req.user.id) throw new HttpError(403, 'Only the host can end this room');

  await query(
    `UPDATE class_rooms SET status = 'ended', ended_at = now() WHERE room_id = @id`,
    { id: room.room_id }
  );
  broadcastRoomEvent(room.room_id, 'ended', { room_id: room.room_id, status: 'ended' });
  res.json({ ok: true, room_id: room.room_id, status: 'ended' });
}));
