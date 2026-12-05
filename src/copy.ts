/**
 * Central warm, non-clinical microcopy for MoodTide ("Calm Tide" Phase 2).
 * Keep human-facing wording here so tone and translations stay consistent.
 */
export const COPY = {
  greetings: {
    morning: 'Good morning',
    afternoon: 'Good afternoon',
    evening: 'Good evening',
    night: 'Quiet night',
    subtitleFallback: 'Pick a mood or take two minutes to breathe.',
  },
  moodWeather: {
    happy: 'Bright Tide',
    calm: 'Calm Tide',
    sad: 'Gentle Rain',
    energetic: 'Electric Tide',
    stressed: 'Quiet Shore',
  },
  emptyStates: {
    noSuggestionsTitle: 'No songs queued yet',
    noSuggestionsBody: 'Tap how you feel above and we will put together a fresh mix for this moment.',
    noHistoryTitle: 'Nothing played yet',
    noHistoryBody: 'Tracks you listen to will rest here so you can return to them anytime.',
    noPlaylistsTitle: 'No playlists yet',
    noPlaylistsBody: 'Save tracks you love or ask MoodTide for a moment mix to get started.',
    offlineTitle: 'You are offline right now',
    offlineBody: 'Saved screens remain available; playback will pick back up once reconnected.',
  },
  errors: {
    friendlyLoad: 'That took a little too long to load. Let us give it another try.',
    friendlySave: 'We could not save that change just now. Please try again in a moment.',
    rateLimited: 'Too many attempts right now — please wait a short moment before trying again.',
  },
  signup: {
    welcomeHeadline: 'Music that meets you where you are',
    welcomeSub: 'Take 60 seconds to shape your starting mix — skip anything optional anytime.',
    handleWhy: 'Why we ask: lets friends find you safely when you choose to connect.',
    termsLabel: 'I understand MoodTide is a music and non-clinical reflection companion and agree to the privacy terms.',
    ageWhy: 'Why we ask: tunes life-stage recommendations and keeps sensitive prompts hidden for listeners under 18.',
    under18Notice: 'Lighter mode active: relationship status prompts and public profiles stay hidden for listeners under 18.',
    professionWhy: 'Why we ask: helps understand listening rhythms (like study breaks or evening commutes). Optional.',
    relationshipWhy: 'Why we ask: completely optional and private — never shown to other users.',
    relationshipOptIn: 'Allow MoodTide to gently factor this into mood mix weightings (max 5%).',
    cityWhy: 'Why we ask: powers optional local timing (such as quiet Friday/Maghrib cards) without tracking GPS.',
    adventurousWhy: 'Slides between familiar favourites (10%) and brand-new discoveries (30%).',
  },
  player: {
    sleepSet: 'Sleep timer set — volume will fade softly before pausing.',
    sleepEnded: 'Sleep timer finished. Good night.',
    focusSet: 'Focus timer started — enjoy the session.',
    focusEnded: 'Focus block complete. Stretch or take a breather.',
    moreLikeThis: 'Got it — queuing more music with this vibe.',
    lessLikeThis: 'Understood — we will ease back on tracks like this.',
  },
  breathing: {
    title: '2-Minute Breathing Break',
    subtitle: 'Four gentle counts each phase. Nothing to score or fix — just pause for two minutes.',
    phases: [
      { key: 'inhale', label: 'Breathe in gently', seconds: 4 },
      { key: 'hold', label: 'Hold softly', seconds: 4 },
      { key: 'exhale', label: 'Let it out slowly', seconds: 4 },
      { key: 'rest', label: 'Rest empty', seconds: 4 },
    ] as const,
    completed: 'Two calm minutes complete. Stay as long as you like.',
  },
  milestones: {
    firstLike: 'Saved! Your taste profile gets smarter with every track you love.',
    firstPlaylist: 'First playlist created — it will always be waiting here for you.',
    firstJourney: 'First mood journey logged — see how your sound shifts over time.',
  },
} as const;
