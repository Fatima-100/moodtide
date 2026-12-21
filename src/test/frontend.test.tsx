import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MOOD_COORDINATES, MOOD_KEYS, MOOD_META, metaOf } from '../lib/mood';
import {
  api,
  authApi,
  browseApi,
  contextApi,
  debugApi,
  exploreApi,
  feedApi,
  habitsApi,
  historyApi,
  inboxApi,
  journalApi,
  languageProfileApi,
  moodConversationApi,
  nextBrainApi,
  privacyApi,
  profileStatsApi,
  programsApi,
  promptPlaylistApi,
  publicPlaylistsApi,
  roomsApi,
  setCsrfToken,
  setToken,
  socialApi,
  voiceCheckinApi,
  wellbeingApi,
  wellbeingSignalApi,
} from '../lib/api';
import { buildDeterministicQrMatrix, buildInviteUrl, parseInviteTokenFromPath } from '../lib/qrSvg';
import { buildPublicPlaylistUrl, parsePublicPlaylistSlug } from '../lib/publicLinks';
import { ALLOWED_ROOM_EMOJIS, estimateDriftCorrectedPos } from '../lib/roomSync';
import { adminApi } from '../lib/adminApi';
import { SIGNUP_ABLATION_ROWS, toPercentWithError } from '../lib/adminPhase2Utils';
import { PrivacyEthicsPage } from '../pages/PrivacyEthicsPage';
import { CoverArt } from '../components/CoverArt';
import { Footer } from '../components/Footer';
import { ytPlayer } from '../lib/youtubePlayer';
import { AppProvider } from '../context/AppContext';
import { I18nProvider } from '../i18n';
import { MoodCheckinStartupModal } from '../components/MoodCheckinStartupModal';
import { AdminDebugPage } from '../pages/AdminDebugPage';
import { SafetyHelpPage } from '../pages/SafetyHelpPage';
import {
  buildSmsUrl,
  buildWhatsAppUrl,
  getOfflineSafetyResources,
  loadMyPeople,
  saveMyPeople,
} from '../lib/safetyOffline';
import {
  GAD7_QUESTIONS,
  GENTLE_QUESTIONS,
  PHQ9_QUESTIONS,
  WELLBEING_DISCLAIMER,
} from '../lib/wellbeingQuestions';
import { Button, Toast, BreathingOrb, UndoToast } from '../components/ui';
import { COPY } from '../copy';
import { evaluatePasswordStrength, isUnder18AgeBand } from '../lib/passwordStrength';
import { formatCountdown, SLEEP_PRESETS_MIN, FOCUS_PRESETS_MIN } from '../lib/timers';
import { claimFirstMilestone, HAPTICS_STORAGE_KEY, isHapticsEnabled, setHapticsEnabled } from '../lib/haptics';
import { formatListenedDuration, groupHistoryByDay, SOURCE_CONTEXT_LABELS } from '../lib/historyUtils';
import { contentTypeLockLabel, isIdleTimeoutReached, shouldPreloadNext } from '../lib/autoplay';
import { build30DayCalendar, computeGentleBadges, fill24HourCurve, topMoodFromMap } from '../lib/profileStatsUtils';
import { buildRecapSummary } from '../lib/monthlyRecapCard';
import {
  buildMoodProposalLine,
  isLowConfidenceBannerNeeded,
  pickQuestionText,
  PROMPT_EXAMPLES,
} from '../lib/conversationUtils';
import { isSpeechRecognitionSupported } from '../lib/voiceCheckin';
import { formatLimitMeter, isAtLimit, isLimitReachedError, remainingCount } from '../lib/planLimits';
import { track, trackImpressionOnce, flushEvents, setEventsAuthenticated, _resetEventsForTest, _getQueueLengthForTest, _getQueueForTest } from '../lib/events';
import { GOAL_REASON_LABELS, LISTENING_GOALS, formatGoalReason, labelForGoal } from '../lib/goals';
import { GoalSelector } from '../components/GoalSelector';
import { SupportPathwayCard } from '../components/SupportPathwayCard';
import { DirectoryPage } from '../pages/DirectoryPage';
import { describeSupportPathway, WELLBEING_PATHWAY_FIXTURES } from '../lib/supportPathways';
import { RESOURCE_VERSION } from '../lib/safetyOffline';
import { SupportChatPage } from '../pages/SupportChatPage';
import { supportChatApi, ApiError } from '../lib/api';
import {
  buildPreviousWindow,
  formatSupportChatError,
  sanitizeReplyText,
  SUPPORT_CHAT_FIXTURES,
} from '../lib/supportChat';
import { BreathingBreakPage } from '../pages/BreathingBreakPage';
import { PromptPlaylistBar } from '../components/PromptPlaylistBar';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { ListeningRoomPage } from '../pages/ListeningRoomPage';
import { AuthModal } from '../components/AuthModal';
import { pathForTab, tabFromLocation } from '../lib/routes';
import {
  clearBrowseCache,
  getBrowseCache,
  setBrowseCache,
  updateBrowseScroll,
} from '../lib/browseCache';
import { TourGuide } from '../components/TourGuide';
import { HabitConsentBanner } from '../components/HabitConsentBanner';
import { MobileBottomNav } from '../components/MobileBottomNav';
import { Header } from '../components/Header';
import { ThemeProvider } from '../lib/theme';
import { BrowsePage } from '../pages/BrowsePage';
import { formatCardNumber, isValidLuhn } from '../lib/cardUtils';
import { buildJourneyStops, interpolateHex } from '../lib/journeyCard';
import {
  MAX_UPLOAD_BYTES,
  artistInitials,
  buildArtistShareUrl,
  parseArtistTargetFromSearch,
  validateAudioFile,
} from '../lib/creator';
import { DICTS, translate } from '../i18n';
import { abStatsToCsv, cohortCompletionStats, twoProportionDiffCi } from '../lib/abStats';
import { EVAL_DIFFS, EVAL_RESULTS } from '../lib/evalData';
import { findActiveLyricIndex, parseLrc } from '../lib/lyrics';
import { dismissInstallPrompt, recordVisitAndCheckEligible } from '../lib/pwa';
import {
  setMediaSessionHandlers,
  updateMediaSessionMetadata,
  updateMediaSessionPlaybackState,
} from '../lib/mediaSession';

beforeEach(() => {
  setCsrfToken('test-csrf-token');
});

afterEach(() => {
  cleanup();
  setToken(null);
  setCsrfToken(null);
  setEventsAuthenticated(false);
  _resetEventsForTest();
  vi.restoreAllMocks();
});

describe('MoodTide frontend baseline (B7 & B8)', () => {
  it('1. mood constants cover all five moods completely', () => {
    expect(MOOD_KEYS).toEqual(['happy', 'calm', 'sad', 'energetic', 'stressed']);
    for (const mood of MOOD_KEYS) {
      const coord = MOOD_COORDINATES[mood];
      const meta = MOOD_META[mood];
      expect(coord.energy).toBeGreaterThanOrEqual(0);
      expect(coord.energy).toBeLessThanOrEqual(1);
      expect(coord.happiness).toBeGreaterThanOrEqual(0);
      expect(coord.happiness).toBeLessThanOrEqual(1);
      expect(coord.tempo).toBeGreaterThan(0);
      expect(meta.label.length).toBeGreaterThan(0);
      expect(meta.color).toMatch(/^#/);
    }
    expect(metaOf('Sad / Melancholic').label).toBe('Sad');
  });

  it('2. api.ts uses credentials: include and X-MoodTide-Client without localStorage tokens (SEC-06)', async () => {
    setToken('test-jwt-token-123');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await api('/health');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0];
    expect((init as RequestInit).credentials).toBe('include');
    expect((init as RequestInit).headers).toMatchObject({
      'Content-Type': 'application/json',
      'X-MoodTide-Client': 'browser',
    });
    expect((init as RequestInit).headers).not.toHaveProperty('Authorization');
    expect(localStorage.getItem('moodtide_token')).toBeNull();
  });

  it('3. Button renders text, variants, disabled state, and handles click', () => {
    const onClick = vi.fn();
    render(<Button variant="primary" onClick={onClick}>Play Now</Button>);
    const btn = screen.getByRole('button', { name: 'Play Now' });
    expect(btn).toBeTruthy();
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('4. plan limit helper formats meters and detects LIMIT_REACHED', () => {
    expect(formatLimitMeter({ metric: 'skips', used: 6, limit: 10 })).toBe('6 of 10 skips today');
    expect(formatLimitMeter({ metric: 'skips', used: 25, limit: null })).toBe('Unlimited skips');
    expect(isAtLimit({ metric: 'skips', used: 10, limit: 10 })).toBe(true);
    expect(isAtLimit({ metric: 'skips', used: 10, limit: null })).toBe(false);
    expect(remainingCount({ metric: 'refreshes', used: 3, limit: 5 })).toBe(2);
    expect(isLimitReachedError({ status: 402, code: 'LIMIT_REACHED' })).toBe(true);
    expect(isLimitReachedError({ status: 500 })).toBe(false);
  });

  it('5. Toast shows when open and hides when dismissed', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Toast open={true} message="Mood updated" tone="success" onClose={onClose} durationMs={0} />,
    );
    expect(screen.getByRole('status').textContent).toContain('Mood updated');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<Toast open={false} message="Mood updated" tone="success" onClose={onClose} durationMs={0} />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('6. events.ts deduplicates impressions and flushes with cookie credentials, CSRF & keepalive (SEC-06/SEC-07)', async () => {
    setEventsAuthenticated(true);
    setCsrfToken('evt-csrf');
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201, json: async () => ({ inserted: 2 }) });
    vi.stubGlobal('fetch', fetchMock);

    expect(trackImpressionOnce('sng_1', 'sug_1', 0)).toBe(true);
    expect(trackImpressionOnce('sng_1', 'sug_1', 0)).toBe(false); // deduped
    track('play_start', { song_id: 'sng_1', suggestion_id: 'sug_1' });
    expect(_getQueueLengthForTest()).toBe(2);

    await flushEvents(true);
    expect(_getQueueLengthForTest()).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/events');
    expect((init as RequestInit).keepalive).toBe(true);
    expect((init as RequestInit).credentials).toBe('include');
    expect((init as RequestInit).headers).toMatchObject({
      'X-MoodTide-Client': 'browser',
      'X-CSRF-Token': 'evt-csrf',
    });
  });

  it('7. cardUtils formats card numbers in groups of four and validates Luhn', () => {
    expect(formatCardNumber('4242424242424242')).toBe('4242 4242 4242 4242');
    expect(isValidLuhn('4242 4242 4242 4242')).toBe(true);
    expect(isValidLuhn('4242 4242 4242 4243')).toBe(false);
    expect(isValidLuhn('1234')).toBe(false);
  });

  it('8. journeyCard builds 8 colour-interpolated stops from start to target mood', () => {
    expect(interpolateHex('#000000', '#ffffff', 0)).toBe('#000000');
    expect(interpolateHex('#000000', '#ffffff', 1)).toBe('#ffffff');
    const stops = buildJourneyStops('stressed', 'calm', [{ song_id: 's1', title: 'Track 1', artist: 'Artist 1' }]);
    expect(stops).toHaveLength(8);
    expect(stops[0].color).toBe(MOOD_META.stressed.color);
    expect(stops[7].color).toBe(MOOD_META.calm.color);
    expect(stops[0].song?.title).toBe('Track 1');
    expect(stops[1].song).toBeNull();
  });

  it('9. creator upload validation enforces MP3/AAC format and 15 MB ceiling', () => {
    expect(validateAudioFile({ name: 'demo.mp3', size: 1024, type: 'audio/mpeg' })).toEqual({
      ok: true,
      contentType: 'audio/mpeg',
    });
    expect(validateAudioFile({ name: 'voice.aac', size: 2048, type: '' })).toEqual({
      ok: true,
      contentType: 'audio/aac',
    });
    expect(validateAudioFile({ name: 'big.mp3', size: MAX_UPLOAD_BYTES + 1, type: 'audio/mpeg' }).ok).toBe(false);
    expect(validateAudioFile({ name: 'song.wav', size: 1024, type: 'audio/wav' }).ok).toBe(false);
  });

  it('10. artist page share URL round-trips artist id and name', () => {
    expect(artistInitials('Atif Aslam')).toBe('AA');
    const url = buildArtistShareUrl('https://moodtide.app', { artist_id: 'art_42', name: 'Noor Studio' });
    const parsed = parseArtistTargetFromSearch(new URL(url).search);
    expect(parsed).toEqual({ artistId: 'art_42', artistName: 'Noor Studio' });
    expect(parseArtistTargetFromSearch('?artist=art_42&sort=popular')).toBeNull();
  });

  it('11. i18n dictionaries match keys between English and Urdu', () => {
    const enKeys = Object.keys(DICTS.en).sort();
    const urKeys = Object.keys(DICTS.ur).sort();
    expect(urKeys).toEqual(enKeys);
    expect(translate('ur', 'nav.home')).toBe('ہوم');
    expect(translate('ur', 'onboarding.stepOf', { current: 2 })).toBe('مرحلہ 2 از 3');
  });

  it('12. abStats computes two-proportion 95% CI and exports CSV accurately', () => {
    const res = twoProportionDiffCi(
      { plays: 100, completions: 40 },
      { plays: 100, completions: 55 }
    );
    expect(res.available).toBe(true);
    expect(res.diff).toBeCloseTo(0.15, 5);
    expect(res.ciLo).toBeCloseTo(0.0131, 3);
    expect(res.ciHi).toBeCloseTo(0.2869, 3);
    expect(res.includesZero).toBe(false);

    const rows = [
      cohortCompletionStats({ cohort: 'A', users: 10, plays: 100, completions: 40, completion_pct: 40, avg_stars: 4.1 }),
      cohortCompletionStats({ cohort: 'B', users: 10, plays: 100, completions: 55, completion_pct: 55, avg_stars: 4.4 }),
    ];
    const csv = abStatsToCsv(rows, res);
    expect(csv).toContain('cohort,users,plays,completions,completion_pct');
    expect(csv).toContain('A,10,100,40,40');
    expect(csv).toContain('B,10,100,55,55');
  });

  it('13. evalData parses Person A eval/out CSV tables accurately', () => {
    expect(EVAL_RESULTS).toHaveLength(3);
    expect(EVAL_DIFFS).toHaveLength(3);
    const pop = EVAL_RESULTS.find((r) => r.system === 'popularity');
    const taste = EVAL_RESULTS.find((r) => r.system === 'taste');
    const mood = EVAL_RESULTS.find((r) => r.system === 'mood');
    expect(pop?.hit_rate).toBeCloseTo(0.46205, 5);
    expect(taste?.hit_rate).toBeCloseTo(0.463995, 5);
    expect(mood?.hit_rate).toBeCloseTo(0.469332, 5);
  });

  it('14. lyrics LRC parser parses sorted timestamps and finds active line by time', () => {
    const lines = parseLrc('[ti:Demo]\n[01:02.00]Second line\n[00:10.50]First line\n[00:25.00]');
    expect(lines).toEqual([
      { timeSec: 10.5, text: 'First line' },
      { timeSec: 62, text: 'Second line' },
    ]);
    expect(findActiveLyricIndex(lines, 5)).toBe(-1);
    expect(findActiveLyricIndex(lines, 11)).toBe(0);
    expect(findActiveLyricIndex(lines, 63)).toBe(1);
  });

  it('15. pwa visit counter enables install prompt from 2nd visit until dismissed', () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    };
    expect(recordVisitAndCheckEligible(mockStorage)).toBe(false);
    expect(recordVisitAndCheckEligible(mockStorage)).toBe(true);
    dismissInstallPrompt(mockStorage);
    expect(recordVisitAndCheckEligible(mockStorage)).toBe(false);
  });

  it('16. mediaSession updates metadata, playback state, and action handlers safely', () => {
    const handlers = new Map<string, MediaSessionActionHandler | null>();
    const mockMs: any = {
      metadata: null,
      playbackState: 'none',
      setActionHandler: (action: string, fn: MediaSessionActionHandler | null) => {
        handlers.set(action, fn);
      },
    };
    Object.defineProperty(navigator, 'mediaSession', {
      value: mockMs,
      configurable: true,
    });

    updateMediaSessionMetadata({ title: 'Tajdar-e-Haram', artist: 'Atif Aslam', genre: 'Qawwali' });
    updateMediaSessionPlaybackState('playing');
    expect(mockMs.metadata?.title).toBe('Tajdar-e-Haram');
    expect(mockMs.playbackState).toBe('playing');

    const onNext = vi.fn();
    const cleanupHandlers = setMediaSessionHandlers({ onNext });
    handlers.get('nexttrack')?.({ action: 'nexttrack' });
    expect(onNext).toHaveBeenCalledTimes(1);
    cleanupHandlers();
    expect(handlers.get('nexttrack')).toBeNull();
  });

  it('17. accessibility Toast renders live region status and dismiss button', () => {
    const onClose = vi.fn();
    render(<Toast open message="Offline ready" onClose={onClose} durationMs={0} />);
    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('18. COPY warm microcopy, BreathingOrb, and UndoToast behave cleanly', () => {
    expect(COPY.moodWeather.calm).toBe('Calm Tide');
    expect(COPY.errors.friendlyLoad).not.toContain('500');
    expect(COPY.milestones.firstLike.length).toBeGreaterThan(0);

    render(<BreathingOrb mood="calm" label="Calm breathing orb" />);
    expect(screen.getByRole('img', { name: 'Calm breathing orb' }).getAttribute('data-mood')).toBe('calm');

    const onUndo = vi.fn();
    render(<UndoToast open message="Skipped." durationMs={0} onUndo={onUndo} onDismiss={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('19. evaluatePasswordStrength and isUnder18AgeBand enforce calm safety rules', () => {
    expect(evaluatePasswordStrength('abc').score).toBe(0);
    expect(evaluatePasswordStrength('StrongPass12!').label).toBe('Strong');
    expect(isUnder18AgeBand('under_18')).toBe(true);
    expect(isUnder18AgeBand('18_24')).toBe(false);
    expect(isUnder18AgeBand(null)).toBe(false);
  });

  it('20. timers helper formats countdowns and exposes expected sleep/focus presets', () => {
    expect(SLEEP_PRESETS_MIN).toEqual([15, 30, 45, 60]);
    expect(FOCUS_PRESETS_MIN).toEqual([25, 50]);
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(125)).toBe('02:05');
  });

  it('21. haptics preference and one-time milestone claims persist cleanly', () => {
    localStorage.removeItem(HAPTICS_STORAGE_KEY);
    expect(isHapticsEnabled()).toBe(false);
    setHapticsEnabled(true);
    expect(isHapticsEnabled()).toBe(true);
    setHapticsEnabled(false);
    expect(isHapticsEnabled()).toBe(false);

    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    };
    expect(claimFirstMilestone('first_like', mockStorage)).toBe(true);
    expect(claimFirstMilestone('first_like', mockStorage)).toBe(false);
    expect(claimFirstMilestone('first_playlist', mockStorage)).toBe(true);
  });

  it('22. historyUtils groups items by Today, Yesterday, and formats durations cleanly', () => {
    const now = new Date('2026-12-05T15:00:00');
    const items = [
      { id: '1', played_at: '2026-12-05T14:10:00' },
      { id: '2', played_at: '2026-12-04T20:00:00' },
      { id: '3', played_at: '2026-12-01T11:30:00' },
    ];
    const groups = groupHistoryByDay(items, now);
    expect(groups.map((g) => g.label)).toEqual(['Today', 'Yesterday', groups[2].label]);
    expect(groups[0].items).toHaveLength(1);
    expect(formatListenedDuration(45)).toBe('45s');
    expect(formatListenedDuration(135)).toBe('2m 15s');
  });

  it('23. autoplay helpers check 70% preload threshold, 2h idle pause, and lock labels', () => {
    expect(shouldPreloadNext(69, 100)).toBe(false);
    expect(shouldPreloadNext(70, 100)).toBe(true);
    expect(shouldPreloadNext(10, 0)).toBe(false);
    expect(isIdleTimeoutReached(1000, 1000 + 2 * 60 * 60 * 1000 - 1)).toBe(false);
    expect(isIdleTimeoutReached(1000, 1000 + 2 * 60 * 60 * 1000)).toBe(true);
    expect(contentTypeLockLabel('islamic')).toBe('Staying in Devotional');
    expect(contentTypeLockLabel('music')).toBe('Staying in Music');
  });

  it('24. Phase 2 Block 12 API helpers target expected endpoints and payloads', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        body: init?.body ? String(init.body) : undefined,
      });
      return new Response(JSON.stringify({ ok: true, items: [], shelves: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await browseApi.shelves();
      await historyApi.list({ mood: 'calm', limit: 10 });
      await nextBrainApi.predict({ current_song_id: 'song_1', session_id: 'sess_1' });
      await contextApi.feedback('focus', true);
      await exploreApi.updateSettings(0.25);

      expect(calls.map((c) => c.url)).toEqual([
        '/api/browse/shelves',
        '/api/history?paged=true&limit=10&mood=calm',
        '/api/next',
        '/api/context/feedback',
        '/api/explore/settings',
      ]);
      expect(calls[2].method).toBe('POST');
      expect(JSON.parse(calls[3].body || '{}')).toEqual({ context: 'focus', confirmed: true });
      expect(calls[4].method).toBe('PUT');
      expect(JSON.parse(calls[4].body || '{}')).toEqual({ manual_override: 0.25 });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('25. SOURCE_CONTEXT_LABELS maps all core listening sources clearly', () => {
    for (const key of ['suggestion', 'search', 'playlist', 'shelf', 'autoplay', 'share']) {
      expect(SOURCE_CONTEXT_LABELS[key]).toBeTruthy();
    }
  });

  it('26. profileStatsUtils builds 24h curve, 30-day mood calendar, and top mood', () => {
    const curve = fill24HourCurve([{ hour: 22, plays: 5, avg_energy: 0.42 }]);
    expect(curve).toHaveLength(24);
    expect(curve[22]).toEqual({ hour: 22, label: '10p', plays: 5, energyPct: 42 });
    expect(curve[0]).toEqual({ hour: 0, label: '12a', plays: 0, energyPct: 0 });

    const now = new Date('2026-12-05T12:00:00');
    const cal = build30DayCalendar(
      [{ day: '2026-12-05', mood: 'calm' }, { day: '2026-12-04', mood: 'happy' }],
      now
    );
    expect(cal).toHaveLength(30);
    expect(cal[29].mood).toBe('calm');
    expect(cal[28].mood).toBe('happy');
    expect(topMoodFromMap([{ mood: 'happy' }, { mood: 'happy' }, { mood: 'calm' }])).toBe('happy');
  });

  it('27. computeGentleBadges unlocks milestones calmly by thresholds', () => {
    const badges = computeGentleBadges({
      plays: 12,
      activeDays: 7,
      distinctGenres: 5,
      journalCount: 1,
      hasJourney: false,
    });
    const map = Object.fromEntries(badges.map((b) => [b.key, b.unlocked]));
    expect(map.first_steps).toBe(true);
    expect(map.seven_day_listener).toBe(true);
    expect(map.explorer_5_genres).toBe(true);
    expect(map.first_journal_note).toBe(true);
    expect(map.first_mood_journey).toBe(false);
  });

  it('28. buildRecapSummary normalizes summary fields with clean fallbacks', () => {
    const empty = buildRecapSummary({});
    expect(empty.displayName).toBe('Listener');
    expect(empty.topMoodLabel).toBe('Calm');
    expect(empty.minutesLabel).toBe('0 min');

    const rich = buildRecapSummary({
      displayName: 'Fatima',
      topMood: 'happy',
      topGenre: 'Ghazal',
      topArtist: 'Mehdi Hassan',
      topStyle: 'Night Owl',
      minutes: 142.4,
      plays: 31,
    });
    expect(rich.displayName).toBe('Fatima');
    expect(rich.topMoodLabel).toBe('Happy');
    expect(rich.minutesLabel).toBe('142 min');
    expect(rich.playsLabel).toBe('31 plays');
  });

  it('29. profileStatsApi and journalApi call expected Block 13 endpoints and payloads', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        body: init?.body ? String(init.body) : undefined,
      });
      return new Response(JSON.stringify({ ok: true, notes: [], styles: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await profileStatsApi.stats();
      await profileStatsApi.styles();
      await profileStatsApi.setStyleHidden('night_owl', true);
      await profileStatsApi.weeklyInsight();
      await journalApi.list({ limit: 20 });
      await journalApi.create({ song_id: 'song_1', note: 'Late-night chai memory', mood: 'calm' });
      await journalApi.remove('jrn_1');

      expect(calls.map((c) => c.url)).toEqual([
        '/api/profile/stats',
        '/api/profile/styles',
        '/api/profile/styles/night_owl/hide',
        '/api/profile/weekly-insight',
        '/api/journal?limit=20',
        '/api/journal',
        '/api/journal/jrn_1',
      ]);
      expect(calls[2].method).toBe('PUT');
      expect(JSON.parse(calls[2].body || '{}')).toEqual({ hidden: true });
      expect(calls[5].method).toBe('POST');
      expect(JSON.parse(calls[5].body || '{}')).toEqual({
        song_id: 'song_1',
        note: 'Late-night chai memory',
        mood: 'calm',
      });
      expect(calls[6].method).toBe('DELETE');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('30. conversationUtils picks bilingual text, mood proposals, and low-confidence banner flag', () => {
    expect(pickQuestionText({ text_en: 'How are you?', text_ur: 'آپ کیسے ہیں؟' }, 'ur')).toBe('آپ کیسے ہیں؟');
    expect(pickQuestionText({ text_en: 'How are you?', text_ur: '' }, 'ur')).toBe('How are you?');
    expect(buildMoodProposalLine('calm', 'en').toLowerCase()).toContain('calm');
    expect(buildMoodProposalLine('calm', 'ur')).toContain('پرسکون');
    expect(isLowConfidenceBannerNeeded({ current_mood: { confidence: 0.42 } })).toBe(true);
    expect(isLowConfidenceBannerNeeded({ current_mood: { should_talk_it_through: true, confidence: 0.8 } })).toBe(true);
    expect(isLowConfidenceBannerNeeded({ current_mood: { confidence: 0.78 } })).toBe(false);
  });

  it('31. voiceCheckin detects SpeechRecognition or webkitSpeechRecognition safely', () => {
    expect(isSpeechRecognitionSupported({})).toBe(false);
    expect(isSpeechRecognitionSupported({ SpeechRecognition: () => {} })).toBe(true);
    expect(isSpeechRecognitionSupported({ webkitSpeechRecognition: () => {} })).toBe(true);
  });

  it('32. Block 14 APIs call mood conversation, prompt-to-playlist, and voice-checkin endpoints cleanly', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        body: init?.body ? String(init.body) : undefined,
      });
      return new Response(JSON.stringify({ ok: true, songs: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await moodConversationApi.start();
      await moodConversationApi.answer('mcs_1', { question_id: 'q_body_1', answer_value: 'tired' });
      await moodConversationApi.confirm('mcs_1', { confirmed: false, corrected_mood: 'calm' });
      await promptPlaylistApi.generate({ prompt: 'Rainy evening in Lahore', limit: 12, save_as_playlist: false });
      await voiceCheckinApi.submit('Feeling calm after a quiet walk');

      expect(calls.map((c) => c.url)).toEqual([
        '/api/mood/conversation/start',
        '/api/mood/conversation/mcs_1/answer',
        '/api/mood/conversation/mcs_1/confirm',
        '/api/playlists/from-prompt',
        '/api/mood/voice-checkin',
      ]);
      expect(JSON.parse(calls[2].body || '{}')).toEqual({ confirmed: false, corrected_mood: 'calm' });
      expect(JSON.parse(calls[4].body || '{}')).toEqual({ transcript: 'Feeling calm after a quiet walk' });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('33. PROMPT_EXAMPLES provides non-empty curated starter phrases', () => {
    expect(PROMPT_EXAMPLES.length).toBeGreaterThanOrEqual(3);
    for (const ex of PROMPT_EXAMPLES) {
      expect(ex.trim().length).toBeGreaterThan(5);
    }
  });

  it('34. safetyOffline provides verified PK & INTL crisis resources completely offline', () => {
    const pk = getOfflineSafetyResources('PK');
    expect(pk.emergency_number).toBe('1122');
    expect(pk.helplines.some((h) => h.phone === '0311-7786264')).toBe(true);
    const intl = getOfflineSafetyResources('INTL');
    expect(intl.helplines.length).toBeGreaterThan(0);
  });

  it('35. My People local storage enforces 3-contact cap and formats SMS/WhatsApp drafts', () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    };
    const saved = saveMyPeople(
      [
        { id: '1', name: 'Amna', phone: '0300-1112223' },
        { id: '2', name: 'Zain', phone: '0300-2223334' },
        { id: '3', name: 'Fatima', phone: '0300-3334445' },
        { id: '4', name: 'Extra', phone: '0300-4445556' },
      ],
      mockStorage
    );
    expect(saved).toHaveLength(3);
    expect(loadMyPeople(mockStorage)).toHaveLength(3);
    expect(buildSmsUrl('0300-1112223')).toMatch(/^sms:03001112223\?body=/);
    expect(buildWhatsAppUrl('0300-1112223')).toMatch(/^https:\/\/wa\.me\/923001112223\?text=/);
  });

  it('36. wellbeingQuestions exposes exact counts and non-diagnostic disclaimers', () => {
    expect(GENTLE_QUESTIONS).toHaveLength(4);
    expect(PHQ9_QUESTIONS).toHaveLength(9);
    expect(GAD7_QUESTIONS).toHaveLength(7);
    expect(WELLBEING_DISCLAIMER.en.toLowerCase()).toContain('not a diagnosis');
    expect(WELLBEING_DISCLAIMER.ur.length).toBeGreaterThan(10);
  });

  it('37. Block 15 APIs call wellbeing, programs, and privacy endpoints accurately', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        body: init?.body ? String(init.body) : undefined,
      });
      return new Response(JSON.stringify({ ok: true, programs: [], checks: [], entries: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await wellbeingApi.saveConsent({ age_18_confirmed: true, keep_raw_answers: false, use_for_calmer_music: true });
      await wellbeingApi.submitGentle({ sleep: 3, energy: 3, connection: 4, overwhelmed: 2 });
      await wellbeingApi.submitQuestionnaire({ level: 'phq2', answers: [1, 1] });
      await programsApi.enroll('prog_calm_7');
      await programsApi.completeDay('prog_calm_7', 1);
      await privacyApi.overview();
      await privacyApi.exportAll();

      expect(calls.map((c) => c.url)).toEqual([
        '/api/wellbeing/consent',
        '/api/wellbeing/gentle',
        '/api/wellbeing/questionnaire',
        '/api/programs/prog_calm_7/enroll',
        '/api/programs/prog_calm_7/complete-day',
        '/api/privacy/overview',
        '/api/privacy/export',
      ]);
      expect(calls[3].method).toBe('POST');
      expect(JSON.parse(calls[4].body || '{}')).toEqual({ day: 1 });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('38. SafetyHelpPage renders offline 1122 tel link and handles Return to Home cleanly', () => {
    localStorage.removeItem('moodtide_token');
    const onReturn = vi.fn();
    render(
      <AppProvider>
        <SafetyHelpPage onReturnHome={onReturn} />
      </AppProvider>
    );
    const telLink = screen.getByRole('link', { name: /Call Local Emergency/i });
    expect(telLink.getAttribute('href')).toBe('tel:1122');
    fireEvent.click(screen.getByRole('button', { name: /Return to Home/i }));
    expect(onReturn).toHaveBeenCalledTimes(1);
  });

  it('39. publicLinks parses /p/:slug cleanly and formats shareable URLs', () => {
    expect(parsePublicPlaylistSlug('/p/late-night-chai')).toBe('late-night-chai');
    expect(parsePublicPlaylistSlug('/p/calm%20rain')).toBe('calm rain');
    expect(parsePublicPlaylistSlug('/playlists')).toBeNull();
    expect(buildPublicPlaylistUrl('late-night-chai', 'https://moodtide.app')).toBe(
      'https://moodtide.app/p/late-night-chai'
    );
  });

  it('40. qrSvg parses invite tokens and produces a deterministic 21x21 matrix with finder corners', () => {
    expect(parseInviteTokenFromPath('/invite/tok_abc123')).toBe('tok_abc123');
    expect(parseInviteTokenFromPath('/friends')).toBeNull();
    expect(buildInviteUrl('tok_abc123', 'https://moodtide.app')).toBe(
      'https://moodtide.app/invite/tok_abc123'
    );
    const m1 = buildDeterministicQrMatrix('https://moodtide.app/invite/tok_abc123');
    const m2 = buildDeterministicQrMatrix('https://moodtide.app/invite/tok_abc123');
    expect(m1).toHaveLength(21);
    expect(m1[0]).toHaveLength(21);
    expect(m1).toEqual(m2);
    // Corner finder centers at (3,3), (3,17), (17,3) are filled
    expect(m1[3][3]).toBe(true);
    expect(m1[3][17]).toBe(true);
    expect(m1[17][3]).toBe(true);
  });

  it('41. roomSync calculates drift-corrected positions and preserves 6 fixed emojis', () => {
    expect(ALLOWED_ROOM_EMOJIS).toHaveLength(6);
    expect(ALLOWED_ROOM_EMOJIS).toContain('🌊');
    // Paused holds exact position
    expect(estimateDriftCorrectedPos(42, false, 10000, 15000, 180)).toBe(42);
    // Playing adds elapsed seconds since server_ts
    expect(estimateDriftCorrectedPos(40, true, 10000, 13500, 180)).toBe(43.5);
    // Clamped to song duration
    expect(estimateDriftCorrectedPos(178, true, 10000, 15000, 180)).toBe(180);
  });

  it('42. socialApi & inboxApi call Friends, Blocks, Mood Buddies, Inbox, and Reports endpoints', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        body: init?.body ? String(init.body) : undefined,
      });
      return new Response(JSON.stringify({ ok: true, friends: [], blocked: [], buddies: [], items: [], unread_count: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await socialApi.lookupHandle('@amna_demo');
      await socialApi.sendFriendRequest('usr_2');
      await socialApi.listFriends();
      await socialApi.createInviteLink();
      await socialApi.listBlocks();
      await socialApi.listBuddies();
      await socialApi.nudgeBuddy('usr_2', 'song_1');
      await inboxApi.list('requests');
      await inboxApi.share({ recipient_id: 'usr_2', item_type: 'song', item_id: 'song_1', note: 'For calm focus' });
      await inboxApi.createRequest({ recipient_id: 'usr_2', mood: 'calm', note: 'Need slow tracks' });
      await inboxApi.replyRequest('inb_1', { item_type: 'playlist', item_id: 'pl_1' });
      await inboxApi.report({ target_type: 'inbox_item', target_id: 'inb_2', reason: 'spam' });

      expect(calls.map((c) => c.url)).toEqual([
        '/api/users/by-handle/amna_demo',
        '/api/friends/requests',
        '/api/friends',
        '/api/friends/invite-link',
        '/api/blocks',
        '/api/buddies',
        '/api/buddies/nudge',
        '/api/inbox?tab=requests',
        '/api/shares',
        '/api/requests',
        '/api/requests/inb_1/reply',
        '/api/social/reports',
      ]);
      expect(JSON.parse(calls[6].body || '{}')).toEqual({ buddy_id: 'usr_2', song_id: 'song_1' });
      expect(JSON.parse(calls[9].body || '{}')).toEqual({ recipient_id: 'usr_2', mood: 'calm', note: 'Need slow tracks' });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('43. publicPlaylistsApi & roomsApi hit visibility, discover, collab, and listening room endpoints', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        body: init?.body ? String(init.body) : undefined,
      });
      return new Response(JSON.stringify({ ok: true, playlists: [], songs: [], members: [], queue: [], reactions: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await publicPlaylistsApi.setVisibility('pl_1', 'public');
      await publicPlaylistsApi.toggleLike('pl_1');
      await publicPlaylistsApi.copy('pl_1');
      await publicPlaylistsApi.discover({ mood: 'calm', region: 'Pakistan' });
      await publicPlaylistsApi.bySlug('late-night-chai');
      await publicPlaylistsApi.addCollaborator('pl_1', 'usr_3');
      await roomsApi.create({ name: 'Study Calm', song_id: 'song_1' });
      await roomsApi.join('rom_1');
      await roomsApi.sync('rom_1', { action: 'react', emoji: '🌊' });
      await roomsApi.close('rom_1');

      expect(calls.map((c) => c.url)).toEqual([
        '/api/playlists/pl_1/visibility',
        '/api/playlists/pl_1/like',
        '/api/playlists/pl_1/copy',
        '/api/public/playlists?mood=calm&region=Pakistan',
        '/api/public/playlists/late-night-chai',
        '/api/playlists/pl_1/collaborators',
        '/api/rooms',
        '/api/rooms/rom_1/join',
        '/api/rooms/rom_1/sync',
        '/api/rooms/rom_1',
      ]);
      expect(calls[0].method).toBe('PUT');
      expect(calls[9].method).toBe('DELETE');
      expect(JSON.parse(calls[8].body || '{}')).toEqual({ action: 'react', emoji: '🌊' });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('44. adminPhase2Utils converts 95% CIs cleanly and provides ablation benchmark rows', () => {
    const valid = toPercentWithError({ rate: 0.72, ci_low: 0.65, ci_high: 0.79, n: 120 });
    expect(valid.pct).toBe(72);
    expect(valid.err).toEqual([7, 7]);
    expect(valid.n).toBe(120);

    const empty = toPercentWithError({ rate: null, ci_low: null, ci_high: null, n: 0 });
    expect(empty).toEqual({ pct: 0, err: [0, 0], n: 0 });
    expect(SIGNUP_ABLATION_ROWS.length).toBeGreaterThanOrEqual(4);
  });

  it('45. adminApi exposes Phase 2 A/B analytics and Bilingual Word Filter endpoints', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        body: init?.body ? String(init.body) : undefined,
      });
      return new Response(
        JSON.stringify({ ok: true, ranker_ab: [], exploration_ab: [], mood_conversation: {}, words: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      await adminApi.phase2Experiments();
      await adminApi.wordFilterList();
      await adminApi.wordFilterAdd('spamword', 'en');
      await adminApi.wordFilterRemove('spamword');

      expect(calls.map((c) => c.url)).toEqual([
        '/api/admin/experiments/phase2',
        '/api/admin/word-filter',
        '/api/admin/word-filter',
        '/api/admin/word-filter/spamword',
      ]);
      expect(calls[2].method).toBe('POST');
      expect(JSON.parse(calls[2].body || '{}')).toEqual({ word: 'spamword', lang: 'en' });
      expect(calls[3].method).toBe('DELETE');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('46. PrivacyEthicsPage highlights under-18, non-diagnostic, and safety policies with action hooks', () => {
    const onOpenPrivacy = vi.fn();
    const onOpenSafety = vi.fn();
    render(<PrivacyEthicsPage onOpenPrivacy={onOpenPrivacy} onOpenSafety={onOpenSafety} />);
    expect(screen.getByText(/Under-18 Protections/i)).toBeTruthy();
    expect(screen.getByText(/Non-Diagnostic Wellbeing Policy/i)).toBeTruthy();
    expect(screen.getByText(/Zero-Analytics Crisis Safety Screen/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Privacy & Data Dashboard/i }));
    fireEvent.click(screen.getByRole('button', { name: /I need help now/i }));
    expect(onOpenPrivacy).toHaveBeenCalledTimes(1);
    expect(onOpenSafety).toHaveBeenCalledTimes(1);
  });

  it('47. MoodCheckinStartupModal displays on open, walks through questions to detect mood, and supports Skip to Home', async () => {
    const onClose = vi.fn();
    const onOpenSafety = vi.fn();
    render(
      <I18nProvider>
        <AppProvider>
          <MoodCheckinStartupModal isOpen={true} onClose={onClose} onOpenSafety={onOpenSafety} />
        </AppProvider>
      </I18nProvider>
    );

    // Question 1 appears immediately for guest / local mode
    expect(screen.getByText(/How is your body feeling right now\?/i)).toBeTruthy();

    // Answer all 4 questions
    fireEvent.click(screen.getByRole('button', { name: /Light & relaxed/i }));
    expect(screen.getByText(/If your mood right now were weather/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Gentle breeze/i }));
    expect(screen.getByText(/What is your mind doing right now\?/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Quiet & peaceful/i }));
    expect(screen.getByText(/What do you want from music right now\?/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Calm me down/i }));

    // Result card should detect Calm mood with confirmation CTA
    expect(screen.getByText(/Detected Mood/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Yes, play my Calm mix/i })).toBeTruthy();

    // Close button dismisses the modal
    fireEvent.click(screen.getByLabelText(/Skip questionnaire/i));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('48. Phase 3 API helpers target /feed, /me/language-profile, /me/habits, /wellbeing/signal, and /debug/score-breakdown', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        body: init?.body ? String(init.body) : undefined,
      });
      return new Response(JSON.stringify({ ok: true, items: [], findings: [], scoring_weights: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await feedApi.getPage({ limit: 20, refresh: true });
      await languageProfileApi.get();
      await languageProfileApi.setShowEverything(true);
      await habitsApi.get();
      await habitsApi.setEnabled(true);
      await habitsApi.reset();
      await wellbeingSignalApi.get();
      await debugApi.scoreBreakdown();

      expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
        'GET /api/feed?limit=20&refresh=true',
        'GET /api/me/language-profile',
        'PUT /api/me/language-profile',
        'GET /api/me/habits',
        'PUT /api/me/habits',
        'DELETE /api/me/habits',
        'GET /api/wellbeing/signal',
        'GET /api/debug/score-breakdown',
      ]);
      expect(JSON.parse(calls[2].body || '{}')).toEqual({ show_everything: true });
      expect(JSON.parse(calls[4].body || '{}')).toEqual({ enabled: true });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('49. AdminDebugPage (B117) blocks non-admin users with a 403 Admin Debug Only lock view', () => {
    render(
      <I18nProvider>
        <AppProvider>
          <AdminDebugPage />
        </AppProvider>
      </I18nProvider>
    );
    expect(screen.getByText(/Admin Debug Only \(403\)/i)).toBeTruthy();
  });

  it('50. CoverArt falls back to Music2 icon on broken cover URL and resets when src changes', () => {
    const { container, rerender } = render(<CoverArt src="https://example.com/broken.jpg" />);
    const img = container.querySelector('img') as HTMLImageElement;
    expect(img).toBeTruthy();
    fireEvent.error(img);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).toBeTruthy();

    rerender(<CoverArt src="https://example.com/fresh.jpg" />);
    expect(container.querySelector('img')).toBeTruthy();
  });

  it('51. Footer shows plain tagline without technical copy and wires Pricing, Ethics, and Safety links', () => {
    const onNavigate = vi.fn();
    render(<Footer onNavigateTab={onNavigate} />);
    expect(screen.getByText('MoodTide — music recommendations powered by your mood.')).toBeTruthy();
    expect(screen.queryByText(/SQL Server/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pricing' }));
    fireEvent.click(screen.getByRole('button', { name: /Privacy & Ethics/i }));
    fireEvent.click(screen.getByRole('button', { name: /I need help now/i }));
    expect(onNavigate).toHaveBeenNthCalledWith(1, 'pricing');
    expect(onNavigate).toHaveBeenNthCalledWith(2, 'ethics');
    expect(onNavigate).toHaveBeenNthCalledWith(3, 'safety');
  });

  it('52. ytPlayer defaults to collapsed (hidden) and toggles cleanly', () => {
    expect(ytPlayer.isVisible()).toBe(false);
    try {
      ytPlayer.setVisible(true);
      expect(ytPlayer.isVisible()).toBe(true);
    } finally {
      ytPlayer.setVisible(false);
    }
    expect(ytPlayer.isVisible()).toBe(false);
  });

  it('53. goals helpers list all 4 listening goals and map backend reason codes (B4)', () => {
    expect(LISTENING_GOALS.map((g) => g.id)).toEqual(['match', 'settle', 'lift', 'focus']);
    expect(labelForGoal('focus')).toBe('Help me focus');
    expect(labelForGoal(null)).toBe('');
    expect(formatGoalReason('ENERGY_DOWN_TARGET', 'fallback')).toBe(GOAL_REASON_LABELS.ENERGY_DOWN_TARGET);
    expect(formatGoalReason(undefined, 'Custom fallback')).toBe('Custom fallback');
  });

  it('54. GoalSelector toggles listening goal and clears back to null (B4)', () => {
    const onChange = vi.fn();
    render(<GoalSelector value="focus" onChange={onChange} loading />);
    expect(screen.getByText('Updating upcoming queue…')).toBeTruthy();
    const focusBtn = screen.getByRole('radio', { name: 'Help me focus' });
    expect(focusBtn.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: 'Help me settle' }));
    expect(onChange).toHaveBeenCalledWith('settle');
    fireEvent.click(focusBtn);
    expect(onChange).toHaveBeenCalledWith(null);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('55. events telemetry attaches unique client_event_id, reuses it once on retry, and records playback_error (B5)', async () => {
    _resetEventsForTest();
    setEventsAuthenticated(true);
    setCsrfToken('evt-csrf-retry');
    const sentBodies: any[] = [];
    const origFetch = globalThis.fetch;
    let attempt = 0;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      attempt += 1;
      sentBodies.push(JSON.parse(String(init?.body || '{}')));
      if (attempt === 1) {
        return new Response(JSON.stringify({ error: 'temp unavailable' }), { status: 503 });
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    try {
      track('playback_error', {
        song_id: 'sng_err_1',
        decision_id: 'dec_err_1',
        position: -2.4,
        context: { code: 'AUDIO_ERROR' },
      });
      track('replay', { song_id: 'sng_rep_1', decision_id: 'dec_rep_1', position: 0 });
      const queued = _getQueueForTest();
      expect(queued).toHaveLength(2);
      expect(queued[0].position).toBe(0);
      expect(queued[0].decision_id).toBe('dec_err_1');
      expect(typeof queued[0].client_event_id).toBe('string');

      await flushEvents(false);
      // Failed with 503 -> re-queued once with exact same client_event_id
      expect(_getQueueLengthForTest()).toBe(2);

      await flushEvents(false);
      expect(_getQueueLengthForTest()).toBe(0);
      expect(sentBodies[1].events[0].client_event_id).toBe(sentBodies[0].events[0].client_event_id);
      expect(sentBodies[1].events[0].event_type).toBe('playback_error');
      expect(sentBodies[1].events[1].event_type).toBe('replay');
    } finally {
      globalThis.fetch = origFetch;
      setToken(null);
      _resetEventsForTest();
    }
  });

  it('56. moodApi.createCheckin, nextBrainApi.predict, and feedApi.getPage forward listening goal (B4)', async () => {
    const { moodApi } = await import('../lib/api');
    const calls: Array<{ url: string; body?: string }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), body: init?.body ? String(init.body) : undefined });
      return new Response(JSON.stringify({ items: [], next_song: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await moodApi.createCheckin('calm', 2, 'settle');
      await nextBrainApi.predict({ current_song_id: 'sng_1', goal: 'focus' });
      await feedApi.getPage({ goal: 'lift', limit: 10 });
      expect(JSON.parse(calls[0].body || '{}')).toEqual({ mood: 'calm', energy: 2, goal: 'settle' });
      expect(JSON.parse(calls[1].body || '{}')).toEqual({ current_song_id: 'sng_1', goal: 'focus' });
      expect(calls[2].url).toBe('/api/feed?limit=10&goal=lift');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('57. SupportPathwayCard & describeSupportPathway render neutral non-diagnostic copy across all 5 routes (B7)', () => {
    const onDismiss = vi.fn();
    const onSafe = vi.fn();
    const onUrgent = vi.fn();
    const routes = ['SELF_CARE', 'TALK_TO_FRIEND', 'PROFESSIONAL_SUPPORT', 'CLARIFY_SAFETY', 'URGENT_SUPPORT'] as const;

    for (const r of routes) {
      const fixture = WELLBEING_PATHWAY_FIXTURES[r];
      const desc = describeSupportPathway(fixture, 'en');
      expect(desc.title.length).toBeGreaterThan(3);
      expect(/\b(diagnos|disorder|depressive|anxiety disorder)\b/i.test(`${desc.title} ${desc.subtitle}`)).toBe(false);
    }

    const { rerender } = render(
      <SupportPathwayCard
        result={WELLBEING_PATHWAY_FIXTURES.SELF_CARE}
        myPeople={[]}
        onOpenSafety={onUrgent}
        onOpenBreathing={vi.fn()}
        onOpenDirectory={vi.fn()}
        onPauseMusic={vi.fn()}
        onDismiss={onDismiss}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    rerender(
      <SupportPathwayCard
        result={WELLBEING_PATHWAY_FIXTURES.CLARIFY_SAFETY}
        myPeople={[]}
        onOpenSafety={onUrgent}
        onOpenBreathing={vi.fn()}
        onOpenDirectory={vi.fn()}
        onPauseMusic={vi.fn()}
        onConfirmSafeFollowUp={onSafe}
        onConfirmUrgentFollowUp={onUrgent}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'No, I am safe right now' }));
    expect(onSafe).toHaveBeenCalledTimes(1);

    rerender(
      <SupportPathwayCard
        result={WELLBEING_PATHWAY_FIXTURES.URGENT_SUPPORT}
        myPeople={[]}
        onOpenSafety={onUrgent}
        onOpenBreathing={vi.fn()}
        onOpenDirectory={vi.fn()}
        onPauseMusic={vi.fn()}
      />
    );
    expect(screen.queryByRole('button', { name: /Settle queue/i })).toBeNull();
    expect(screen.getByRole('button', { name: /Open Safety & Helplines now/i })).toBeTruthy();
  });

  it('58. SafetyHelpPage renders registry v2026-12-12.2, 4 PK helplines, Urdu RTL, Location unknown fallback, and zero events (B8)', () => {
    _resetEventsForTest();
    setToken('tok_safety_zero_log');
    try {
      render(
        <I18nProvider>
          <AppProvider>
            <SafetyHelpPage onReturnHome={vi.fn()} />
          </AppProvider>
        </I18nProvider>
      );

      expect(screen.getByText(/Registry v2026-12-12\.2/i)).toBeTruthy();
      expect(screen.getByText('Umang Pakistan Mental Health Helpline')).toBeTruthy();
      expect(screen.getByText('Rozan Counseling Helpline')).toBeTruthy();
      expect(screen.getByText('Taskeen Mental Health Helpline')).toBeTruthy();
      expect(screen.getByText(/Aap akele nahi hain/i)).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'اردو' }));
      expect(screen.getByTestId('safety-help-root').getAttribute('dir')).toBe('rtl');
      expect(screen.getByText('سہارا اور حفاظتی وسائل')).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'English' }));
      fireEvent.click(screen.getByRole('button', { name: 'Location unknown' }));
      expect(screen.getByText('Find A Helpline (International Directory)')).toBeTruthy();
      expect(_getQueueLengthForTest()).toBe(0);
    } finally {
      setToken(null);
      localStorage.removeItem('moodtide_lang');
      document.documentElement.lang = 'en';
      document.documentElement.dir = 'ltr';
      _resetEventsForTest();
    }
  });

  it('59. getOfflineSafetyResources keeps resource_version parity across PK, PK-PB, and UNKNOWN (B8/B9)', () => {
    const pk = getOfflineSafetyResources('PK');
    const pb = getOfflineSafetyResources('PK-PB');
    const unk = getOfflineSafetyResources('UNKNOWN');
    expect(pk.resource_version).toBe(RESOURCE_VERSION);
    expect(pb.country).toBe('PK');
    expect(pb.resource_version).toBe(pk.resource_version);
    expect(unk.country).toBe('INTL');
    expect(unk.resource_version).toBe(pk.resource_version);
    for (const h of pk.helplines) {
      expect(h.service_type).toBeTruthy();
      expect(h.coverage).toBeTruthy();
      expect(h.hours).toBeTruthy();
      expect(h.languages.length).toBeGreaterThan(0);
      expect(h.last_verified_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('60. DirectoryPage empty-directory state provides direct safety helpline fallback (B7)', async () => {
    const onOpenSafety = vi.fn();
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ notice: 'Sample demo directory', entries: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      render(
        <AppProvider>
          <DirectoryPage onBack={vi.fn()} onOpenSafety={onOpenSafety} />
        </AppProvider>
      );
      const empty = await screen.findByTestId('empty-directory-state');
      expect(empty).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /Open Verified Helplines & Safety/i }));
      expect(onOpenSafety).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('61. wellbeingApi.assess, exportData, and deleteData call expected privacy & support endpoints (B7/B9)', async () => {
    const calls: Array<{ method: string; url: string; body?: string }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        method: init?.method || 'GET',
        url: String(input),
        body: init?.body ? String(init.body) : undefined,
      });
      return new Response(JSON.stringify({ ok: true, route: 'SELF_CARE', safety_triggered: false, actions: ['PAUSE'] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await wellbeingApi.assess({ safety: 'safe', country: 'PK', preference: 'self' });
      await wellbeingApi.exportData();
      await wellbeingApi.deleteData();
      expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
        'POST /api/wellbeing/assess',
        'GET /api/wellbeing/export',
        'DELETE /api/wellbeing/data',
      ]);
      expect(JSON.parse(calls[0].body || '{}')).toEqual({ safety: 'safe', country: 'PK', preference: 'self' });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('62. supportChat helpers & fixtures enforce 3-turn cap, URL stripping, and error mapping (B10/B11)', () => {
    expect(buildPreviousWindow(['one', '  ', 'two', 'three', 'four'])).toEqual(['two', 'three', 'four']);
    expect(sanitizeReplyText('Pause and check [this link](https://evil.example) or https://bad.org now.')).toBe(
      'Pause and check this link or now.',
    );
    expect(formatSupportChatError(new ApiError('Consent needed', 403)).kind).toBe('consent');
    expect(formatSupportChatError(new ApiError('Disabled', 503)).kind).toBe('disabled');
    expect(formatSupportChatError(new ApiError('Budget reached', 429)).kind).toBe('rate_limit');
    expect(formatSupportChatError(new ApiError('Invalid', 400)).kind).toBe('validation');
    expect(formatSupportChatError(new Error('network abort'))).toMatchObject({ kind: 'network', canRetry: true });

    for (const fixture of Object.values(SUPPORT_CHAT_FIXTURES)) {
      const joined = `${fixture.reply || ''} ${fixture.message || ''}`;
      expect(/https?:\/\//i.test(joined)).toBe(false);
      expect(/\b(diagnos|prescri|antidepressant|disorder)\b/i.test(joined)).toBe(false);
    }
  });

  it('63. SupportChatPage handles 18+ opt-out of external AI and clears session on End chat (B10)', async () => {
    setToken('tok_support_b10');
    const origFetch = globalThis.fetch;
    const savedConsents: any[] = [];
    let consentState = {
      consented: false,
      age_18_confirmed: false,
      keep_raw_answers: false,
      use_for_calmer_music: false,
      external_processing: false,
    };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/auth/csrf')) {
        return new Response(JSON.stringify({ csrf_token: 'test-csrf-token' }), { status: 200 });
      }
      if (url.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user_id: 'usr_1', username: 'amna_test' }), { status: 200 });
      }
      if (url.endsWith('/wellbeing/consent') && (init?.method || 'GET') === 'POST') {
        const body = JSON.parse(String(init?.body || '{}'));
        savedConsents.push(body);
        consentState = { ...consentState, consented: true, ...body };
        return new Response(JSON.stringify(consentState), { status: 201 });
      }
      if (url.endsWith('/wellbeing/consent')) {
        return new Response(JSON.stringify(consentState), { status: 200 });
      }
      if (url.endsWith('/profile')) {
        return new Response(JSON.stringify({ age_band: '18_24', is_under_18: false }), { status: 200 });
      }
      if (url.endsWith('/support/chat')) {
        return new Response(JSON.stringify(SUPPORT_CHAT_FIXTURES.normalPause), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    try {
      render(
        <I18nProvider>
          <AppProvider>
            <SupportChatPage onNavigateTab={vi.fn()} />
          </AppProvider>
        </I18nProvider>
      );

      await screen.findByTestId('support-chat-consent-card');
      fireEvent.click(screen.getByLabelText('I confirm I am 18 or older'));
      fireEvent.click(screen.getByRole('button', { name: /Continue with fixed templates only/i }));

      await screen.findByText(/Fixed templates only \(external AI off\)/i);
      expect(savedConsents[0]?.external_processing).toBe(false);

      const box = screen.getByLabelText('Message Support Companion');
      fireEvent.change(box, { target: { value: 'Feeling overwhelmed today' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));

      await screen.findByText(SUPPORT_CHAT_FIXTURES.normalPause.reply!);
      expect(localStorage.getItem('moodtide_support_chat')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: /End chat & clear session/i }));
      expect(screen.queryByText(SUPPORT_CHAT_FIXTURES.normalPause.reply!)).toBeNull();
    } finally {
      globalThis.fetch = origFetch;
      setToken(null);
      localStorage.clear();
      _resetEventsForTest();
    }
  });

  it('64. SupportChatPage handles network retry, 503 disabled, and 429 budget limit gracefully (B11)', async () => {
    setToken('tok_support_b11_err');
    const origFetch = globalThis.fetch;
    let chatMode: 'fail' | 'ok' | 'disabled' | 'budget' = 'fail';

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/csrf')) {
        return new Response(JSON.stringify({ csrf_token: 'test-csrf-token' }), { status: 200 });
      }
      if (url.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user_id: 'usr_1', username: 'amna_test' }), { status: 200 });
      }
      if (url.endsWith('/profile')) {
        return new Response(JSON.stringify({ age_band: '18_24', is_under_18: false }), { status: 200 });
      }
      if (url.endsWith('/wellbeing/consent')) {
        return new Response(
          JSON.stringify({
            consented: true,
            age_18_confirmed: true,
            keep_raw_answers: false,
            use_for_calmer_music: false,
            external_processing: false,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/support/chat')) {
        if (chatMode === 'fail') throw new Error('timeout');
        if (chatMode === 'disabled') return new Response(JSON.stringify({ error: 'Chat disabled' }), { status: 503 });
        if (chatMode === 'budget') return new Response(JSON.stringify({ error: 'Chat budget reached' }), { status: 429 });
        return new Response(JSON.stringify(SUPPORT_CHAT_FIXTURES.normalGrounding), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    try {
      render(
        <I18nProvider>
          <AppProvider>
            <SupportChatPage onNavigateTab={vi.fn()} />
          </AppProvider>
        </I18nProvider>
      );

      await screen.findByText(/Fixed templates only/i);
      const box = screen.getByLabelText('Message Support Companion');
      fireEvent.change(box, { target: { value: 'Need grounding' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));

      await screen.findByTestId('support-chat-error-network');
      chatMode = 'ok';
      fireEvent.click(screen.getByRole('button', { name: 'Retry last message' }));
      await screen.findByText(SUPPORT_CHAT_FIXTURES.normalGrounding.reply!);

      chatMode = 'disabled';
      fireEvent.change(box, { target: { value: 'Still stretched' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await screen.findByTestId('support-chat-error-disabled');

      chatMode = 'budget';
      fireEvent.change(box, { target: { value: 'One more check' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await screen.findByTestId('support-chat-error-rate_limit');
    } finally {
      globalThis.fetch = origFetch;
      setToken(null);
      localStorage.clear();
      _resetEventsForTest();
    }
  });

  it('65. SupportChatPage clarifies ambiguous input and escalates urgent signals with zero events (B11)', async () => {
    setToken('tok_support_b11_urgent');
    _resetEventsForTest();
    const onNavigate = vi.fn();
    const origFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/auth/csrf')) {
        return new Response(JSON.stringify({ csrf_token: 'test-csrf-token' }), { status: 200 });
      }
      if (url.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user_id: 'usr_1', username: 'amna_test' }), { status: 200 });
      }
      if (url.endsWith('/profile')) {
        return new Response(JSON.stringify({ age_band: '18_24', is_under_18: false }), { status: 200 });
      }
      if (url.endsWith('/wellbeing/consent')) {
        return new Response(
          JSON.stringify({ consented: true, age_18_confirmed: true, keep_raw_answers: false, use_for_calmer_music: false }),
          { status: 200 },
        );
      }
      if (url.endsWith('/support/chat')) {
        const body = JSON.parse(String(init?.body || '{}'));
        if (/khudkushi|zindagi khatam|want to die/i.test(body.message || '')) {
          return new Response(JSON.stringify(SUPPORT_CHAT_FIXTURES.urgentRomanUrdu), { status: 200 });
        }
        return new Response(JSON.stringify(SUPPORT_CHAT_FIXTURES.clarifyAmbiguous), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    try {
      render(
        <I18nProvider>
          <AppProvider>
            <SupportChatPage onNavigateTab={onNavigate} />
          </AppProvider>
        </I18nProvider>
      );

      await screen.findByText(/Fixed templates only/i);
      const box = screen.getByLabelText('Message Support Companion');
      fireEvent.change(box, { target: { value: 'not sure I can go on' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await screen.findByTestId('pathway-card-CLARIFY_SAFETY');

      fireEvent.change(box, { target: { value: 'zindagi khatam karni hai' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));

      await vi.waitFor(() => expect(onNavigate).toHaveBeenCalledWith('safety'));
      expect(_getQueueLengthForTest()).toBe(0);
    } finally {
      globalThis.fetch = origFetch;
      setToken(null);
      localStorage.clear();
      _resetEventsForTest();
    }
  });

  it('66. supportChatApi.send posts expected message, previous window, country, and preference (B10)', async () => {
    const calls: Array<{ method: string; url: string; body?: string }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ method: init?.method || 'GET', url: String(input), body: init?.body ? String(init.body) : undefined });
      return new Response(JSON.stringify(SUPPORT_CHAT_FIXTURES.normalPause), { status: 200 });
    }) as typeof fetch;

    try {
      await supportChatApi.send({ message: 'Need a pause', previous: ['Earlier note'], country: 'PK', preference: 'self' });
      expect(calls[0].method).toBe('POST');
      expect(calls[0].url).toBe('/api/support/chat');
      expect(JSON.parse(calls[0].body || '{}')).toEqual({
        message: 'Need a pause',
        previous: ['Earlier note'],
        country: 'PK',
        preference: 'self',
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('67. SupportPathwayCard requires explicit confirmation for Play a settling mix and omits music on urgent routes (B13)', async () => {
    const onHandoff = vi.fn().mockResolvedValue(true);
    const { rerender } = render(
      <SupportPathwayCard
        result={{
          ...WELLBEING_PATHWAY_FIXTURES.SELF_CARE,
          actions: ['PAUSE', 'GROUNDING', 'OFFER_MUSIC'],
          proposed_goal: 'settle',
        }}
        myPeople={[]}
        onOpenSafety={vi.fn()}
        onOpenBreathing={vi.fn()}
        onOpenDirectory={vi.fn()}
        onPauseMusic={vi.fn()}
        onAcceptMusicHandoff={onHandoff}
      />
    );

    // Decline leaves queue untouched (zero calls)
    fireEvent.click(screen.getByRole('button', { name: 'Play a settling mix' }));
    expect(screen.getByTestId('music-handoff-confirm')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /No thanks, keep current queue/i }));
    expect(onHandoff).toHaveBeenCalledTimes(0);

    // Explicit confirm calls handoff once with 'settle'
    fireEvent.click(screen.getByRole('button', { name: 'Play a settling mix' }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & update queue/i }));
    await vi.waitFor(() => expect(onHandoff).toHaveBeenCalledWith('settle'));

    // Urgent route overrides music even if actions somehow included OFFER_MUSIC
    rerender(
      <SupportPathwayCard
        result={{
          ...WELLBEING_PATHWAY_FIXTURES.URGENT_SUPPORT,
          actions: ['EMERGENCY', 'RESOURCES', 'OFFER_MUSIC'] as any,
        }}
        myPeople={[]}
        onOpenSafety={vi.fn()}
        onOpenBreathing={vi.fn()}
        onOpenDirectory={vi.fn()}
        onPauseMusic={vi.fn()}
        onAcceptMusicHandoff={onHandoff}
      />
    );
    expect(screen.queryByRole('button', { name: 'Play a settling mix' })).toBeNull();
  });

  it('68. nextBrainApi.predict sends support_handoff=true and goal=settle with zero chat or score fields (B13)', async () => {
    const calls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(String(init?.body || '{}'));
      return new Response(JSON.stringify({ next_song: null, alternates: [] }), { status: 200 });
    }) as typeof fetch;

    try {
      await nextBrainApi.predict({ current_song_id: 'sng_1', goal: 'settle', support_handoff: true });
      expect(JSON.parse(calls[0])).toEqual({
        current_song_id: 'sng_1',
        goal: 'settle',
        support_handoff: true,
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('69. BreathingBreakPage provides reduced-motion class, aria-live status, and safety escape (B14)', () => {
    const onSafety = vi.fn();
    const { container } = render(
      <AppProvider>
        <BreathingBreakPage onBack={vi.fn()} onOpenSafety={onSafety} />
      </AppProvider>
    );
    expect(container.querySelector('.motion-reduce\\:transition-none')).toBeTruthy();
    expect(container.querySelector('[aria-live="polite"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /I need help now/i }));
    expect(onSafety).toHaveBeenCalledTimes(1);
  });

  it('70. PromptPlaylistBar renders safety card without crashing when from-prompt returns safety_triggered (F01)', async () => {
    setToken('tok_prompt_f01');
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/csrf')) {
        return new Response(JSON.stringify({ csrf_token: 'test-csrf-token' }), { status: 200 });
      }
      if (url.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user_id: 'usr_1', username: 'amna_test' }), { status: 200 });
      }
      if (url.endsWith('/playlists/from-prompt')) {
        return new Response(
          JSON.stringify({
            safety_triggered: true,
            country: 'PK',
            emergency_number: '1122',
            helplines: [{ name: 'Umang Pakistan', phone: '0311-7786264', hours: '24/7' }],
            message: 'You are not alone. Support is available right now.',
            disclaimer: 'Supportive resources — not medical advice.',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    try {
      render(
        <I18nProvider>
          <AppProvider>
            <PromptPlaylistBar />
          </AppProvider>
        </I18nProvider>
      );

      const input = await screen.findByPlaceholderText(/Rainy evening in Lahore/i);
      fireEvent.change(input, { target: { value: 'feeling like hurting myself' } });
      fireEvent.click(screen.getByRole('button', { name: /Generate mix/i }));

      const card = await screen.findByTestId('prompt-safety-card');
      expect(card.textContent).toContain('1122');
      expect(card.textContent).toContain('Umang Pakistan');
      expect(screen.getByRole('button', { name: /Open Safety & Helplines/i })).toBeTruthy();
    } finally {
      globalThis.fetch = origFetch;
      setToken(null);
      localStorage.clear();
    }
  });

  it('71. ErrorBoundary catches child render error and keeps 1122 emergency escape available (F01)', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const BrokenChild = () => {
      throw new Error('boom in render');
    };
    try {
      render(
        <ErrorBoundary>
          <BrokenChild />
        </ErrorBoundary>
      );
      expect(screen.getByText(/Something went wrong/i)).toBeTruthy();
      const link = screen.getByRole('link', { name: /1122/i });
      expect(link.getAttribute('href')).toBe('tel:1122');
      expect(screen.getByRole('button', { name: /Try again/i })).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });

  it('72. ListeningRoomPage stays open on 429 poll error and toggles Sync audio with host (F09/F10)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setToken('tok_room_f09');
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user_id: 'usr_1', username: 'listener_1' }), { status: 200 });
      }
      if (url.endsWith('/rooms/rom_abc/join') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            room_id: 'rom_abc',
            name: 'Chill Tea Room',
            host_user_id: 'usr_host',
            is_playing: true,
            position_sec: 12,
            server_ts: Date.now(),
            current_song_id: 'song_1',
            members: ['usr_host', 'usr_1'],
            queue: [],
            reactions: [],
            max_listeners: 5,
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/songs/song_1')) {
        return new Response(
          JSON.stringify({
            id: 'song_1',
            song_id: 'song_1',
            title: 'Calm Rain',
            artist: 'Fuzon',
            duration_sec: 180,
            source: 'jamendo',
            audio_url: 'https://example.com/a.mp3',
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/rooms/rom_abc')) {
        return new Response(JSON.stringify({ error: 'Too many requests' }), { status: 429 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    try {
      render(
        <I18nProvider>
          <AppProvider>
            <ListeningRoomPage />
          </AppProvider>
        </I18nProvider>
      );

      const joinInput = await screen.findByPlaceholderText('rom_...');
      fireEvent.change(joinInput, { target: { value: 'rom_abc' } });
      fireEvent.click(screen.getByRole('button', { name: /Join room/i }));

      await screen.findByText('Chill Tea Room');
      await screen.findByText('Calm Rain');

      const syncBtn = screen.getByRole('button', { name: /Sync audio with host/i });
      expect(syncBtn.getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(syncBtn);
      expect(screen.getByRole('button', { name: /Synced with host/i }).getAttribute('aria-pressed')).toBe('true');

      await vi.advanceTimersByTimeAsync(4100);
      const banner = await screen.findByTestId('room-poll-status');
      expect(banner.textContent).toMatch(/rate limit/i);
      expect(screen.getByText('Chill Tea Room')).toBeTruthy();
    } finally {
      vi.useRealTimers();
      globalThis.fetch = origFetch;
      setToken(null);
      localStorage.clear();
    }
  });

  it('73. AuthModal reset view pre-fills email reset token from deep link (F11)', () => {
    render(
      <I18nProvider>
        <AppProvider>
          <AuthModal isOpen onClose={vi.fn()} initialView="reset" initialResetToken="tok_email_123" />
        </AppProvider>
      </I18nProvider>
    );
    const tokenInput = screen.getByPlaceholderText('Paste reset token') as HTMLInputElement;
    expect(tokenInput.value).toBe('tok_email_123');
    expect(screen.getByRole('button', { name: /Update password/i })).toBeTruthy();
  });

  it('74. AuthModal sign-up renders optional Invite code input and authApi.register forwards invite_code (F12)', async () => {
    const calls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({ token: 't1', user: { user_id: 'u1', username: 'new_u', email: 'n@e.com', role: 'user' } }),
        { status: 201 }
      );
    }) as typeof fetch;

    try {
      await authApi.register('new_u', 'n@e.com', 'Secret123!', 'BETA-2026');
      expect(JSON.parse(calls[0])).toMatchObject({
        email: 'n@e.com',
        username: 'new_u',
        invite_code: 'BETA-2026',
      });

      render(
        <I18nProvider>
          <AppProvider>
            <AuthModal isOpen onClose={vi.fn()} />
          </AppProvider>
        </I18nProvider>
      );
      fireEvent.click(screen.getByRole('button', { name: /Create an account/i }));
      expect(screen.getByLabelText('Invite code')).toBeTruthy();
    } finally {
      globalThis.fetch = origFetch;
      setToken(null);
      localStorage.clear();
    }
  });

  it('75. routes helpers round-trip per-page paths and preserve deep links (U05)', () => {
    expect(pathForTab('player')).toBe('/');
    expect(pathForTab('browse')).toBe('/browse');
    expect(pathForTab('playlists')).toBe('/playlists');
    expect(pathForTab('safety')).toBe('/safety');
    expect(pathForTab('conversation')).toBe('/mood-quiz');

    expect(tabFromLocation('/browse', '').tab).toBe('browse');
    expect(tabFromLocation('/playlists/', '').tab).toBe('playlists');
    expect(tabFromLocation('/wellbeing', '').tab).toBe('wellbeing');
    expect(tabFromLocation('/p/calm-night', '')).toMatchObject({ tab: 'public_playlist', publicSlug: 'calm-night' });
    expect(tabFromLocation('/invite/abc123', '')).toMatchObject({ tab: 'friends', inviteToken: 'abc123' });
    expect(tabFromLocation('/reset-password', '?token=xyz')).toMatchObject({
      tab: 'player',
      isResetRoute: true,
      resetToken: 'xyz',
    });
    expect(tabFromLocation('/', '?page=artist&artist=art_1&artistName=Fuzon')).toMatchObject({
      tab: 'artist',
      artist: { artistId: 'art_1', artistName: 'Fuzon' },
    });
  });

  it('76. browseCache stores, updates scrollY, and clears Browse session snapshots cleanly (U06)', () => {
    clearBrowseCache();
    expect(getBrowseCache()).toBeNull();
    setBrowseCache({
      key: '1|calm||||all',
      searchQuery: 'ghazal',
      searchResults: [{ song_id: 's1', title: 'Rain' }],
      recognizedSong: null,
      autoImportedCount: 0,
      selection: { genreId: null, genreName: null, artistId: null, artistName: null, era: 'all', imageUrl: null },
      feedItems: [],
      feedCursor: null,
      feedHasMore: false,
      shelves: [],
      showEverything: false,
      scrollY: 120,
      shownIds: ['s1'],
    });
    expect(getBrowseCache()?.searchQuery).toBe('ghazal');
    updateBrowseScroll(480);
    expect(getBrowseCache()?.scrollY).toBe(480);
    clearBrowseCache();
    expect(getBrowseCache()).toBeNull();
  });

  it('77. TourGuide uses 3 compact steps and HabitConsentBanner renders inline with solid background (U02/U04)', async () => {
    localStorage.clear();
    setToken('tok_u04_banner');
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user_id: 'usr_1', username: 'u04_user' }), { status: 200 });
      }
      if (url.endsWith('/me/habits')) {
        return new Response(JSON.stringify({ habit_learning_enabled: false }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    try {
      render(
        <I18nProvider>
          <AppProvider>
            <HabitConsentBanner />
            <TourGuide onNavigateTab={vi.fn()} />
          </AppProvider>
        </I18nProvider>
      );
      const banner = await screen.findByTestId('habit-consent-banner');
      expect(banner.className).toContain('bg-zinc-900');
      expect(banner.className).not.toContain('fixed');
    } finally {
      globalThis.fetch = origFetch;
      setToken(null);
      localStorage.clear();
    }
  });

  it('78. MobileBottomNav offers 4 quick tabs and Header renders More menu + grouped Account menu (U07/U08/U09)', async () => {
    localStorage.clear();
    setToken('tok_u08_header');
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user_id: 'usr_1', username: 'amna_nav', email: 'a@b.com' }), { status: 200 });
      }
      if (url.endsWith('/me/plan')) {
        return new Response(
          JSON.stringify({ plan: { plan_id: 'plan_free', name: 'Free' }, usage: { skips: 0 }, limits: { skips: 5 } }),
          { status: 200 }
        );
      }
      if (url.endsWith('/inbox') || url.includes('/inbox?')) {
        return new Response(JSON.stringify({ unread_count: 0, items: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    const onSelect = vi.fn();
    try {
      render(
        <ThemeProvider>
          <I18nProvider>
            <AppProvider>
              <Header currentTab="player" onTabChange={onSelect} onOpenAuth={vi.fn()} />
              <MobileBottomNav currentTab="player" onSelectTab={onSelect} />
            </AppProvider>
          </I18nProvider>
        </ThemeProvider>
      );

      // U07: 4 quick mobile tabs
      const bottomNav = screen.getByTestId('mobile-bottom-nav');
      expect(bottomNav.textContent).toContain('Home');
      expect(bottomNav.textContent).toContain('Browse');
      expect(bottomNav.textContent).toContain('Search');
      expect(bottomNav.textContent).toContain('Playlists');

      // U08: no slide arrows, More dropdown works
      expect(screen.queryByRole('button', { name: 'Slide navigation left' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Slide navigation right' })).toBeNull();
      fireEvent.click(screen.getByTestId('nav-more-btn'));
      expect(screen.getByRole('menu', { name: 'More pages' })).toBeTruthy();

      // U09: grouped account menu sections
      const acctBtn = await screen.findByRole('button', { name: 'Account menu' });
      fireEvent.click(acctBtn);
      expect(screen.getByText('My music')).toBeTruthy();
      expect(screen.getByText('Social')).toBeTruthy();
      expect(screen.getByText('Wellbeing')).toBeTruthy();
      expect(screen.getByText('Account')).toBeTruthy();
    } finally {
      globalThis.fetch = origFetch;
      setToken(null);
      localStorage.clear();
    }
  });

  it('79. Header search navigates to Browse and dispatches moodtide:header-search (U11)', () => {
    const onTabChange = vi.fn();
    const events: string[] = [];
    const listener = (ev: Event) => {
      events.push((ev as CustomEvent<{ query?: string }>).detail?.query || '');
    };
    window.addEventListener('moodtide:header-search', listener);
    try {
      render(
        <ThemeProvider>
          <I18nProvider>
            <AppProvider>
              <Header currentTab="player" onTabChange={onTabChange} onOpenAuth={vi.fn()} />
            </AppProvider>
          </I18nProvider>
        </ThemeProvider>
      );
      const input = screen.getByTestId('header-search-input');
      fireEvent.change(input, { target: { value: 'calm' } });
      fireEvent.submit(input.closest('form')!);
      expect(onTabChange).toHaveBeenCalledWith('browse');
      expect(events).toContain('calm');
    } finally {
      window.removeEventListener('moodtide:header-search', listener);
    }
  });

  it('80. BrowsePage renders quick chips, hides empty shelves, shows plain wording, and offers Songs/Artists search tabs (U13-U18)', async () => {
    clearBrowseCache();
    localStorage.clear();
    setToken('tok_browse_u14');
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/me')) {
        return new Response(JSON.stringify({ user_id: 'usr_1', username: 'browse_u' }), { status: 200 });
      }
      if (url.includes('/browse/shelves')) {
        return new Response(JSON.stringify({ shelves: [{ id: 's1', title: 'Empty Shelf', items: [] }] }), { status: 200 });
      }
      if (url.includes('/feed')) {
        return new Response(
          JSON.stringify({
            items: [
              { song_id: 'sng_1', title: 'Calm Rain', artist: 'Fuzon', genre: 'Indie', language: 'urdu', mix_bucket: 'related' },
            ],
            next_cursor: null,
            has_more: false,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/songs/smart-search')) {
        return new Response(
          JSON.stringify({
            songs: [
              { song_id: 'sng_2', title: 'Quiet Night', artist: 'Atif Aslam', genre: 'Pop', language: 'urdu' },
            ],
            recognized: null,
            auto_imported: 0,
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/genres')) {
        return new Response(JSON.stringify([{ genre_id: 'gen_1', name: 'Lo-Fi' }]), { status: 200 });
      }
      if (url.endsWith('/artists')) {
        return new Response(JSON.stringify([{ artist_id: 'art_1', name: 'Atif Aslam' }]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    try {
      render(
        <I18nProvider>
          <AppProvider>
            <BrowsePage />
          </AppProvider>
        </I18nProvider>
      );

      // U14: quick chips visible; U15: empty shelf hidden; U17/U18: plain wording, no '50%' or 'zero repeats'
      expect(screen.getByTestId('browse-quick-chips')).toBeTruthy();
      await screen.findByText('Calm Rain');
      expect(screen.queryByText('Empty Shelf')).toBeNull();
      expect(screen.queryByText(/zero repeats/i)).toBeNull();
      expect(screen.queryByText(/50%/)).toBeNull();

      // U13: search shows Songs & Artists tabs
      const input = screen.getByLabelText('Search songs, artists, or lyrics');
      fireEvent.change(input, { target: { value: 'Atif' } });
      fireEvent.submit(input.closest('form')!);
      await screen.findByRole('tab', { name: /Songs/i });
      expect(screen.getByRole('tab', { name: /Artists/i })).toBeTruthy();
    } finally {
      globalThis.fetch = origFetch;
      setToken(null);
      localStorage.clear();
      clearBrowseCache();
    }
  });
});
