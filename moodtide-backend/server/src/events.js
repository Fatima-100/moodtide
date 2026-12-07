// Event log (task A18 + Phase 3 A103): validation and the one-statement insert behind POST /api/events.
//
// Phase 3 A103 additions:
//   - Adds 'dwell', 'tap', 'scroll_past', 'search', 'view' to EVENT_TYPES
//   - Stores hour_of_day (0-23)
//   - Writes ZERO behaviour rows unless user_profile.habit_learning_enabled = true
import { query } from './db.js';
import { HttpError } from './util.js';

export const CORE_EVENT_TYPES = [
  'impression', 'play_start', 'play_end', 'skip', 'replay',
  'like', 'add_to_playlist', 'share', 'checkin', 'not_my_mood',
];

export const BEHAVIOUR_EVENT_TYPES = ['dwell', 'tap', 'scroll_past', 'search', 'view'];
export const BEHAVIOUR_EVENT_SET = new Set(BEHAVIOUR_EVENT_TYPES);
export const EVENT_TYPES = [...CORE_EVENT_TYPES, ...BEHAVIOUR_EVENT_TYPES];

export const MAX_BATCH = 50;
const MAX_CONTEXT_CHARS = 1000;
const WEEK_MS = 7 * 24 * 3600 * 1000;

const bad = (msg) => { throw new HttpError(400, msg); };
const pick = (e, snake, camel) => e[snake] ?? e[camel];

export function parseEvents(body, now = Date.now()) {
  const list = Array.isArray(body) ? body : body?.events;
  if (!Array.isArray(list)) bad('Send a JSON array of events, or { "events": [ ... ] }');
  if (list.length === 0) bad('The batch is empty');
  if (list.length > MAX_BATCH) bad(`At most ${MAX_BATCH} events per request (got ${list.length})`);
  const defaultSession = Array.isArray(body) ? null : (body.session_id ?? body.sessionId ?? null);

  return list.map((e, i) => {
    const at = `event ${i}`;
    if (!e || typeof e !== 'object' || Array.isArray(e)) bad(`${at}: must be an object`);

    const type = pick(e, 'event_type', 'eventType');
    if (!EVENT_TYPES.includes(type)) bad(`${at}: event_type ${JSON.stringify(type)} is not allowed. Use one of: ${EVENT_TYPES.join(', ')}`);

    const text = (v, name, max) => {
      if (v == null) return null;
      if (typeof v !== 'string' || !v.trim() || v.length > max) bad(`${at}: ${name} must be a non-empty string of at most ${max} characters`);
      return v.trim();
    };
    const songId = text(pick(e, 'song_id', 'songId'), 'song_id', 100);
    if (type !== 'checkin' && type !== 'search' && type !== 'view' && !songId) {
      bad(`${at}: song_id is required for ${type}`);
    }
    const suggestionId = text(pick(e, 'suggestion_id', 'suggestionId'), 'suggestion_id', 100);
    const sessionId = text(pick(e, 'session_id', 'sessionId') ?? defaultSession, 'session_id', 64);

    const position = e.position ?? null;
    if (position !== null && !(Number.isInteger(position) && position >= 0 && position <= 10000)) bad(`${at}: position must be an integer from 0 to 10000`);
    const value = e.value ?? null;
    if (value !== null && !(typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e9)) bad(`${at}: value must be a number`);

    const context = e.context ?? {};
    if (typeof context !== 'object' || Array.isArray(context)) bad(`${at}: context must be an object`);
    const contextJson = JSON.stringify(context);
    if (contextJson.length > MAX_CONTEXT_CHARS) bad(`${at}: context is too large (at most ${MAX_CONTEXT_CHARS} characters as JSON)`);

    // the device time is only trusted when it is plausible
    let when = null;
    let refDate = new Date(now);
    if (e.at != null) {
      const t = typeof e.at === 'number' ? e.at : Date.parse(e.at);
      if (Number.isNaN(t)) bad(`${at}: "at" is not a valid time`);
      if (t >= now - WEEK_MS && t <= now + 5 * 60 * 1000) {
        refDate = new Date(t);
        when = refDate.toISOString();
      }
    }
    const explicitHour = pick(e, 'hour_of_day', 'hourOfDay');
    const hourOfDay = Number.isInteger(explicitHour) && explicitHour >= 0 && explicitHour <= 23
      ? explicitHour
      : refDate.getUTCHours();

    return {
      session_id: sessionId,
      event_type: type,
      song_id: songId,
      suggestion_id: suggestionId,
      position,
      value,
      context: contextJson,
      at: when,
      hour_of_day: hourOfDay,
    };
  });
}

/**
 * All events in ONE statement.
 * A103 Privacy gate: behaviour events (dwell, tap, scroll_past, search, view)
 * are dropped (0 rows inserted) unless user_profile.habit_learning_enabled = true.
 */
export async function insertEvents(userId, events, tx = null) {
  let toInsert = events;
  const hasBehaviour = events.some((e) => BEHAVIOUR_EVENT_SET.has(e.event_type));
  if (hasBehaviour) {
    const prof = await query(
      'SELECT habit_learning_enabled FROM user_profile WHERE user_id = @u',
      { u: userId },
      tx
    );
    const allowed = Boolean(prof[0]?.habit_learning_enabled);
    if (!allowed) {
      toInsert = events.filter((e) => !BEHAVIOUR_EVENT_SET.has(e.event_type));
    }
  }
  if (!toInsert.length) return 0;

  const rows = await query(
    `INSERT INTO events (user_id, session_id, event_type, song_id, suggestion_id, "position", "value", context, hour_of_day, created_at)
     SELECT @u, t.session_id, t.event_type, t.song_id, t.suggestion_id, t."position", t."value", t.context::jsonb, t.hour_of_day, COALESCE(t.at, now())
     FROM unnest(@sessions::text[], @types::text[], @songs::text[], @sugs::text[], @positions::int[], @values::float8[], @contexts::text[], @hours::smallint[], @ats::timestamptz[])
          WITH ORDINALITY AS t(session_id, event_type, song_id, suggestion_id, "position", "value", context, hour_of_day, at, ord)
     ORDER BY t.ord
     RETURNING event_id`,
    {
      u: userId,
      sessions: toInsert.map((e) => e.session_id),
      types: toInsert.map((e) => e.event_type),
      songs: toInsert.map((e) => e.song_id),
      sugs: toInsert.map((e) => e.suggestion_id),
      positions: toInsert.map((e) => e.position),
      values: toInsert.map((e) => e.value),
      contexts: toInsert.map((e) => e.context),
      hours: toInsert.map((e) => e.hour_of_day),
      ats: toInsert.map((e) => e.at),
    },
    tx
  );
  return rows.length;
}
