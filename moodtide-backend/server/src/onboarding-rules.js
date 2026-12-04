// Onboarding & user profile pure rules (tasks A31, A51-A53).
// Zero database dependencies so unit tests run anywhere.

export const LANGUAGES = ['urdu', 'punjabi', 'english', 'hindi', 'korean', 'japanese', 'arabic'];
export const LISTENING_TIMES = ['morning', 'afternoon', 'evening', 'night', 'commute', 'study'];
export const AGE_BANDS = ['under_18', '18_24', '25_34', '35_44', '45_plus'];
export const PROFESSIONS = ['student', 'working_professional', 'creative_artist', 'freelancer', 'homemaker', 'between_jobs', 'other'];
export const RELATIONSHIP_STATUSES = ['single', 'in_a_relationship', 'engaged', 'married', 'prefer_not_to_say'];
export const PURPOSES = ['relax', 'focus', 'workout', 'commute', 'mood_lift', 'sleep', 'devotional', 'discover'];
export const PROFILE_VISIBILITIES = ['friends_only', 'public'];

export const AFFINITY_CHOSEN = 4.0;      // a genre the user picked
export const AFFINITY_SEED_ARTIST = 4.5; // a favourite artist (and their primary genre) picked at sign-up
export const AFFINITY_OTHER = 2.5;       // every other music genre (also the engine's own default)

export const HANDLE_RE = /^[a-zA-Z0-9_]{3,20}$/;

// the region of the music each language is sung in (songs.region)
const LANGUAGE_REGION = {
  urdu: 'pakistani',
  punjabi: 'punjabi',
  english: 'international',
  hindi: 'indian',
  korean: 'korean',
  japanese: 'japanese',
  arabic: 'international',
};
const ASIAN = ['indian', 'korean', 'japanese'];

/**
 * The region preference (users.region_pref) for the chosen languages, or null when no language was chosen.
 */
export function regionFromLanguages(languages) {
  const regions = [...new Set((languages || []).map((l) => LANGUAGE_REGION[l]).filter(Boolean))];
  if (regions.length === 0) return null;
  if (regions.length === 1) return regions[0];
  return regions.every((r) => ASIAN.includes(r)) ? 'asian' : 'all';
}

/**
 * Maps the "How adventurous are you?" slider (0..1) to a starting exploration rate:
 *   r0 = 0.10 + 0.20 * slider   (0.10 -> 0.30, 0.20 at midpoint 0.5).
 */
export function exploreRateFromAdventurousness(slider = 0.5) {
  const s = Number.isFinite(Number(slider)) ? Math.max(0, Math.min(1, Number(slider))) : 0.5;
  return +(0.10 + 0.20 * s).toFixed(2);
}

/**
 * Enforces under-18 privacy and safety rules before saving a profile patch:
 * under-18 accounts cannot store relationship status, cannot opt into status personalisation,
 * and are locked to 'friends_only' profile visibility.
 */
export function enforceUnder18Rules(data = {}) {
  if (data.age_band !== 'under_18') {
    return { data: { ...data }, enforced: false };
  }
  return {
    data: {
      ...data,
      relationship_status: 'prefer_not_to_say',
      personalise_with_status: false,
      profile_visibility: 'friends_only',
    },
    enforced: true,
  };
}

export function isValidHandle(handle) {
  return typeof handle === 'string' && HANDLE_RE.test(handle);
}
