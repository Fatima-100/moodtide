import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { MoodType } from '../lib/mood';
import {
  activityApi, catalogApi, chartsApi, contextApi, homeApi, profileApi, profileStatsApi, wellbeingSignalApi,
  type ChartTrack, type ContextCurrentResponse, type HomeResponse, type PrayerCardResponse, type WeeklyInsightResponse, type WellbeingSignalResponse,
} from '../lib/api';
import { AddToPlaylistButton } from '../components/AddToPlaylistButton';
import { SimilarTracks } from '../components/SimilarTracks';
import { PromptPlaylistBar } from '../components/PromptPlaylistBar';
import { CoverArt } from '../components/CoverArt';
import { GoalSelector } from '../components/GoalSelector';
import { CentralAiCard } from '../components/CentralAiCard';
import { FaceMoodPanel } from '../components/FaceMoodPanel';
import { useFeatureFlags } from '../hooks/useFeatureFlags';
import { FACE_MOOD_SOURCE_BADGE } from '../lib/faceMood';
import { trackImpressionOnce } from '../lib/events';
import { openArtistPage } from '../lib/creator';
import { useI18n } from '../i18n';
import { COPY } from '../copy';
import { isLowConfidenceBannerNeeded } from '../lib/conversationUtils';
import { BreathingOrb, EmptyState, SkeletonCard } from '../components/ui';
import {
  Play, Pause, Star, Sparkles, Activity, Compass, Smile, CloudRain, Flame,
  AlertCircle, HelpCircle, Music2, RefreshCw, Loader2, History, TrendingUp, ExternalLink,
  MessageCircleHeart, Wind, Moon, Check, X, HeartHandshake, Camera,
} from 'lucide-react';

const MOODS: Array<{
  id: MoodType; label: string; hint: string;
  icon: React.ComponentType<{ className?: string }>; ring: string; text: string;
}> = [
  { id: 'happy', label: 'Happy', hint: 'Upbeat and bright', icon: Smile, ring: 'border-amber-300/70 bg-amber-400/15', text: 'text-amber-300' },
  { id: 'calm', label: 'Calm', hint: 'Slow and soft', icon: Compass, ring: 'border-sky-300/70 bg-sky-400/15', text: 'text-sky-300' },
  { id: 'sad', label: 'Sad', hint: 'Mellow and reflective', icon: CloudRain, ring: 'border-indigo-300/70 bg-indigo-400/15', text: 'text-indigo-300' },
  { id: 'energetic', label: 'Energetic', hint: 'Fast and strong', icon: Flame, ring: 'border-rose-300/70 bg-rose-400/15', text: 'text-rose-300' },
  { id: 'stressed', label: 'Stressed', hint: 'Tense, need to unwind', icon: AlertCircle, ring: 'border-violet-300/70 bg-violet-400/15', text: 'text-violet-300' },
];

const REGIONS = [
  { id: 'all', label: 'Everything', hint: 'A mix of all music' },
  { id: 'pakistani', label: 'Pakistani', hint: 'Songs from Pakistan' },
  { id: 'punjabi', label: 'Punjabi', hint: 'Punjabi songs' },
  { id: 'asian', label: 'Asian', hint: 'Bollywood, K-pop, J-pop and more' },
  { id: 'international', label: 'Universal', hint: 'International and English music' },
];

const tempoWord = (bpm?: number) => (!bpm ? '' : bpm < 80 ? 'Slow' : bpm < 110 ? 'Medium' : 'Fast');

export const PlayerHome: React.FC<{ onNavigateTab?: (tab: string) => void }> = ({ onNavigateTab }) => {
  const {
    currentUser, isAuthenticated, currentMood, latestMoodScore, suggestions,
    checkinMood, correctMood, runMoodDetection, refreshSuggestions, regionPref, setRegionPref, playSong, currentSong, isPlaying,
    pauseSong, resumeSong, rateSong, addToast,
    listeningGoal, goalRefreshing, setListeningGoal,
  } = useApp();
  const { t, language } = useI18n();

  const [homeData, setHomeData] = useState<HomeResponse | null>(null);
  const [homeLoading, setHomeLoading] = useState(false);
  const [contextInfo, setContextInfo] = useState<ContextCurrentResponse | null>(null);
  const [contextDismissed, setContextDismissed] = useState(false);
  const [prayerInfo, setPrayerInfo] = useState<PrayerCardResponse | null>(null);
  const [weeklyInsight, setWeeklyInsight] = useState<WeeklyInsightResponse | null>(null);
  const [wellbeingSignal, setWellbeingSignal] = useState<WellbeingSignalResponse | null>(null);
  const [playEndTick, setPlayEndTick] = useState(0);

  const [energy, setEnergy] = useState(3);
  const [busyMood, setBusyMood] = useState<string | null>(null);
  const [correctOpen, setCorrectOpen] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [genre, setGenre] = useState<string | null>(null);
  const [reasonOpen, setReasonOpen] = useState<string | null>(null);
  const [rated, setRated] = useState<Record<string, number>>({});
  const [hoverStar, setHoverStar] = useState<{ id: string; n: number } | null>(null);
  const [shown, setShown] = useState(8);
  const [historyItems, setHistoryItems] = useState<any[]>([]);
  const [chartTracks, setChartTracks] = useState<ChartTrack[]>([]);
  const [chartFetchedAt, setChartFetchedAt] = useState<string | null>(null);
  const [chartLoading, setChartLoading] = useState(true);
  const [shelfTab, setShelfTab] = useState<'history' | 'charts'>('history');
  const { flags: featureFlags } = useFeatureFlags();
  const [faceMoodOpen, setFaceMoodOpen] = useState(false);
  const [faceEligibility, setFaceEligibility] = useState<{ under18: boolean; noticeAccepted: boolean }>({
    under18: false,
    noticeAccepted: false,
  });
  const [lastCheckinSource, setLastCheckinSource] = useState<'manual' | 'camera' | null>(null);

  const greetingText = () => {
    const h = new Date().getHours();
    return h < 12 ? t('greeting.morning') : h < 17 ? t('greeting.afternoon') : h < 22 ? t('greeting.evening') : t('greeting.night');
  };

  useEffect(() => {
    const onEnded = () => setPlayEndTick((n) => n + 1);
    window.addEventListener('moodtide:play-ended', onEnded);
    return () => window.removeEventListener('moodtide:play-ended', onEnded);
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !featureFlags.face_mood_dj) return;
    let alive = true;
    profileApi
      .get()
      .then((p: any) => {
        if (!alive || !p) return;
        setFaceEligibility({
          under18: Boolean(p.is_under_18 || p.age_band === 'under_18'),
          noticeAccepted: Boolean(p.camera_mood_notice_accepted),
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [isAuthenticated, featureFlags.face_mood_dj]);

  useEffect(() => {
    if (!isAuthenticated) {
      setHomeData(null);
      setContextInfo(null);
      setPrayerInfo(null);
      setWellbeingSignal(null);
      return;
    }
    let cancelled = false;
    setHomeLoading(true);
    setContextDismissed(false);
    Promise.all([
      homeApi.get().catch(() => null),
      contextApi.current().catch(() => null),
      contextApi.prayerCard().catch(() => null),
      profileStatsApi.weeklyInsight().catch(() => null),
      wellbeingSignalApi.get().catch(() => null),
    ])
      .then(([homeRes, ctxRes, prayerRes, wkRes, sigRes]) => {
        if (cancelled) return;
        setHomeData(homeRes);
        setContextInfo(ctxRes);
        setPrayerInfo(prayerRes);
        setWeeklyInsight(wkRes);
        setWellbeingSignal(sigRes);
      })
      .finally(() => {
        if (!cancelled) setHomeLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, currentMood, suggestions.length, playEndTick]);

  useEffect(() => {
    if (!isAuthenticated || !suggestions.length) return;
    suggestions.slice(0, shown).forEach((s: any, idx: number) => {
      if (s?.song_id) trackImpressionOnce(s.song_id, s.suggestion_id, idx);
    });
  }, [isAuthenticated, suggestions, shown]);

  useEffect(() => {
    let cancelled = false;
    setChartLoading(true);
    chartsApi
      .pakistan(12)
      .then((res) => {
        if (cancelled) return;
        setChartTracks(Array.isArray(res?.tracks) ? res.tracks : []);
        setChartFetchedAt(res?.fetched_at ?? null);
      })
      .catch(() => {
        if (!cancelled) setChartTracks([]);
      })
      .finally(() => {
        if (!cancelled) setChartLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isAuthenticated) {
      setHistoryItems([]);
      return;
    }
    let cancelled = false;
    activityApi
      .history()
      .then((rows) => {
        if (cancelled) return;
        const seen = new Set<string>();
        const deduped: any[] = [];
        for (const row of Array.isArray(rows) ? rows : []) {
          if (row?.song_id && !seen.has(row.song_id)) {
            seen.add(row.song_id);
            deduped.push(row);
          }
          if (deduped.length >= 6) break;
        }
        setHistoryItems(deduped);
      })
      .catch(() => {
        if (!cancelled) setHistoryItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, currentSong?.song_id, playEndTick]);

  const playByIdOrFallback = async (songId: string, fallback: any, source: string) => {
    try {
      const full = await catalogApi.song(songId);
      playSong(full, source, null);
    } catch {
      playSong(fallback, source, null);
    }
  };

  const handleCorrectMood = async (m: MoodType) => {
    setCorrecting(true);
    try {
      await correctMood(m);
      setCorrectOpen(false);
      setGenre(null);
      setShown(8);
    } finally {
      setCorrecting(false);
    }
  };

  if (!isAuthenticated || !currentUser) {
    return (
      <div className="min-h-[72vh] flex items-center justify-center px-6 py-16">
        <div className="lg-shell rounded-[28px] p-8 sm:p-10 max-w-lg w-full text-center space-y-5">
          <div className="w-20 h-20 mx-auto rounded-full mv-vinyl-disc flex items-center justify-center mv-spin-slow">
            <div className="w-9 h-9 rounded-full bg-slate-900 border border-white/25 flex items-center justify-center">
              <Music2 className="w-4 h-4 text-sky-300" />
            </div>
          </div>
          <div>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">{t('home.signInTitle')}</h2>
            <p className="text-sm text-slate-300 mt-2">{t('home.signInSub')}</p>
          </div>
        </div>
      </div>
    );
  }

  const activeMood = (latestMoodScore?.detected_mood || currentMood) as MoodType;
  const moodInfo = MOODS.find((m) => m.id === activeMood);
  const genres = Array.from(new Set(suggestions.map((s: any) => s.genre).filter(Boolean))) as string[];
  const filtered = genre ? suggestions.filter((s: any) => s.genre === genre) : suggestions;
  const visible = filtered.slice(0, shown);

  const pickMood = async (m: MoodType) => {
    if (busyMood) return;
    setBusyMood(m);
    setGenre(null);
    setShown(8);
    try {
      const next = await checkinMood(m, energy, listeningGoal);
      if (next.length > 0) {
        playSong(next[0], 'suggestion', next[0].suggestion_id);
      }
    } finally {
      setBusyMood(null);
    }
  };

  const refresh = async (fn: () => Promise<void>) => {
    setRefreshing(true);
    try { await fn(); } finally { setRefreshing(false); }
  };

  const playMix = () => {
    if (suggestions.length) playSong(suggestions[0], 'suggestion', suggestions[0].suggestion_id);
  };

  const chip = (active: boolean) =>
    `px-3.5 py-1.5 rounded-full text-xs font-semibold border whitespace-nowrap transition ${
      active
        ? 'lg-pill-white border-white'
        : 'lg-icon-btn text-slate-200'
    }`;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6 pb-28">
      {/* 1. HERO MOOD CHECK-IN (Clean single-column Liquid Glass) */}
      <section className="lg-shell rounded-[28px] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <BreathingOrb mood={activeMood} size="sm" label={`Current mood ${activeMood}`} />
            <div>
              <p className="text-xs sm:text-sm text-slate-300">
                {language === 'en' && homeData?.greeting?.title ? (
                  <span className="font-semibold text-white">{homeData.greeting.title}</span>
                ) : (
                  <>
                    {greetingText()}, <strong className="text-white">{currentUser.username}</strong>
                  </>
                )}
              </p>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight mt-0.5">
                {t('home.pickMood')}
              </h1>
              <p className="text-xs sm:text-sm text-slate-300 mt-0.5">
                {(language === 'en' && homeData?.greeting?.subtitle) || t('home.pickMoodSub')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-full lg-icon-btn px-3.5 py-1.5 text-xs">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span className="text-slate-300">Mood Weather:</span>
              <strong className="text-white">
                {homeData?.mood_weather?.label || COPY.moodWeather[activeMood] || 'Calm Tide'}
              </strong>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab?.('conversation')}
              className="lg-pill-white inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold transition"
            >
              <MessageCircleHeart className="w-3.5 h-3.5" />
              Talk it through
            </button>
            {isAuthenticated && featureFlags.face_mood_dj && !faceEligibility.under18 && (
              <button
                type="button"
                onClick={() => setFaceMoodOpen(true)}
                data-testid="home-read-my-mood-btn"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold bg-teal-500/20 border border-teal-400/50 text-teal-100 hover:bg-teal-500/30 transition"
              >
                <Camera className="w-3.5 h-3.5 text-teal-300" />
                Read my mood
              </button>
            )}
          </div>
        </div>

        {lastCheckinSource === 'camera' && (
          <div
            data-testid="camera-checkin-badge"
            className="inline-flex items-center gap-1.5 rounded-full bg-teal-500/15 border border-teal-400/35 px-3 py-1 text-xs font-medium text-teal-200"
          >
            <Camera className="w-3.5 h-3.5" />
            {FACE_MOOD_SOURCE_BADGE}
          </div>
        )}

        {isLowConfidenceBannerNeeded(homeData) && onNavigateTab && (
          <div className="lg-card rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-200">Unsure which vibe fits right now? Take a 30-second check-in together.</span>
            <button
              type="button"
              onClick={() => onNavigateTab('conversation')}
              className="font-bold text-teal-300 hover:underline"
            >
              Talk it through →
            </button>
          </div>
        )}

        {/* 5 Mood Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {MOODS.map((m) => {
            const selected = activeMood === m.id;
            const Icon = m.icon;
            const loading = busyMood === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => pickMood(m.id)}
                disabled={!!busyMood}
                aria-pressed={selected}
                className={`text-start rounded-2xl border p-4 transition active:scale-[0.98] disabled:opacity-70 ${
                  selected ? `${m.ring} shadow-md` : 'lg-card'
                }`}
              >
                {loading ? (
                  <Loader2 className={`w-5 h-5 animate-spin ${m.text}`} />
                ) : (
                  <Icon className={`w-5 h-5 ${selected ? m.text : 'text-slate-300'}`} />
                )}
                <p className="mt-2.5 text-sm font-bold text-white">{t(`mood.${m.id}`)}</p>
                <p className="text-[11px] text-slate-300 mt-0.5">{t(`mood.${m.id}Hint`)}</p>
              </button>
            );
          })}
        </div>

        {/* Energy + Region row */}
        <div className="pt-2 border-t border-white/10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 text-xs text-slate-300 w-full md:w-auto min-w-0">
            <label htmlFor="energy" className="shrink-0">
              {t('home.energyPrompt')}{' '}
              <strong className="text-white">{t(`energy.${energy}`)}</strong>
            </label>
            <input
              id="energy"
              type="range"
              min={1}
              max={5}
              value={energy}
              onChange={(e) => setEnergy(Number(e.target.value))}
              className="w-full sm:w-48 max-w-full accent-emerald-400 cursor-pointer"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {REGIONS.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setRegionPref(r.id)}
                aria-pressed={regionPref === r.id}
                title={t(`region.${r.id}Hint`)}
                className={chip(regionPref === r.id)}
              >
                {t(`region.${r.id}`)}
              </button>
            ))}
          </div>
        </div>

        {/* Listening goal selector (B4) */}
        <div className="pt-2 border-t border-white/10">
          <GoalSelector
            value={listeningGoal}
            onChange={setListeningGoal}
            loading={goalRefreshing}
            compact
          />
        </div>

        {regionPref !== 'all' &&
          suggestions.length > 0 &&
          !suggestions.some((s: any) =>
            regionPref === 'asian' ? ['indian', 'korean', 'japanese'].includes(s.region) : s.region === regionPref
          ) && (
            <p className="text-xs text-amber-300">
              {t('home.regionEmpty', { region: t(`region.${regionPref}`) })}
            </p>
          )}
      </section>

      {/* 2. CONTEXTUAL CARDS (Only shown when triggered — zero clutter otherwise) */}
      {wellbeingSignal?.triggered && wellbeingSignal.card && (
        <section
          role="region"
          aria-label="Gentle wellbeing check-in"
          className="lg-shell rounded-[24px] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 border-emerald-400/35"
        >
          <div className="flex items-start gap-3 min-w-0">
            <HeartHandshake className="w-5 h-5 text-emerald-300 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white">{wellbeingSignal.card.title}</h2>
              <p className="text-xs text-slate-300 mt-0.5">{wellbeingSignal.card.message}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab?.('safety')}
            className="lg-pill-green px-4 py-2 rounded-full text-xs font-bold shrink-0 transition"
          >
            {wellbeingSignal.card.cta_label}
          </button>
        </section>
      )}

      {contextInfo?.should_ask_confirm && contextInfo.context && !contextDismissed && (
        <section className="lg-shell rounded-[24px] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white">
              {contextInfo.prompt || `Sounds like ${contextInfo.context.replace('_', ' ')} time. Right?`}
            </p>
            {contextInfo.reason && <p className="text-xs text-slate-300 mt-0.5">{contextInfo.reason}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const ctx = contextInfo.context!;
                setContextDismissed(true);
                void contextApi.feedback(ctx, true).catch(() => {});
                addToast({ type: 'success', title: 'Got it', message: 'We will remember that for future sessions.' });
              }}
              className="lg-pill-green inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full text-xs font-bold"
            >
              <Check className="w-3.5 h-3.5" /> Yes
            </button>
            <button
              type="button"
              onClick={() => {
                const ctx = contextInfo.context!;
                setContextDismissed(true);
                void contextApi.feedback(ctx, false).catch(() => {});
              }}
              className="lg-pill-white inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full text-xs font-bold"
            >
              <X className="w-3.5 h-3.5" /> No
            </button>
          </div>
        </section>
      )}

      {prayerInfo?.enabled && prayerInfo.card && (
        <section className="lg-shell rounded-[24px] p-4 flex flex-wrap items-center justify-between gap-4 border-emerald-400/30">
          <div className="flex items-center gap-3 min-w-0">
            <Moon className="w-5 h-5 text-emerald-300 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white">{prayerInfo.card.title}</h2>
              <p className="text-xs text-slate-300">{prayerInfo.card.subtitle}</p>
            </div>
          </div>
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('islamic')}
              className="lg-pill-white px-4 py-1.5 rounded-full text-xs font-bold shrink-0"
            >
              Open Islamic Listening
            </button>
          )}
        </section>
      )}

      {/* 3. TODAY FOR YOU — RANKED SUGGESTIONS FIRST (U19) */}
      <section className="lg-shell rounded-[26px] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-sky-300" />
              <h2 className="text-lg sm:text-xl font-bold text-white">{t('home.todayForYou')}</h2>
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              {t('home.moodLooksPrefix')}{' '}
              <strong className={moodInfo?.text || 'text-sky-300'}>{t(`mood.${activeMood}`)}</strong>
              {suggestions.length > 0 ? t('home.moodReady') : t('home.moodPickAbove')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={playMix}
              disabled={!suggestions.length}
              className="lg-pill-green inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-full text-xs font-bold transition disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 fill-current" /> {t('home.playMoodMix')}
            </button>
            <button
              type="button"
              onClick={() => setCorrectOpen((o) => !o)}
              aria-expanded={correctOpen}
              className="lg-pill-white px-3.5 py-2 min-h-[40px] rounded-full text-xs font-bold transition"
            >
              {t('home.notMyMood')}
            </button>
            <button
              type="button"
              onClick={() => refresh(refreshSuggestions)}
              disabled={refreshing}
              className="lg-icon-btn inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-full text-xs font-semibold text-white transition disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {t('home.refreshSimple')}
            </button>
          </div>
        </div>

        {correctOpen && (
          <div
            aria-label={t('home.notMyMood')}
            className="rounded-2xl bg-black/25 border border-white/10 p-3 flex flex-wrap items-center gap-2"
          >
            <span className="text-xs font-semibold text-slate-300 me-1">{t('home.pickActualMood')}</span>
            {MOODS.map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={correcting}
                onClick={() => handleCorrectMood(m.id)}
                className="lg-pill-white px-3.5 py-1.5 rounded-full text-xs font-bold transition disabled:opacity-50"
              >
                {t(`mood.${m.id}`)}
              </button>
            ))}
          </div>
        )}

        {genres.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
            <button type="button" onClick={() => setGenre(null)} className={chip(genre === null)}>
              {t('home.allGenres')}
            </button>
            {genres.map((g) => (
              <button key={g} type="button" onClick={() => setGenre(genre === g ? null : g)} className={chip(genre === g)}>
                {g}
              </button>
            ))}
          </div>
        )}

        {homeLoading && suggestions.length === 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <SkeletonCard lines={3} />
            <SkeletonCard lines={3} />
          </div>
        ) : suggestions.length === 0 ? (
          <EmptyState
            title={COPY.emptyStates.noSuggestionsTitle}
            body={COPY.emptyStates.noSuggestionsBody}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visible.map((sug: any) => {
              const isCurrent = currentSong?.song_id === sug.song_id;
              const playingNow = isCurrent && isPlaying;
              const match = sug.mood_match_score != null ? Math.round(sug.mood_match_score * 100) : null;
              const myRating = rated[sug.suggestion_id] || 0;
              const shownStars = hoverStar && hoverStar.id === sug.suggestion_id ? hoverStar.n : myRating;
              return (
                <div
                  key={sug.suggestion_id}
                  className={`lg-card rounded-2xl p-4 space-y-3 ${isCurrent ? 'ring-1 ring-emerald-400/70' : ''}`}
                >
                  <div className="flex items-start gap-3.5">
                    <button
                      type="button"
                      onClick={() => (playingNow ? pauseSong() : isCurrent ? resumeSong() : playSong(sug, 'suggestion', sug.suggestion_id))}
                      aria-label={playingNow ? `Pause ${sug.title}` : `Play ${sug.title}`}
                      className="relative w-14 h-14 rounded-2xl overflow-hidden bg-slate-900 border border-white/15 shrink-0 group flex items-center justify-center"
                    >
                      <CoverArt src={sug.cover_url} className="w-full h-full object-cover" iconClassName="w-5 h-5 text-slate-400" />
                      <span
                        className={`absolute inset-0 flex items-center justify-center bg-black/55 transition-opacity ${
                          playingNow ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        {playingNow ? <Pause className="w-5 h-5 text-white fill-current" /> : <Play className="w-5 h-5 text-white fill-current" />}
                      </span>
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-bold text-white truncate" dir="auto" title={sug.title}>
                          {sug.title}
                        </h3>
                        <AddToPlaylistButton song={sug} />
                      </div>
                      <p className="text-xs text-slate-300 truncate mt-0.5">
                        <button
                          type="button"
                          onClick={() => openArtistPage({ artistId: sug.artist_id, artistName: sug.artist })}
                          className="hover:underline text-start"
                          dir="auto"
                        >
                          {sug.artist}
                        </button>
                        {sug.genre ? ` · ${sug.genre}` : ''}
                        {tempoWord(sug.tempo) ? ` · ${tempoWord(sug.tempo)}` : ''}
                      </p>

                      {Array.isArray(sug.reasons) && sug.reasons.length > 0 && (
                        <p className="text-[11px] text-slate-300 mt-1.5 truncate" title={sug.reasons[0].reason_text}>
                          {sug.reasons[0].reason_text}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2.5 border-t border-white/10">
                    <div className="flex items-center gap-0.5" onMouseLeave={() => setHoverStar(null)}>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          aria-label={`Rate ${n} stars`}
                          onMouseEnter={() => setHoverStar({ id: sug.suggestion_id, n })}
                          onClick={() => {
                            setRated((r) => ({ ...r, [sug.suggestion_id]: n }));
                            rateSong(sug.song_id, n, sug.suggestion_id);
                          }}
                          className="p-0.5"
                        >
                          <Star className={`w-4 h-4 ${n <= shownStars ? 'text-amber-400 fill-amber-400' : 'text-slate-500'}`} />
                        </button>
                      ))}
                      {match != null && (
                        <span className="ms-2 text-[11px] font-mono text-slate-300">{t('home.matchPct', { pct: match })}</span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setReasonOpen(reasonOpen === sug.suggestion_id ? null : sug.suggestion_id)}
                      className="text-xs font-semibold text-teal-300 hover:underline inline-flex items-center gap-1"
                    >
                      <HelpCircle className="w-3.5 h-3.5" /> {t('home.whyThisSong')}
                    </button>
                  </div>

                  {reasonOpen === sug.suggestion_id && (
                    <div className="p-3 rounded-xl bg-black/35 border border-white/10 text-xs space-y-1">
                      <span className="font-semibold text-white">{t('home.whyPicked')}</span>
                      {(sug.reasons || []).length > 0 ? (
                        sug.reasons.map((r: any, i: number) => (
                          <div key={i} className="text-slate-200">· {r.reason_text}</div>
                        ))
                      ) : (
                        <p className="text-slate-300">{t('home.whyFallback')}</p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {filtered.length > shown && (
          <div className="text-center pt-1">
            <button
              type="button"
              onClick={() => setShown((n) => n + 8)}
              className="lg-pill-white px-5 py-2 rounded-full text-xs font-bold transition"
            >
              {t('home.showMore', { count: filtered.length - shown })}
            </button>
          </div>
        )}
      </section>

      {/* Similar tracks (only visible while a song is playing) */}
      <SimilarTracks />

      {/* 4. PROMPT-TO-PLAYLIST BAR (below ranked songs so songs stay at the top, U19) */}
      <PromptPlaylistBar />

      {/* 5. EXTRAS FOLDED AWAY BY DEFAULT (Continue listening, Trending in Pakistan, Breaks & AI Brief — U19) */}
      <details data-testid="home-more-extras" className="lg-shell rounded-[24px] p-4 sm:p-5 space-y-4">
        <summary className="cursor-pointer text-sm font-bold text-white select-none flex items-center justify-between">
          <span>More on Home — Continue listening, Trending in Pakistan &amp; Calm breaks</span>
        </summary>
        <div className="pt-4 space-y-5">
      {/* 6. CONTINUE LISTENING & TRENDING IN PAKISTAN (Clean 2-tab glass shelf) */}
      <section className="rounded-[24px] bg-black/20 border border-white/10 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setShelfTab('history')} className={chip(shelfTab === 'history')}>
              <span className="inline-flex items-center gap-1.5">
                <History className="w-3.5 h-3.5" /> {t('home.continueListening')}
              </span>
            </button>
            <button type="button" onClick={() => setShelfTab('charts')} className={chip(shelfTab === 'charts')}>
              <span className="inline-flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5" /> {t('home.trendingPakistan')}
              </span>
            </button>
          </div>
          {shelfTab === 'charts' && (
            <a
              href="https://www.last.fm/charts"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-slate-300 hover:underline"
            >
              {t('home.chartCredit')} {chartFetchedAt ? `· ${new Date(chartFetchedAt).toLocaleDateString()}` : ''}
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>

        {shelfTab === 'history' ? (
          historyItems.length === 0 ? (
            <EmptyState
              icon={History}
              title={COPY.emptyStates.noHistoryTitle}
              body={COPY.emptyStates.noHistoryBody}
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {historyItems.map((h) => {
                const active = currentSong?.song_id === h.song_id && isPlaying;
                return (
                  <div key={h.history_id || h.song_id} className="lg-card rounded-2xl p-3 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => (active ? pauseSong() : playByIdOrFallback(h.song_id, h, 'history'))}
                      aria-label={active ? `Pause ${h.title}` : `Play ${h.title}`}
                      className="w-9 h-9 rounded-full lg-pill-green flex items-center justify-center shrink-0"
                    >
                      {active ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ms-0.5" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => (active ? pauseSong() : playByIdOrFallback(h.song_id, h, 'history'))}
                        className="text-sm font-bold text-white hover:underline truncate block max-w-full text-start"
                        dir="auto"
                      >
                        {h.title}
                      </button>
                      <button
                        type="button"
                        onClick={() => openArtistPage({ artistId: h.artist_id, artistName: h.artist || t('player.unknownArtist') })}
                        className="text-xs text-slate-300 hover:underline truncate block max-w-full text-start"
                        dir="auto"
                      >
                        {h.artist || t('player.unknownArtist')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : chartLoading ? (
          <p className="text-xs text-slate-300">{t('home.loadingCharts')}</p>
        ) : chartTracks.length === 0 ? (
          <p className="text-xs text-slate-300">{t('home.noCharts')}</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {chartTracks.slice(0, 9).map((track) =>
              track.song_id ? (
                <div key={`${track.position}-${track.title}`} className="lg-card rounded-2xl p-3 flex items-center gap-3">
                  <span className="w-6 text-xs font-mono font-bold text-amber-300 shrink-0">#{track.position}</span>
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => playByIdOrFallback(track.song_id!, track, 'chart')}
                      className="text-xs font-bold text-white hover:underline truncate block max-w-full text-start"
                      dir="auto"
                    >
                      {track.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => openArtistPage({ artistName: track.artist })}
                      className="text-[11px] text-slate-300 hover:underline truncate block max-w-full text-start"
                      dir="auto"
                    >
                      {track.artist}
                    </button>
                  </div>
                  <button
                    type="button"
                    aria-label={`Play ${track.title}`}
                    onClick={() => playByIdOrFallback(track.song_id!, track, 'chart')}
                    className="w-8 h-8 rounded-full lg-pill-green flex items-center justify-center shrink-0"
                  >
                    <Play className="w-3 h-3 fill-current ms-0.5" />
                  </button>
                </div>
              ) : (
                <a
                  key={`${track.position}-${track.title}`}
                  href={track.lastfm_url}
                  target="_blank"
                  rel="noreferrer"
                  className="lg-card rounded-2xl p-3 flex items-center gap-3"
                >
                  <span className="w-6 text-xs font-mono font-bold text-slate-300 shrink-0">#{track.position}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-white truncate" dir="auto">{track.title}</p>
                    <p className="text-[11px] text-slate-300 truncate" dir="auto">{track.artist}</p>
                  </div>
                  <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </a>
              )
            )}
          </div>
        )}
      </section>

      {/* 7. CALM QUICK BREAKS (Simple 2-card footer row, matching previous dashboard) */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4" aria-label="Calm Tide quick breaks">
        <div className="lg-shell rounded-[24px] p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl lg-icon-btn flex items-center justify-center text-teal-300 shrink-0">
              <Wind className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">2-Minute Breathing Break</h3>
              <p className="text-xs text-slate-300 truncate">4-4-4-4 guided inhale &amp; exhale paired with calm sound.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab?.('breathing')}
            className="lg-pill-green px-4 py-2 rounded-full text-xs font-bold shrink-0"
          >
            Start
          </button>
        </div>

        <div className="lg-shell rounded-[24px] p-5 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-mono uppercase text-amber-300">
              {homeData?.active_program ? 'Active Program' : weeklyInsight?.headline ? 'Weekly Insight' : 'Guided Rhythm'}
            </p>
            <h3 className="text-sm font-bold text-white truncate mt-0.5">
              {homeData?.active_program
                ? homeData.active_program.title
                : weeklyInsight?.headline || '7-Day Goal Programs'}
            </h3>
            <p className="text-xs text-slate-300 truncate">
              {homeData?.active_program
                ? `Day ${homeData.active_program.current_day} of ${homeData.active_program.days_count}`
                : 'Try Day 1 of 7-Day Calm free anytime.'}
            </p>
          </div>
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab(homeData?.active_program || !weeklyInsight?.headline ? 'programs' : 'profile')}
              className="lg-pill-white px-4 py-2 rounded-full text-xs font-bold shrink-0"
            >
              {homeData?.active_program ? 'Continue' : weeklyInsight?.headline ? 'View Profile' : 'Explore'}
            </button>
          )}
        </div>
      </section>

      <CentralAiCard onNavigateTab={onNavigateTab} />
        </div>
      </details>

      <FaceMoodPanel
        open={faceMoodOpen}
        onClose={() => setFaceMoodOpen(false)}
        under18={faceEligibility.under18}
        noticeAccepted={faceEligibility.noticeAccepted}
        onNoticeAccepted={() => setFaceEligibility((prev) => ({ ...prev, noticeAccepted: true }))}
        onConfirm={async (mood, energy100) => {
          const list = await checkinMood(mood, energy100, listeningGoal, 'camera');
          setLastCheckinSource('camera');
          if (list.length > 0) {
            playSong(list[0], 'suggestion', list[0].suggestion_id);
          }
        }}
        onFallbackQuiz={() => onNavigateTab?.('conversation')}
        onFallbackVoice={() => onNavigateTab?.('conversation')}
        onOpenSupport={() => onNavigateTab?.('support-chat')}
      />
    </div>
  );
};
