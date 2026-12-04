// Prayer-time & Friday-aware gentle suggestions (task A61).
// Uses only city name (zero GPS coordinates stored, zero external API quota).
// Opt-in via user_profile.prayer_aware = true.
import { Router } from 'express';
import { query } from './db.js';
import { wrap } from './util.js';

export const SUPPORTED_CITIES = [
  'Lahore', 'Karachi', 'Islamabad', 'Rawalpindi', 'Peshawar', 'Quetta', 'Multan', 'Faisalabad',
];

/**
 * Pure helper (unit-testable without DB).
 * Returns a gentle devotional/calm suggestion card only when opted in and within a window.
 */
export function getPrayerCard({ prayerAware = false, city = null, hour = 12, weekdayIndex = 1 }) {
  if (!prayerAware) return { enabled: false, city: null, card: null };
  const labelCity = city || 'Pakistan';

  // Friday afternoon (Jummah window: 11:00 - 15:00)
  if (weekdayIndex === 5 && hour >= 11 && hour < 15) {
    return {
      enabled: true,
      city: labelCity,
      card: {
        kind: 'jummah',
        title: 'Jummah Mubarak',
        subtitle: `Peaceful Naat & Hamd selections for Friday afternoon in ${labelCity}`,
        recommended_content_type: 'islamic',
        recommended_mood: 'calm',
      },
    };
  }

  // Fajr window (04:00 - 06:00)
  if (hour >= 4 && hour < 6) {
    return {
      enabled: true,
      city: labelCity,
      card: {
        kind: 'fajr',
        title: 'Peaceful Fajr Morning',
        subtitle: `Quiet Hamd & gentle dawn reflections for ${labelCity}`,
        recommended_content_type: 'islamic',
        recommended_mood: 'calm',
      },
    };
  }

  // Maghrib window (17:00 - 19:00)
  if (hour >= 17 && hour < 19) {
    return {
      enabled: true,
      city: labelCity,
      card: {
        kind: 'maghrib',
        title: 'Maghrib Calm',
        subtitle: `Unwind with soothing devotional or acoustic tracks in ${labelCity}`,
        recommended_content_type: 'islamic',
        recommended_mood: 'calm',
      },
    };
  }

  return { enabled: true, city: labelCity, card: null };
}

export const prayerRouter = Router();

prayerRouter.get('/prayer-card', wrap(async (req, res) => {
  const [row] = await query(
    `SELECT COALESCE(p.prayer_aware, false) AS prayer_aware,
            p.city,
            EXTRACT(HOUR FROM now() AT TIME ZONE COALESCE(NULLIF(u.tz, ''), 'Asia/Karachi'))::int AS local_hour,
            EXTRACT(DOW  FROM now() AT TIME ZONE COALESCE(NULLIF(u.tz, ''), 'Asia/Karachi'))::int AS local_dow
     FROM users u
     LEFT JOIN user_profile p ON p.user_id = u.user_id
     WHERE u.user_id = @u`,
    { u: req.user.id }
  );

  res.json(getPrayerCard({
    prayerAware: !!row?.prayer_aware,
    city: row?.city ?? null,
    hour: row?.local_hour ?? 12,
    weekdayIndex: row?.local_dow ?? 1,
  }));
}));
