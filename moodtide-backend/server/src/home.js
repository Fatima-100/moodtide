// Unified Fast Home endpoint (task A55): GET /api/home
// Returns time-aware greeting, current mood estimate, Mood Weather card, and top 3 shelves
// in a single parallel round-trip so the "Calm Tide" Home screen loads fast.
import { Router } from 'express';
import { query } from './db.js';
import { HttpError, wrap } from './util.js';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const MOOD_WEATHER_MAP = {
  happy: { adj: 'Bright', icon: 'sun' },
  calm: { adj: 'Calm', icon: 'wave' },
  sad: { adj: 'Gentle', icon: 'rain' },
  energetic: { adj: 'Electric', icon: 'spark' },
  stressed: { adj: 'Grounding', icon: 'breeze' },
};

/** Pure helper (unit-testable without DB) for time-, weekday-, and mood-aware greetings. */
export function buildGreeting({ displayName, hour = 12, weekdayIndex = 0, mood = 'calm' }) {
  const name = displayName || 'there';
  let timeOfDay = 'afternoon';
  let prefix = 'Good afternoon';
  if (hour >= 5 && hour < 12) {
    timeOfDay = 'morning';
    prefix = 'Good morning';
  } else if (hour >= 12 && hour < 17) {
    timeOfDay = 'afternoon';
    prefix = 'Good afternoon';
  } else if (hour >= 17 && hour < 22) {
    timeOfDay = 'evening';
    prefix = 'Good evening';
  } else {
    timeOfDay = 'night';
    prefix = 'Quiet night';
  }

  const weekday = WEEKDAYS[weekdayIndex] || 'Today';
  const weatherInfo = MOOD_WEATHER_MAP[mood] || MOOD_WEATHER_MAP.calm;
  const timeLabel = timeOfDay.charAt(0).toUpperCase() + timeOfDay.slice(1);

  return {
    greeting: {
      title: `${prefix}, ${name}`,
      subtitle: `${weekday} ${timeOfDay} · Pick a mood or talk it through`,
      time_of_day: timeOfDay,
      weekday,
    },
    mood_weather: {
      label: `${weatherInfo.adj} ${timeLabel}`,
      icon: weatherInfo.icon,
      mood,
    },
  };
}

export const homeRouter = Router();

homeRouter.get('/', wrap(async (req, res) => {
  const userId = req.user.id;

  const [userRows, moodRows, moodShelfRows, continueRows, trendingRows] = await Promise.all([
    query(
      `SELECT u.user_id, u.username, u.tz, u.region_pref,
              p.display_name, p.onboarding_step, p.prayer_aware, p.city,
              EXTRACT(HOUR FROM now() AT TIME ZONE COALESCE(NULLIF(u.tz, ''), 'Asia/Karachi'))::int AS local_hour,
              EXTRACT(DOW  FROM now() AT TIME ZONE COALESCE(NULLIF(u.tz, ''), 'Asia/Karachi'))::int AS local_dow
       FROM users u
       LEFT JOIN user_profile p ON p.user_id = u.user_id
       WHERE u.user_id = @u`,
      { u: userId }
    ),
    query(
      `SELECT detected_mood, mood_score, calculated_at
       FROM mood_scores
       WHERE user_id = @u
       ORDER BY calculated_at DESC
       LIMIT 1`,
      { u: userId }
    ),
    query(
      `WITH latest_batch AS (
         SELECT batch_id FROM suggestion_batches WHERE user_id = @u ORDER BY created_at DESC LIMIT 1
       )
       SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
              s.region, s.content_type, a.name AS artist_name, al.cover_url,
              sg.suggestion_id, sg.total_score, sg.is_exploration,
              r.reason_text AS reason
       FROM suggestions sg
       JOIN latest_batch lb ON lb.batch_id = sg.batch_id
       JOIN songs s ON s.song_id = sg.song_id
       JOIN artists a ON a.artist_id = s.artist_id
       LEFT JOIN albums al ON al.album_id = s.album_id
       LEFT JOIN LATERAL (
         SELECT reason_text FROM suggestion_reasons sr WHERE sr.suggestion_id = sg.suggestion_id ORDER BY contribution DESC LIMIT 1
       ) r ON true
       WHERE s.is_active = true
       ORDER BY sg.rank_position ASC
       LIMIT 8`,
      { u: userId }
    ),
    query(
      `SELECT DISTINCT ON (s.song_id)
              s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
              s.region, s.content_type, a.name AS artist_name, al.cover_url,
              h.listened_sec, h.completed, h.played_at
       FROM listening_history h
       JOIN songs s ON s.song_id = h.song_id
       JOIN artists a ON a.artist_id = s.artist_id
       LEFT JOIN albums al ON al.album_id = s.album_id
       WHERE h.user_id = @u AND s.is_active = true
       ORDER BY s.song_id, h.played_at DESC`,
      { u: userId }
    ),
    query(
      `SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
              s.region, s.content_type, a.name AS artist_name, al.cover_url,
              c.position AS chart_position
       FROM chart_tracks c
       JOIN songs s ON s.song_id = c.song_id
       JOIN artists a ON a.artist_id = s.artist_id
       LEFT JOIN albums al ON al.album_id = s.album_id
       WHERE lower(c.country) = 'pakistan' AND s.is_active = true
       ORDER BY c.position ASC
       LIMIT 8`
    ),
  ]);

  const u = userRows[0];
  if (!u) throw new HttpError(404, 'User not found');

  const latestMood = moodRows[0];
  const mood = latestMood?.detected_mood ?? 'calm';
  const confidence = latestMood ? +(Math.min(1, Math.max(0, Number(latestMood.mood_score) / 100))).toFixed(2) : 0.4;

  const { greeting, mood_weather } = buildGreeting({
    displayName: u.display_name || u.username,
    hour: u.local_hour,
    weekdayIndex: u.local_dow,
    mood,
  });

  // Sort continue listening most-recent first (top 6)
  const continueItems = [...continueRows]
    .sort((a, b) => new Date(b.played_at) - new Date(a.played_at))
    .slice(0, 6)
    .map((r) => ({ ...r, reason: r.completed ? 'Recently played' : 'Pick up where you left off' }));

  // Fallback for Trending in Pakistan if chart_tracks has no linked songs yet
  let trendingItems = trendingRows.map((r) => ({ ...r, reason: `#${r.chart_position} in Pakistan` }));
  if (trendingItems.length === 0) {
    const fallback = await query(
      `SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
              s.region, s.content_type, a.name AS artist_name, al.cover_url
       FROM songs s
       JOIN artists a ON a.artist_id = s.artist_id
       LEFT JOIN albums al ON al.album_id = s.album_id
       WHERE s.is_active = true AND s.content_type = 'music'
       ORDER BY (CASE WHEN s.region = 'pakistani' THEN 1 ELSE 0 END) DESC, s.popularity DESC
       LIMIT 8`
    );
    trendingItems = fallback.map((r) => ({ ...r, reason: 'Popular in Pakistan' }));
  }

  const shelves = [
    {
      id: 'for_your_mood',
      title: `For your ${mood} ${greeting.time_of_day}`,
      items: moodShelfRows.map((r) => ({ ...r, reason: r.reason || `Matches your ${mood} mood` })),
    },
    ...(continueItems.length
      ? [{ id: 'continue_listening', title: 'Continue listening', items: continueItems }]
      : []),
    {
      id: 'trending_pakistan',
      title: 'Trending in Pakistan',
      items: trendingItems,
    },
  ];

  res.json({
    greeting,
    current_mood: {
      mood,
      confidence,
      should_talk_it_through: confidence < 0.55,
      accent: mood,
      calculated_at: latestMood?.calculated_at ?? null,
    },
    mood_weather,
    onboarding_step: u.onboarding_step ?? 0,
    shelves,
    active_program: null, // populated in Block 15 (A80)
  });
}));
