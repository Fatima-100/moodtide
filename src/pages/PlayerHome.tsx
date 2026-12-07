import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { MoodType } from '../lib/mood';
import { useViewMode } from '../lib/viewMode';
import {
  activityApi, catalogApi, chartsApi, contextApi, homeApi, profileStatsApi, wellbeingSignalApi,
  type ChartTrack, type ContextCurrentResponse, type HomeResponse, type PrayerCardResponse, type WeeklyInsightResponse, type WellbeingSignalResponse,
} from '../lib/api';
import { AddToPlaylistButton } from '../components/AddToPlaylistButton';
import { SimilarTracks } from '../components/SimilarTracks';
import { PromptPlaylistBar } from '../components/PromptPlaylistBar';
import { trackImpressionOnce } from '../lib/events';
import { openArtistPage } from '../lib/creator';
import { useI18n } from '../i18n';
import { COPY } from '../copy';
import { isLowConfidenceBannerNeeded } from '../lib/conversationUtils';
import { EmptyState, SkeletonCard } from '../components/ui';
import {
  Play, Pause, Star, Sparkles, Compass, Smile, CloudRain, Flame,
  AlertCircle, HelpCircle, Music2, RefreshCw, Loader2, History, TrendingUp, ExternalLink,
  MessageCircleHeart, Wind, Moon, Check, X, HeartHandshake, ListMusic,
} from 'lucide-react';

const MOODS: Array<{
  id: MoodType; label: string; hint: string;
  icon: React.ComponentType<{ className?: string }>; ring: string; text: string; dot: string;
}> = [
  { id: 'happy', label: 'Happy', hint: 'Upbeat', icon: Smile, ring: 'border-amber-300/70 bg-amber-400/15', text: 'text-amber-300', dot: 'bg-amber-400' },
  { id: 'calm', label: 'Calm', hint: 'Soft', icon: Compass, ring: 'border-sky-300/70 bg-sky-400/15', text: 'text-sky-300', dot: 'bg-sky-400' },
  { id: 'sad', label: 'Sad', hint: 'Mellow', icon: CloudRain, ring: 'border-indigo-300/70 bg-indigo-400/15', text: 'text-indigo-300', dot: 'bg-indigo-400' },
  { id: 'energetic', label: 'Energetic', hint: 'Fast', icon: Flame, ring: 'border-rose-300/70 bg-rose-400/15', text: 'text-rose-300', dot: 'bg-rose-400' },
  { id: 'stressed', label: 'Stressed', hint: 'Unwind', icon: AlertCircle, ring: 'border-violet-300/70 bg-violet-400/15', text: 'text-violet-300', dot: 'bg-violet-400' },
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
    currentUser, isAuthenticated, currentMood, latestMoodScore, suggestions, batch,
    checkinMood, correctMood, runMoodDetection, refreshSuggestions, regionPref, setRegionPref, playSong, currentSong, isPlaying,
    pauseSong, resumeSong, rateSong, addToast,
  } = useApp();
  const { simple } = useViewMode();
  const { t, language } = useI18n();
  const [homeData, setHomeData] = useState<HomeResponse | null>(null);
  const [homeLoading, setHomeLoading] = useState(false);
  const [contextInfo, setContextInfo] = useState<ContextCurrentResponse | null>(null);
  const [contextDismissed, setContextDismissed] = useState(false);
  const [prayerInfo, setPrayerInfo] = useState<PrayerCardResponse | null>(null);
  const [weeklyInsight, setWeeklyInsight] = useState<WeeklyInsightResponse | null>(null);
  const [wellbeingSignal, setWellbeingSignal] = useState<WellbeingSignalResponse | null>(null);
  const [playEndTick, setPlayEndTick] = useState(0);

  // B110: Refresh Home shelves & history immediately after each play ends
  useEffect(() => {
    const onEnded = () => setPlayEndTick((n) => n + 1);
    window.addEventListener('moodtide:play-ended', onEnded);
    return () => window.removeEventListener('moodtide:play-ended', onEnded);
  }, []);

  const greetingText = () => {
    const h = new Date().getHours();
    return h < 12 ? t('greeting.morning') : h < 17 ? t('greeting.afternoon') : h < 22 ? t('greeting.evening') : t('greeting.night');
  };

  const [energy, setEnergy] = useState(3);
  const [busyMood, setBusyMood] = useState<string | null>(null);
  const [correctOpen, setCorrectOpen] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [genre, setGenre] = useState<string | null>(null);
  const [reasonOpen, setReasonOpen] = useState<string | null>(null);
  const [rated, setRated] = useState<Record<string, number>>({});
  const [hoverStar, setHoverStar] = useState<{ id: string; n: number } | null>(null);
  const [shown, setShown] = useState(9);
  const [historyItems, setHistoryItems] = useState<any[]>([]);
  const [chartTracks, setChartTracks] = useState<ChartTrack[]>([]);
  const [chartFetchedAt, setChartFetchedAt] = useState<string | null>(null);
  const [chartLoading, setChartLoading] = useState(true);
  const [bottomTab, setBottomTab] = useState<'history' | 'charts'>('history');

  useEffect(() => {
    if (!isAuthenticated) {
      setHomeData(null);
      setContextInfo(null);
      setPrayerInfo(null);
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
      .pakistan(20)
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
  }, [isAuthenticated, currentSong?.song_id]);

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
      setShown(9);
    } finally {
      setCorrecting(false);
    }
  };

  if (!isAuthenticated || !currentUser) {
    return (
      <div className="lg-cosmic-bg min-h-[78vh] flex items-center justify-center px-6 py-16">
        <div className="lg-shell rounded-[28px] p-8 sm:p-10 max-w-lg w-full text-center space-y-5">
          <div className="w-24 h-24 mx-auto rounded-full mv-vinyl-disc flex items-center justify-center mv-spin-slow">
            <div className="w-10 h-10 rounded-full bg-slate-900 border border-white/25 flex items-center justify-center">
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
  const MoodWeatherIcon = moodInfo?.icon || Compass;
  const genres = Array.from(new Set(suggestions.map((s: any) => s.genre).filter(Boolean))) as string[];
  const filtered = genre ? suggestions.filter((s: any) => s.genre === genre) : suggestions;
  const visible = filtered.slice(0, shown);
  const featuredTrack = currentSong || suggestions[0] || null;
  const isFeaturedPlaying = Boolean(featuredTrack && currentSong?.song_id === featuredTrack.song_id && isPlaying);
  const moodConfidencePct = Math.round(
    (homeData?.current_mood?.confidence ?? (latestMoodScore?.avg_energy != null ? 0.82 : 0.76)) * 100
  );

  const pickMood = async (m: MoodType) => {
    if (busyMood) return;
    setBusyMood(m);
    setGenre(null);
    setShown(9);
    try {
      const next = await checkinMood(m, energy);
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

  const toggleFeaturedTrack = () => {
    if (!featuredTrack) return;
    if (isFeaturedPlaying) {
      pauseSong();
    } else if (currentSong?.song_id === featuredTrack.song_id) {
      resumeSong();
    } else {
      playSong(featuredTrack, 'suggestion', featuredTrack.suggestion_id ?? null);
    }
  };

  const tabPill = (active: boolean) =>
    `px-3 py-1 rounded-full text-xs font-medium transition whitespace-nowrap ${
      active
        ? 'bg-white/20 text-white border border-white/35 shadow-sm'
        : 'text-slate-300/85 hover:text-white hover:bg-white/10 border border-transparent'
    }`;

  return (
    <div className="lg-cosmic-bg min-h-screen pb-28">
      <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-5">
        {/* 2-COLUMN LIQUID GLASS ARCHITECTURE: Left Main Shell (8 cols) + Right Mood Whisper Rail (4 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT MAIN LIQUID GLASS SHELL */}
          <div className="lg:col-span-8 lg-shell rounded-[28px] p-4 sm:p-5 space-y-5">
            {/* TOP TWIN LIQUID WIDGETS: Greeting & Mood Wave + Live Turntable */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              {/* Widget 1: Greeting + Mood Weather Wave + 5-Mood Selector */}
              <section className="md:col-span-7 lg-card rounded-[22px] p-4 sm:p-5 flex flex-col justify-between gap-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight truncate">
                      {language === 'en' && homeData?.greeting?.title
                        ? homeData.greeting.title
                        : `${greetingText()}, ${currentUser.username}`}
                    </h1>
                    <p className="text-xs text-slate-300/80 mt-0.5 truncate">
                      {(language === 'en' && homeData?.greeting?.subtitle) || t('home.pickMoodSub')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <MoodWeatherIcon className={`w-6 h-6 ${moodInfo?.text || 'text-sky-300'}`} />
                    <div className="text-end">
                      <p className="text-lg font-extrabold text-white leading-none">{moodConfidencePct}%</p>
                      <p className="text-[10px] text-slate-300/80 mt-0.5">
                        {homeData?.mood_weather?.label || COPY.moodWeather[activeMood] || t(`mood.${activeMood}`)}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Flowing Liquid Mood Wave */}
                <div className="relative h-9 w-full overflow-hidden">
                  <svg viewBox="0 0 400 44" className="w-full h-full" preserveAspectRatio="none" aria-hidden="true">
                    <defs>
                      <linearGradient id="lgWaveFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="rgba(255,255,255,0.22)" />
                        <stop offset="100%" stopColor="rgba(255,255,255,0)" />
                      </linearGradient>
                    </defs>
                    <path
                      d="M0,26 C60,10 110,34 175,20 C240,6 300,32 400,14 L400,44 L0,44 Z"
                      fill="url(#lgWaveFill)"
                    />
                    <path
                      d="M0,26 C60,10 110,34 175,20 C240,6 300,32 400,14"
                      fill="none"
                      stroke="rgba(255,255,255,0.6)"
                      strokeWidth="1.75"
                    />
                  </svg>
                </div>

                {/* 5-Mood Quick Picker Row (like the hourly forecast row) */}
                <div className="grid grid-cols-5 gap-1.5">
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
                        className={`rounded-2xl border px-2 py-2 text-center transition active:scale-[0.97] disabled:opacity-60 ${
                          selected
                            ? m.ring
                            : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.09] hover:border-white/25'
                        }`}
                      >
                        <div className="flex justify-center">
                          {loading ? (
                            <Loader2 className={`w-4 h-4 animate-spin ${m.text}`} />
                          ) : (
                            <Icon className={`w-4 h-4 ${selected ? m.text : 'text-slate-300'}`} />
                          )}
                        </div>
                        <p className={`mt-1 text-[11px] font-semibold truncate ${selected ? 'text-white' : 'text-slate-200'}`}>
                          {t(`mood.${m.id}`)}
                        </p>
                        <p className="text-[9px] text-slate-400 truncate">{t(`mood.${m.id}Hint`)}</p>
                      </button>
                    );
                  })}
                </div>

                {/* Compact Energy Slider */}
                <div className="flex items-center justify-between gap-3 pt-1 text-[11px] text-slate-300">
                  <label htmlFor="energy" className="shrink-0">
                    {t('home.energyPrompt')}{' '}
                    <span className="text-white font-semibold">{t(`energy.${energy}`)}</span>
                  </label>
                  <input
                    id="energy"
                    type="range"
                    min={1}
                    max={5}
                    value={energy}
                    onChange={(e) => setEnergy(Number(e.target.value))}
                    className="w-36 sm:w-44 accent-emerald-400 cursor-pointer"
                  />
                </div>
              </section>

              {/* Widget 2: Now Spinning Turntable Card (like Match Score widget) */}
              <section className="md:col-span-5 lg-card rounded-[22px] p-4 sm:p-5 flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-white">Now Spinning</h2>
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-emerald-300">
                    <span className={`w-1.5 h-1.5 rounded-full ${isFeaturedPlaying ? 'bg-emerald-400 animate-pulse' : 'bg-slate-400'}`} />
                    {isFeaturedPlaying ? 'LIVE' : 'READY'}
                  </span>
                </div>

                <div className="flex items-center gap-3.5 my-1">
                  <button
                    type="button"
                    onClick={toggleFeaturedTrack}
                    aria-label={
                      featuredTrack
                        ? isFeaturedPlaying
                          ? `Pause ${featuredTrack.title}`
                          : `Play ${featuredTrack.title}`
                        : t('home.playMoodMix')
                    }
                    className={`relative w-20 h-20 rounded-full mv-vinyl-disc flex items-center justify-center shrink-0 mv-spin-slow ${
                      isFeaturedPlaying ? '' : 'mv-spin-paused'
                    }`}
                  >
                    <div className="w-9 h-9 rounded-full overflow-hidden border border-white/25 bg-slate-900 flex items-center justify-center relative">
                      {featuredTrack?.cover_url ? (
                        <img src={featuredTrack.cover_url} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <Music2 className="w-4 h-4 text-slate-300" />
                      )}
                      <span className="w-2 h-2 rounded-full bg-slate-950 border border-white/30 absolute" />
                    </div>
                  </button>

                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-white truncate" dir="auto">
                      {featuredTrack?.title || t('home.pickMood')}
                    </p>
                    <p className="text-xs text-slate-300/80 truncate mt-0.5" dir="auto">
                      {featuredTrack?.artist || t('home.moodPickAbove')}
                    </p>
                    <p className="text-[10px] text-slate-400 mt-1 truncate">
                      {featuredTrack
                        ? [featuredTrack.genre, tempoWord(featuredTrack.tempo) && `${tempoWord(featuredTrack.tempo)} tempo`]
                            .filter(Boolean)
                            .join(' · ')
                        : t(`mood.${activeMood}`)}
                    </p>
                  </div>
                </div>

                {/* Region Pills + Play CTA */}
                <div className="space-y-2.5 pt-2 border-t border-white/10">
                  <div className="flex flex-wrap gap-1">
                    {REGIONS.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setRegionPref(r.id)}
                        aria-pressed={regionPref === r.id}
                        title={t(`region.${r.id}Hint`)}
                        className={tabPill(regionPref === r.id)}
                      >
                        {t(`region.${r.id}`)}
                      </button>
                    ))}
                  </div>
                  {regionPref !== 'all' &&
                    suggestions.length > 0 &&
                    !suggestions.some((s: any) =>
                      regionPref === 'asian'
                        ? ['indian', 'korean', 'japanese'].includes(s.region)
                        : s.region === regionPref
                    ) && (
                      <p className="text-[11px] text-amber-300">
                        {t('home.regionEmpty', { region: t(`region.${regionPref}`) })}
                      </p>
                    )}
                </div>
              </section>
            </div>

            {/* MIDDLE LIQUID SECTION: Mood Song Queue (unified with Browse card style) */}
            <section className="lg-card rounded-[24px] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <ListMusic className="w-4 h-4 text-sky-300" />
                  <h2 className="text-base sm:text-lg font-bold text-white">
                    {t('home.todayForYou')}
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onNavigateTab && (
                    <button
                      type="button"
                      onClick={() => onNavigateTab('browse')}
                      className="lg-pill-white px-3.5 py-1.5 rounded-full text-xs font-bold transition"
                    >
                      Open For You Feed →
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={playMix}
                    disabled={!suggestions.length}
                    className="lg-pill-green inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-bold transition disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    {t('home.playMoodMix')}
                  </button>
                  <button
                    type="button"
                    onClick={() => refresh(refreshSuggestions)}
                    disabled={refreshing}
                    aria-label={t('home.refreshSimple')}
                    className="p-2 rounded-full border border-white/15 bg-white/5 hover:bg-white/15 text-slate-200 transition disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {/* Genre filter tabs */}
              {genres.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  <button type="button" onClick={() => setGenre(null)} className={tabPill(genre === null)}>
                    {t('home.allGenres')}
                  </button>
                  {genres.map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGenre(genre === g ? null : g)}
                      className={tabPill(genre === g)}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              )}

              {homeLoading && suggestions.length === 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
                  <SkeletonCard lines={3} />
                  <SkeletonCard lines={3} />
                  <SkeletonCard lines={3} />
                </div>
              ) : suggestions.length === 0 ? (
                <EmptyState
                  title={COPY.emptyStates.noSuggestionsTitle}
                  body={COPY.emptyStates.noSuggestionsBody}
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {visible.map((sug: any) => {
                    const isCurrent = currentSong?.song_id === sug.song_id;
                    const playingNow = isCurrent && isPlaying;
                    const match = sug.mood_match_score != null ? Math.round(sug.mood_match_score * 100) : null;
                    const myRating = rated[sug.suggestion_id] || 0;
                    const shownStars = hoverStar && hoverStar.id === sug.suggestion_id ? hoverStar.n : myRating;
                    const dotColor = sug.is_exploration
                      ? 'bg-amber-400'
                      : match != null && match >= 75
                        ? 'bg-emerald-400'
                        : 'bg-sky-400';

                    return (
                      <div
                        key={sug.suggestion_id}
                        className={`lg-card rounded-[20px] p-3.5 flex flex-col justify-between gap-3 ${
                          isCurrent ? 'ring-1 ring-emerald-400/70' : ''
                        }`}
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-10 h-10 rounded-xl overflow-hidden bg-slate-900/80 border border-white/15 shrink-0 flex items-center justify-center">
                                {sug.cover_url ? (
                                  <img src={sug.cover_url} alt="" className="w-full h-full object-cover" />
                                ) : (
                                  <Music2 className="w-4 h-4 text-slate-400" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <h4 className="text-xs font-bold text-white truncate" dir="auto" title={sug.title}>
                                  {sug.title}
                                </h4>
                                <button
                                  type="button"
                                  onClick={() => openArtistPage({ artistId: sug.artist_id, artistName: sug.artist })}
                                  className="text-[11px] text-slate-300/80 hover:text-white hover:underline truncate block max-w-full text-start"
                                  dir="auto"
                                >
                                  {sug.artist}
                                </button>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className={`w-2.5 h-2.5 rounded-full ${dotColor}`} title={match != null ? `${match}% match` : 'Discovery'} />
                              <AddToPlaylistButton song={sug} />
                            </div>
                          </div>

                          {/* Reason summary */}
                          <p className="text-[11px] text-slate-300/85 leading-relaxed line-clamp-2 min-h-[2rem]">
                            {Array.isArray(sug.reasons) && sug.reasons.length > 0
                              ? sug.reasons[0].reason_text
                              : sug.genre
                                ? `${sug.genre}${tempoWord(sug.tempo) ? ` · ${tempoWord(sug.tempo)} tempo` : ''}`
                                : t('home.whyFallback')}
                          </p>

                          {/* Star rating row */}
                          <div className="flex items-center justify-between pt-1 border-t border-white/10">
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
                                  <Star className={`w-3.5 h-3.5 ${n <= shownStars ? 'text-amber-400 fill-amber-400' : 'text-slate-500'}`} />
                                </button>
                              ))}
                            </div>
                            {match != null && (
                              <span className="text-[10px] font-mono text-slate-300">{t('home.matchPct', { pct: match })}</span>
                            )}
                          </div>
                        </div>

                        {/* Twin Liquid Action Pills (White + Emerald, matching reference) */}
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setReasonOpen(reasonOpen === sug.suggestion_id ? null : sug.suggestion_id)}
                            className="lg-pill-white inline-flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-full text-[11px] font-bold transition"
                          >
                            <HelpCircle className="w-3 h-3" /> Why?
                          </button>
                          <button
                            type="button"
                            onClick={() => (playingNow ? pauseSong() : isCurrent ? resumeSong() : playSong(sug, 'suggestion', sug.suggestion_id))}
                            aria-label={playingNow ? `Pause ${sug.title}` : `Play ${sug.title}`}
                            className="lg-pill-green inline-flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-full text-[11px] font-bold transition"
                          >
                            {playingNow ? <Pause className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
                            {playingNow ? 'Pause' : 'Play'}
                          </button>
                        </div>

                        {reasonOpen === sug.suggestion_id && (
                          <div className="p-2.5 rounded-2xl bg-black/45 border border-white/15 text-[11px] space-y-1">
                            <span className="font-semibold text-white">{t('home.whyPicked')}</span>
                            {(sug.reasons || []).length > 0 ? (
                              sug.reasons.map((r: any, i: number) => (
                                <div key={i} className="text-slate-200">· {r.reason_text}</div>
                              ))
                            ) : (
                              <p className="text-slate-400">{t('home.whyFallback')}</p>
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
                    onClick={() => setShown((n) => n + 9)}
                    className="lg-pill-white px-5 py-1.5 rounded-full text-xs font-bold transition"
                  >
                    {t('home.showMore', { count: filtered.length - shown })}
                  </button>
                </div>
              )}
            </section>

            {/* B18: Similar tracks ("More like this") */}
            <SimilarTracks />

            {/* BOTTOM LIQUID SECTION: Continue Listening & Trending in Pakistan */}
            <section className="lg-card rounded-[24px] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setBottomTab('history')}
                    className={tabPill(bottomTab === 'history')}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5" /> {t('home.continueListening')}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBottomTab('charts')}
                    className={tabPill(bottomTab === 'charts')}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <TrendingUp className="w-3.5 h-3.5 text-amber-300" /> {t('home.trendingPakistan')}
                    </span>
                  </button>
                </div>

                {bottomTab === 'charts' && (
                  <a
                    href="https://www.last.fm/charts"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:text-white"
                  >
                    {t('home.chartCredit')} {chartFetchedAt ? `· ${new Date(chartFetchedAt).toLocaleDateString()}` : ''}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              {bottomTab === 'history' ? (
                historyItems.length === 0 ? (
                  <EmptyState
                    icon={History}
                    title={COPY.emptyStates.noHistoryTitle}
                    body={COPY.emptyStates.noHistoryBody}
                  />
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                    {historyItems.map((h) => {
                      const active = currentSong?.song_id === h.song_id && isPlaying;
                      return (
                        <div
                          key={h.history_id || h.song_id}
                          className="lg-card rounded-2xl p-3 flex items-center gap-3"
                        >
                          <button
                            type="button"
                            onClick={() => (active ? pauseSong() : playByIdOrFallback(h.song_id, h, 'history'))}
                            aria-label={active ? `Pause ${h.title}` : `Play ${h.title}`}
                            className="w-9 h-9 rounded-full lg-pill-green flex items-center justify-center shrink-0"
                          >
                            {active ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current ms-0.5" />}
                          </button>
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => (active ? pauseSong() : playByIdOrFallback(h.song_id, h, 'history'))}
                              className="text-xs font-bold text-white hover:text-sky-200 truncate block max-w-full text-start"
                              dir="auto"
                            >
                              {h.title}
                            </button>
                            <button
                              type="button"
                              onClick={() => openArtistPage({ artistId: h.artist_id, artistName: h.artist || t('player.unknownArtist') })}
                              className="text-[11px] text-slate-300/80 hover:underline truncate block max-w-full text-start"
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
                <p className="text-xs text-slate-400">{t('home.noCharts')}</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                  {chartTracks.slice(0, 9).map((track) =>
                    track.song_id ? (
                      <div key={`${track.position}-${track.title}`} className="lg-card rounded-2xl p-3 flex items-center gap-3">
                        <span className="w-6 text-xs font-mono font-bold text-amber-300 shrink-0">#{track.position}</span>
                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => playByIdOrFallback(track.song_id!, track, 'chart')}
                            className="text-xs font-bold text-white hover:text-sky-200 truncate block max-w-full text-start"
                            dir="auto"
                          >
                            {track.title}
                          </button>
                          <button
                            type="button"
                            onClick={() => openArtistPage({ artistName: track.artist })}
                            className="text-[11px] text-slate-300/80 hover:underline truncate block max-w-full text-start"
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
                        <span className="w-6 text-xs font-mono font-bold text-slate-400 shrink-0">#{track.position}</span>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-white truncate" dir="auto">{track.title}</p>
                          <p className="text-[11px] text-slate-300/80 truncate" dir="auto">{track.artist}</p>
                        </div>
                        <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      </a>
                    )
                  )}
                </div>
              )}
            </section>
          </div>

          {/* RIGHT FLOATING LIQUID GLASS RAIL: "Mood Whisper" (inspired by Whisper sidebar) */}
          <aside className="lg:col-span-4 lg-shell rounded-[28px] p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageCircleHeart className="w-4 h-4 text-sky-300" />
                <h2 className="text-base font-bold text-white">Mood Whisper</h2>
              </div>
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-300/80">
                {t(`mood.${activeMood}`)}
              </span>
            </div>

            {/* Whisper Card 1: Talk It Through / Mood Check-In */}
            <div className="lg-card rounded-[20px] p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <Sparkles className="w-4 h-4 text-sky-200 shrink-0 mt-0.5" />
                <p className="text-xs text-slate-100/95 leading-relaxed">
                  {isLowConfidenceBannerNeeded(homeData)
                    ? 'Unsure which vibe fits right now? Take a quick 30-second Mood Check-In and I will tune your music.'
                    : 'Want to check in on how you feel? Answer 4 gentle questions in English or Urdu to refresh your mood mix.'}
                </p>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => onNavigateTab?.('conversation')}
                  className="lg-pill-white px-4 py-1.5 rounded-full text-xs font-bold transition"
                >
                  Talk it through
                </button>
              </div>
            </div>

            {/* Whisper Card 2: Detected Mood Signal + Quick Correction */}
            <div className="lg-card rounded-[20px] p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <Sparkles className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-xs text-slate-100/95 leading-relaxed">
                    {t('home.moodLooksPrefix')}{' '}
                    <strong className={moodInfo?.text || 'text-sky-300'}>{t(`mood.${activeMood}`)}</strong>
                    {suggestions.length > 0 ? t('home.moodReady') : t('home.moodPickAbove')}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => refresh(runMoodDetection)}
                  disabled={refreshing}
                  className="px-3.5 py-1.5 rounded-full border border-white/20 bg-white/10 hover:bg-white/20 text-xs font-semibold text-white transition disabled:opacity-50"
                >
                  {simple ? t('home.recheckMood') : t('home.reevaluate')}
                </button>
                <button
                  type="button"
                  onClick={() => setCorrectOpen((o) => !o)}
                  aria-expanded={correctOpen}
                  className="lg-pill-white px-4 py-1.5 rounded-full text-xs font-bold transition"
                >
                  {t('home.notMyMood')}
                </button>
              </div>

              {correctOpen && (
                <div aria-label={t('home.notMyMood')} className="pt-2.5 border-t border-white/10 flex flex-wrap gap-1.5">
                  {MOODS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      disabled={correcting}
                      onClick={() => handleCorrectMood(m.id)}
                      className="px-3 py-1 rounded-full text-[11px] font-semibold border border-white/20 bg-black/30 text-white hover:bg-white hover:text-slate-950 transition disabled:opacity-50"
                    >
                      {t(`mood.${m.id}`)}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Whisper Card 3: Soft Activity Confirm (when active) */}
            {contextInfo?.should_ask_confirm && contextInfo.context && !contextDismissed && (
              <div className="lg-card rounded-[20px] p-4 space-y-3 border-sky-300/35">
                <div className="flex items-start gap-2.5">
                  <Sparkles className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-medium text-white leading-relaxed">
                      {contextInfo.prompt || `Sounds like ${contextInfo.context.replace('_', ' ')} time. Right?`}
                    </p>
                    {contextInfo.reason && <p className="text-[11px] text-slate-300/80 mt-0.5">{contextInfo.reason}</p>}
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const ctx = contextInfo.context!;
                      setContextDismissed(true);
                      void contextApi.feedback(ctx, false).catch(() => {});
                    }}
                    className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full border border-white/20 bg-white/10 text-xs font-semibold text-white"
                  >
                    <X className="w-3 h-3" /> No
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const ctx = contextInfo.context!;
                      setContextDismissed(true);
                      void contextApi.feedback(ctx, true).catch(() => {});
                      addToast({ type: 'success', title: 'Got it', message: 'We will remember that for future sessions.' });
                    }}
                    className="lg-pill-green inline-flex items-center gap-1 px-4 py-1.5 rounded-full text-xs font-bold"
                  >
                    <Check className="w-3 h-3" /> Yes
                  </button>
                </div>
              </div>
            )}

            {/* Whisper Card 4: Natural-Language Prompt-to-Playlist */}
            <PromptPlaylistBar />

            {/* Whisper Card 5: 2-Minute Breathing Break */}
            <div className="lg-card rounded-[20px] p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <Wind className="w-4 h-4 text-teal-300 shrink-0 mt-0.5" />
                <p className="text-xs text-slate-100/95 leading-relaxed">
                  Need a quiet pause? Take a <strong>2-Minute Breathing Break</strong> with 4-4-4-4 guided inhale &amp; exhale paired with calm sound.
                </p>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => onNavigateTab?.('breathing')}
                  className="lg-pill-white px-4 py-1.5 rounded-full text-xs font-bold transition"
                >
                  Start Breathing
                </button>
              </div>
            </div>

            {/* Whisper Card 6: Active Program / 7-Day Goal Programs / Weekly Insight */}
            <div className="lg-card rounded-[20px] p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <Sparkles className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <p className="text-xs text-slate-100/95 leading-relaxed">
                  {homeData?.active_program
                    ? `You're on Day ${homeData.active_program.current_day} of ${homeData.active_program.days_count} in "${homeData.active_program.title}". Ready for today's session?`
                    : weeklyInsight?.headline || 'Try Day 1 of a 7-Day Goal Program free anytime to build a calmer listening rhythm.'}
                </p>
              </div>
              <div className="flex justify-end gap-2">
                {weeklyInsight?.headline && onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('profile')}
                    className="px-3.5 py-1.5 rounded-full border border-white/20 bg-white/10 hover:bg-white/20 text-xs font-semibold text-white transition"
                  >
                    View Profile
                  </button>
                )}
                {onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('programs')}
                    className="lg-pill-white px-4 py-1.5 rounded-full text-xs font-bold transition"
                  >
                    {homeData?.active_program ? 'Continue Program' : 'Explore Programs'}
                  </button>
                )}
              </div>
            </div>

            {/* Whisper Card 7: Opt-in Prayer Card (when enabled) */}
            {prayerInfo?.enabled && prayerInfo.card && (
              <div className="lg-card rounded-[20px] p-4 space-y-3 border-emerald-300/35">
                <div className="flex items-start gap-2.5">
                  <Moon className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-bold text-emerald-100">{prayerInfo.card.title}</p>
                    <p className="text-[11px] text-emerald-100/80 mt-0.5">{prayerInfo.card.subtitle}</p>
                  </div>
                </div>
                {onNavigateTab && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => onNavigateTab('islamic')}
                      className="lg-pill-white px-4 py-1.5 rounded-full text-xs font-bold transition"
                    >
                      Open Islamic Listening
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* B114: Gentle Wellbeing Signal Card (1-tap to Safety Help) */}
            {wellbeingSignal?.triggered && wellbeingSignal.card && (
              <div
                role="region"
                aria-label="Gentle wellbeing check-in"
                className="lg-card rounded-[20px] p-4 space-y-3 border-emerald-300/45 bg-emerald-500/10"
              >
                <div className="flex items-start gap-2.5">
                  <HeartHandshake className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-emerald-100">{wellbeingSignal.card.title}</p>
                    <p className="text-xs text-slate-100/95 leading-relaxed">{wellbeingSignal.card.message}</p>
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigateTab?.('breathing')}
                    className="px-3.5 py-1.5 rounded-full border border-white/20 bg-white/10 hover:bg-white/20 text-xs font-semibold text-white transition"
                  >
                    Breathing break
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateTab?.('safety')}
                    className="lg-pill-green px-4 py-1.5 rounded-full text-xs font-bold transition"
                  >
                    {wellbeingSignal.card.cta_label}
                  </button>
                </div>
              </div>
            )}

            {/* Whisper Card 8: Wellbeing Check & 1-tap Safety Help */}
            {onNavigateTab && (
              <div className="lg-card rounded-[20px] p-4 space-y-3">
                <div className="flex items-start gap-2.5">
                  <HeartHandshake className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                  <p className="text-xs text-slate-100/95 leading-relaxed">
                    Check in privately with your <strong>Wellbeing Check</strong> or reach verified support contacts anytime.
                  </p>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigateTab('safety')}
                    className="lg-pill-green px-3.5 py-1.5 rounded-full text-xs font-bold transition"
                  >
                    I need help now
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('wellbeing')}
                    className="lg-pill-white px-4 py-1.5 rounded-full text-xs font-bold transition"
                  >
                    Open Wellbeing
                  </button>
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
};
