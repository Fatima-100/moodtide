// Phase 3 Task A109: Rule-based gentle wellbeing signal with strict non-diagnostic wording.
import { Router } from 'express';
import { query } from './db.js';
import { wrap } from './util.js';

export const FORBIDDEN_DIAGNOSTIC_WORDS = [
  'depressed',
  'depression',
  'disorder',
  'diagnosis',
  'diagnose',
  'diagnosed',
  'anxiety disorder',
  'bipolar',
  'ptsd',
  'schizophrenia',
  'mental illness',
  'clinical',
  'you have',
  'you are suffering',
];

export const GENTLE_WELLBEING_CARDS = {
  gentle_late_nights: {
    card_id: 'gentle_late_nights',
    title: 'A gentle check-in',
    message: 'We noticed a few quiet late-night listening sessions recently. Would you like to take a 2-minute breathing break or view trusted support contacts?',
    cta_label: 'View support & contacts',
    secondary_label: '2-minute breathing break',
    safety_route: '/safety',
  },
  gentle_restless_skips: {
    card_id: 'gentle_restless_skips',
    title: 'Hard to find the right sound?',
    message: 'We noticed quite a few skipped tracks today. Would you like to pause for a calm reset or talk through your mood?',
    cta_label: 'View support & contacts',
    secondary_label: 'Talk it through',
    safety_route: '/safety',
  },
  gentle_heavy_week: {
    card_id: 'gentle_heavy_week',
    title: 'Checking in gently',
    message: 'We noticed a few heavier check-ins over the past few days. Would you like to explore a calm listening break or keep helpful contacts handy?',
    cta_label: 'View support & contacts',
    secondary_label: 'Open wellbeing check',
    safety_route: '/safety',
  },
};

/**
 * Throws if any forbidden diagnostic / clinical phrase appears in user-facing text.
 */
export function assertNonDiagnosticCopy(text) {
  const lower = String(text || '').toLowerCase();
  for (const bad of FORBIDDEN_DIAGNOSTIC_WORDS) {
    const re = new RegExp(`\\b${bad.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (re.test(lower)) {
      throw new Error(`Forbidden diagnostic wording detected: "${bad}"`);
    }
  }
  return true;
}

export async function evaluateWellbeingSignal(userId, tx = null) {
  const [lateSad, quickSkips, heavyCheckins] = await Promise.all([
    query(
      `SELECT COUNT(*)::int AS cnt
       FROM listening_history
       WHERE user_id = @u
         AND played_at >= now() - interval '7 days'
         AND mood_at_play = 'sad'
         AND (EXTRACT(HOUR FROM played_at) >= 23 OR EXTRACT(HOUR FROM played_at) <= 4)`,
      { u: userId },
      tx
    ),
    query(
      `SELECT COUNT(*)::int AS cnt
       FROM listening_history
       WHERE user_id = @u
         AND played_at >= now() - interval '24 hours'
         AND completed = false
         AND listened_sec < 15`,
      { u: userId },
      tx
    ),
    query(
      `SELECT COUNT(*)::int AS cnt
       FROM mood_checkins
       WHERE user_id = @u
         AND checked_at >= now() - interval '3 days'
         AND mood_label IN ('sad', 'stressed')`,
      { u: userId },
      tx
    ),
  ]);

  const lateCount = Number(lateSad[0]?.cnt || 0);
  const skipCount = Number(quickSkips[0]?.cnt || 0);
  const heavyCount = Number(heavyCheckins[0]?.cnt || 0);

  let card = null;
  if (lateCount >= 3) card = GENTLE_WELLBEING_CARDS.gentle_late_nights;
  else if (skipCount >= 5) card = GENTLE_WELLBEING_CARDS.gentle_restless_skips;
  else if (heavyCount >= 3) card = GENTLE_WELLBEING_CARDS.gentle_heavy_week;

  if (card) {
    assertNonDiagnosticCopy(`${card.title} ${card.message}`);
  }

  return {
    triggered: Boolean(card),
    card,
    signals: {
      late_night_sad_plays_7d: lateCount,
      quick_skips_24h: skipCount,
      heavy_checkins_3d: heavyCount,
    },
  };
}

export const wellbeingSignalRouter = Router();

wellbeingSignalRouter.get('/signal', wrap(async (req, res) => {
  res.json(await evaluateWellbeingSignal(req.user.id));
}));
