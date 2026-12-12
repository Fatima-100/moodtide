// Event log (task A18 + Phase 3 A103): validation and the one-statement insert behind POST /api/events.
//
// Phase 3 A103 additions:
//   - Adds 'dwell', 'tap', 'scroll_past', 'search', 'view' to EVENT_TYPES
//   - Stores hour_of_day (0-23)
//   - Writes ZERO behaviour rows unless user_profile.habit_learning_enabled = true
import { query, withTx } from './db.js';
import { HttpError } from './util.js';
import { learningPolicy } from './privacy-policy.js';

export const CORE_EVENT_TYPES = [
  'playback_error', 'impression', 'play_start', 'play_end', 'skip', 'replay',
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
    const contextJson = JSON.stringify(context, (key,value) =>
      /^(?:chat|transcript|wellbeing|answers|questionnaire|safety|phq\d*|gad\d*|message|support)$/i.test(key) ? undefined : value);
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
      client_event_id: text(pick(e,'client_event_id','clientEventId'),'client_event_id',100),
      decision_id: text(pick(e,'decision_id','decisionId'),'decision_id',100),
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
  if (!tx) return withTx(client => insertEvents(userId, events, client));
  if (!(await learningPolicy(userId, tx)).learning) return 0;
  const toInsert = events;
  for (const event of events) {
    if (event.suggestion_id) {
      const [owned] = await query(`SELECT 1 FROM suggestions s JOIN suggestion_batches b USING(batch_id)
        WHERE b.user_id=@u AND s.song_id=@song AND s.suggestion_id=@id`,{u:userId,song:event.song_id,id:event.suggestion_id},tx);
      if (!owned) throw new HttpError(404,'Suggestion not found');
    }
    if (!event.decision_id) continue;
    const [decision] = await query(`SELECT model_version FROM next_decisions
      WHERE user_id=@u AND chosen_song_id=@song AND decision_id=@id FOR UPDATE`,
      {u:userId,song:event.song_id,id:event.decision_id},tx);
    if (!decision) throw new HttpError(404,'Decision not found');
    event.model_version = decision.model_version;
  }
  if (!toInsert.length) return 0;

  const rows = await query(
    `INSERT INTO events (user_id, session_id, event_type, song_id, suggestion_id, "position", "value", context, hour_of_day, created_at,client_event_id,decision_id,model_version)
     SELECT @u, t.session_id, t.event_type, t.song_id, t.suggestion_id, t."position", t."value", t.context::jsonb, t.hour_of_day, COALESCE(t.at, now()),t.retry,t.decision,t.model
     FROM unnest(@sessions::text[], @types::text[], @songs::text[], @sugs::text[], @positions::int[], @values::float8[], @contexts::text[], @hours::smallint[], @ats::timestamptz[],@retry::text[],@decisions::text[],@models::text[])
          WITH ORDINALITY AS t(session_id, event_type, song_id, suggestion_id, "position", "value", context, hour_of_day, at, retry, decision, model, ord)
     ORDER BY t.ord
     ON CONFLICT (user_id,client_event_id) DO NOTHING
     RETURNING event_id,event_type,decision_id`,
    {
      u: userId,
      retry: events.map(e=>e.client_event_id), decisions: events.map(e=>e.decision_id), models: events.map(e=>e.model_version),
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
  const failed = rows.filter(r=>r.event_type==='playback_error' && r.decision_id).map(r=>r.decision_id);
  if (failed.length) await query("UPDATE next_decisions SET playback_failed=true WHERE user_id=@u AND decision_id=ANY(@ids::text[])",{u:userId,ids:failed},tx);
  return rows.length;
}
