import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { MOOD_COORDINATES, MoodType } from '../lib/mood';
import { useViewMode } from '../lib/viewMode';
import {
  activityApi, catalogApi, chartsApi, contextApi, homeApi, profileStatsApi,
  type ChartTrack, type ContextCurrentResponse, type HomeResponse, type PrayerCardResponse, type WeeklyInsightResponse,
} from '../lib/api';
import { AddToPlaylistButton } from '../components/AddToPlaylistButton';
import { SimilarTracks } from '../components/SimilarTracks';
import { PromptPlaylistBar } from '../components/PromptPlaylistBar';
import { trackImpressionOnce } from '../lib/events';
import { openArtistPage } from '../lib/creator';
import { useI18n } from '../i18n';
import { COPY } from '../copy';
import { isLowConfidenceBannerNeeded } from '../lib/conversationUtils';
import { BreathingOrb, EmptyState, GlassCard, SkeletonCard } from '../components/ui';
import {
  Play, Pause, Star, Sparkles, Activity, Compass, Smile, CloudRain, Flame,
  AlertCircle, HelpCircle, Music2, RefreshCw, Loader2, History, TrendingUp, ExternalLink,
  MessageCircleHeart, Wind, Moon, Check, X, HeartHandshake,
} from 'lucide-react';

const MOODS: Array<{
  id: MoodType; label: string; hint: string;
  icon: React.ComponentType<{ className?: string }>; ring: string; text: string;
}> = [
  { id: 'happy', label: 'Happy', hint: 'Upbeat and bright', icon: Smile, ring: 'border-amber-400 shadow-amber-500/20', text: 'text-amber-300' },
  { id: 'calm', label: 'Calm', hint: 'Slow and soft', icon: Compass, ring: 'border-teal-400 shadow-teal-500/20', text: 'text-teal-300' },
  { id: 'sad', label: 'Sad', hint: 'Mellow and reflective', icon: CloudRain, ring: 'border-indigo-400 shadow-indigo-500/20', text: 'text-indigo-300' },
  { id: 'energetic', label: 'Energetic', hint: 'Fast and strong', icon: Flame, ring: 'border-rose-400 shadow-rose-500/20', text: 'text-rose-300' },
  { id: 'stressed', label: 'Stressed', hint: 'Tense, need to unwind', icon: AlertCircle, ring: 'border-violet-400 shadow-violet-500/20', text: 'text-violet-300' },
];

const REGIONS = [
  { id: 'all', label: 'Everything', hint: 'A mix of all music' },
  { id: 'pakistani', label: 'Pakistani', hint: 'Songs from Pakistan' },
  { id: 'punjabi', label: 'Punjabi', hint: 'Punjabi songs' },
  { id: 'asian', label: 'Asian', hint: 'Bollywood, K-pop, J-pop and more' },
  { id: 'international', label: 'Universal', hint: 'International and English music' },
];

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 22 ? 'Good evening' : 'Good night';
};
const energyLabel = (n: number) => ['Very low', 'Low', 'Medium', 'High', 'Very high'][n - 1];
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
  const [shown, setShown] = useState(10); // how many suggestions are visible
  const [historyItems, setHistoryItems] = useState<any[]>([]);
  const [chartTracks, setChartTracks] = useState<ChartTrack[]>([]);
  const [chartFetchedAt, setChartFetchedAt] = useState<string | null>(null);
  const [chartLoading, setChartLoading] = useState(true);

  // B56 + B64: Fast Calm Tide home payload + context confirm chip + opt-in Prayer card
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
    ])
      .then(([homeRes, ctxRes, prayerRes, wkRes]) => {
        if (cancelled) return;
        setHomeData(homeRes);
        setContextInfo(ctxRes);
        setPrayerInfo(prayerRes);
        setWeeklyInsight(wkRes);
      })
      .finally(() => {
        if (!cancelled) setHomeLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, currentMood, suggestions.length]);

  // B15: log impressions once per visible suggestion card
  useEffect(() => {
    if (!isAuthenticated || !suggestions.length) return;
    suggestions.slice(0, shown).forEach((s: any, idx: number) => {
      if (s?.song_id) trackImpressionOnce(s.song_id, s.suggestion_id, idx);
    });
  }, [isAuthenticated, suggestions, shown]);

  // B28: load Continue listening (history) & Trending in Pakistan (public Last.fm chart)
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
      setShown(10);
    } finally {
      setCorrecting(false);
    }
  };

  if (!isAuthenticated || !currentUser) {
    return (
      <div className="max-w-7xl mx-auto px-6 py-20 text-center">
        <h2 className="text-2xl font-bold text-white">{t('home.signInTitle')}</h2>
        <p className="text-zinc-400 mt-2">{t('home.signInSub')}</p>
      </div>
    );
  }

  const activeMood = (latestMoodScore?.detected_mood || currentMood) as MoodType;
  const moodInfo = MOODS.find((m) => m.id === activeMood);
  const moodGlow = MOOD_COORDINATES[activeMood]?.bgGlow || MOOD_COORDINATES.calm.bgGlow;
  const genres = Array.from(new Set(suggestions.map((s: any) => s.genre).filter(Boolean))) as string[];
  const filtered = genre ? suggestions.filter((s: any) => s.genre === genre) : suggestions;
  const visible = filtered.slice(0, shown);

  // B28: 1 tap on a mood checks in and starts the first suggested song
  const pickMood = async (m: MoodType) => {
    if (busyMood) return;
    setBusyMood(m);
    setGenre(null);
    setShown(10);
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

  const chip = (active: boolean) =>
    `px-3 py-1.5 rounded-full text-xs font-medium border whitespace-nowrap ${
      active ? 'bg-teal-400 text-zinc-950 border-teal-400' : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-600'
    }`;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-8 pb-28">
      {/* Calm Tide Hero (B56: /api/home + BreathingOrb + Mood Weather) */}
      <GlassCard glow className={`bg-gradient-to-br ${moodGlow}`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <BreathingOrb mood={activeMood} size="sm" label={`Current mood ${activeMood}`} />
            <div>
              <p className="text-sm text-zinc-400">
                {language === 'en' && homeData?.greeting?.title ? (
                  <span className="font-semibold text-zinc-200">{homeData.greeting.title}</span>
                ) : (
                  <>
                    {greetingText()}, <strong className="text-zinc-200">{currentUser.username}</strong>
                  </>
                )}
                {!simple && currentUser.experiment_group && (
                  <span className="ms-2 px-2 py-0.5 rounded bg-zinc-800 text-teal-400 border border-zinc-700/80 text-xs font-mono">
                    Cohort {currentUser.experiment_group}
                  </span>
                )}
              </p>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight mt-0.5">{t('home.pickMood')}</h1>
              <p className="text-xs sm:text-sm text-zinc-400 mt-1">
                {(language === 'en' && homeData?.greeting?.subtitle) || t('home.pickMoodSub')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-2xl border border-zinc-700/70 bg-zinc-950/60 px-3 py-1.5 text-xs">
              <span className="w-2 h-2 rounded-full bg-teal-400" />
              <span className="text-zinc-400">Mood Weather:</span>
              <strong className="text-white">
                {homeData?.mood_weather?.label || COPY.moodWeather[activeMood] || 'Calm Tide'}
              </strong>
            </div>
            <button
              type="button"
              onClick={() => {
                if (onNavigateTab) {
                  onNavigateTab('conversation');
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-teal-500/40 bg-teal-500/15 hover:bg-teal-500/25 px-3 py-1.5 text-xs font-semibold text-teal-200 transition"
            >
              <MessageCircleHeart className="w-3.5 h-3.5" />
              Talk it through
            </button>
          </div>
        </div>

        {isLowConfidenceBannerNeeded(homeData) && onNavigateTab && (
          <div className="mt-4 rounded-2xl border border-teal-400/35 bg-teal-500/10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-teal-100">Unsure which vibe fits right now? Take a 30-second check-in together.</span>
            <button
              type="button"
              onClick={() => onNavigateTab('conversation')}
              className="font-semibold text-teal-300 hover:underline"
            >
              Talk it through →
            </button>
          </div>
        )}

        <div className="mt-5 grid grid-cols-2 sm:grid-cols-5 gap-3">
          {MOODS.map((m) => {
            const selected = activeMood === m.id;
            const Icon = m.icon;
            const loading = busyMood === m.id;
            return (
              <button
                key={m.id}
                onClick={() => pickMood(m.id)}
                disabled={!!busyMood}
                aria-pressed={selected}
                className={`text-start rounded-2xl border p-4 transition active:scale-[0.98] disabled:opacity-70 ${
                  selected ? `bg-zinc-800 shadow-lg ${m.ring}` : 'bg-zinc-950/70 border-zinc-800 hover:border-zinc-600'
                }`}
              >
                {loading ? <Loader2 className={`w-6 h-6 animate-spin ${m.text}`} /> : <Icon className={`w-6 h-6 ${selected ? m.text : 'text-zinc-400'}`} />}
                <p className={`mt-3 text-sm font-semibold ${selected ? 'text-white' : 'text-zinc-200'}`}>{t(`mood.${m.id}`)}</p>
                <p className="text-[11px] text-zinc-500 mt-0.5">{t(`mood.${m.id}Hint`)}</p>
              </button>
            );
          })}
        </div>

        <div className="mt-5 flex flex-col sm:flex-row sm:items-center gap-3 text-xs text-zinc-400">
          <label htmlFor="energy" className="shrink-0">{t('home.energyPrompt')} <span className="text-zinc-200 font-medium">{t(`energy.${energy}`)}</span></label>
          <input id="energy" type="range" min={1} max={5} value={energy} onChange={(e) => setEnergy(Number(e.target.value))} className="w-full sm:w-56 accent-teal-400 cursor-pointer" />
        </div>

        <div className="mt-6">
          <p className="text-xs text-zinc-400 mb-2">{t('home.regionPrompt')}</p>
          <div className="flex flex-wrap gap-2">
            {REGIONS.map((r) => (
              <button key={r.id} onClick={() => setRegionPref(r.id)} aria-pressed={regionPref === r.id} title={t(`region.${r.id}Hint`)} className={chip(regionPref === r.id)}>
                {t(`region.${r.id}`)}
              </button>
            ))}
          </div>
          {regionPref !== 'all' && suggestions.length > 0 &&
  !suggestions.some((s: any) =>
    regionPref === 'asian' ? ['indian', 'korean', 'japanese'].includes(s.region) : s.region === regionPref) && (
            <p className="text-xs text-amber-300 mt-2">
              {t('home.regionEmpty', { region: t(`region.${regionPref}`) })}
            </p>
          )}
        </div>
      </GlassCard>

      {/* B64: Soft Activity Confirm Chip */}
      {contextInfo?.should_ask_confirm && contextInfo.context && !contextDismissed && (
        <GlassCard className="p-4 flex flex-wrap items-center justify-between gap-3 border-teal-400/30">
          <div className="min-w-0">
            <p className="text-sm font-medium text-white">
              {contextInfo.prompt || `Sounds like ${contextInfo.context.replace('_', ' ')} time. Right?`}
            </p>
            {contextInfo.reason && (
              <p className="text-xs text-zinc-400 mt-0.5">{contextInfo.reason}</p>
            )}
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
              className="inline-flex items-center gap-1 rounded-xl bg-teal-500 text-zinc-950 hover:bg-teal-400 px-3 py-1.5 text-xs font-semibold transition"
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
              className="inline-flex items-center gap-1 rounded-xl border border-zinc-700 bg-zinc-900/70 text-zinc-300 hover:bg-zinc-800 px-3 py-1.5 text-xs font-medium transition"
            >
              <X className="w-3.5 h-3.5" /> No
            </button>
          </div>
        </GlassCard>
      )}

      {/* B64: Opt-in Prayer / Friday Gentle Card */}
      {prayerInfo?.enabled && prayerInfo.card && (
        <GlassCard className="p-4 border-emerald-400/30 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
              <Moon className="w-4 h-4 text-emerald-300" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-emerald-100">{prayerInfo.card.title}</h2>
                {prayerInfo.city && (
                  <span className="text-[10px] rounded-full border border-emerald-400/30 px-2 py-0.5 text-emerald-200">
                    {prayerInfo.city}
                  </span>
                )}
              </div>
              <p className="text-xs text-emerald-200/80 mt-0.5">{prayerInfo.card.subtitle}</p>
            </div>
          </div>
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('islamic')}
              className="rounded-xl border border-emerald-400/40 bg-emerald-500/20 hover:bg-emerald-500/30 px-3.5 py-2 text-xs font-semibold text-emerald-100 transition shrink-0"
            >
              Open Islamic Listening
            </button>
          )}
        </GlassCard>
      )}

      {/* B76: Natural-Language Prompt-to-Playlist Bar */}
      <PromptPlaylistBar />

      {/* What the app understands + main action */}
      <section className="rounded-2xl bg-zinc-900/50 border border-zinc-800/80 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
            <Activity className="w-4 h-4 text-teal-400" /> {simple ? t('home.understands') : t('home.detectedMood')}
          </div>
          <p className="mt-2 text-base text-white">
            {t('home.moodLooksPrefix')} <strong className={moodInfo?.text || 'text-teal-300'}>{t(`mood.${activeMood}`)}</strong>
            {suggestions.length > 0 ? t('home.moodReady') : t('home.moodPickAbove')}
          </p>
          {!simple && (
            <p className="text-xs text-zinc-500 mt-1 font-mono">
              score {latestMoodScore?.mood_score ?? '—'} · skip streak {latestMoodScore?.skip_count ?? 0} · avg energy {latestMoodScore?.avg_energy != null ? `${(latestMoodScore.avg_energy * 100).toFixed(0)}%` : '—'}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <button onClick={playMix} disabled={!suggestions.length} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-500 text-zinc-950 text-sm font-semibold hover:bg-teal-400 disabled:opacity-50">
            <Play className="w-4 h-4 fill-current" /> {t('home.playMoodMix')}
          </button>
          <button
            type="button"
            onClick={() => setCorrectOpen((o) => !o)}
            aria-expanded={correctOpen}
            className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 hover:border-teal-500/50 text-xs font-medium text-zinc-300"
          >
            {t('home.notMyMood')}
          </button>
          <button onClick={() => refresh(runMoodDetection)} disabled={refreshing} className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-xs font-medium text-zinc-300 disabled:opacity-60">
            {simple ? t('home.recheckMood') : t('home.reevaluate')}
          </button>
        </div>
      </section>

      {/* B16: One-tap "Not my mood" correction row */}
      {correctOpen && (
        <section aria-label={t('home.notMyMood')} className="rounded-2xl bg-zinc-900/70 border border-teal-500/30 p-4 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-zinc-300 me-1">{t('home.pickActualMood')}</span>
          {MOODS.map((m) => (
            <button
              key={m.id}
              type="button"
              disabled={correcting}
              onClick={() => handleCorrectMood(m.id)}
              className="px-3 py-1.5 rounded-full text-xs font-medium border border-zinc-700 bg-zinc-950 text-zinc-200 hover:border-teal-400 hover:text-teal-300 disabled:opacity-50 transition"
            >
              {t(`mood.${m.id}`)}
            </button>
          ))}
        </section>
      )}

      {/* B18: Similar tracks ("More like this") for the currently playing song */}
      <SimilarTracks />

      {/* Suggestions */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-teal-400" />
              <h2 className="text-xl font-bold text-white">{simple ? t('home.todayForYou') : t('home.suggestionFeed')}</h2>
              {!simple && batch && <span className="text-xs font-mono text-zinc-400">(Batch {String(batch.batch_id).slice(-6)})</span>}
            </div>
            <p className="text-xs text-zinc-400 mt-0.5">
              {suggestions.length === 0 ? t('home.noSongsYet') : t('home.rankedForYou')}
            </p>
          </div>
          <button onClick={() => refresh(refreshSuggestions)} disabled={refreshing} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-xs font-medium text-zinc-300 disabled:opacity-60">
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} /> {simple ? t('home.refreshSimple') : t('home.refreshFull')}
          </button>
        </div>

        {genres.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            <button onClick={() => setGenre(null)} className={chip(genre === null)}>{t('home.allGenres')}</button>
            {genres.map((g) => (
              <button key={g} onClick={() => setGenre(genre === g ? null : g)} className={chip(genre === g)}>{g}</button>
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
              <div key={sug.suggestion_id} className={`rounded-2xl border p-4 bg-zinc-900/40 hover:bg-zinc-900/70 transition ${isCurrent ? 'border-teal-500/60 shadow-lg shadow-teal-500/10' : 'border-zinc-800/80'}`}>
                <div className="flex items-start gap-3.5">
                  <button
                    onClick={() => (playingNow ? pauseSong() : isCurrent ? resumeSong() : playSong(sug, 'suggestion', sug.suggestion_id))}
                    aria-label={playingNow ? `Pause ${sug.title}` : `Play ${sug.title}`}
                    className="relative w-16 h-16 rounded-xl overflow-hidden bg-zinc-800 shrink-0 group"
                  >
                    {sug.cover_url ? <img src={sug.cover_url} alt="" className="w-full h-full object-cover" /> : <Music2 className="w-6 h-6 text-zinc-600 absolute inset-0 m-auto" />}
                    <span className={`absolute inset-0 flex items-center justify-center bg-black/55 transition-opacity ${playingNow ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'}`}>
                      {playingNow ? <Pause className="w-6 h-6 text-white fill-current" /> : <Play className="w-6 h-6 text-white fill-current" />}
                    </span>
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="text-sm font-bold text-white truncate" dir="auto" title={sug.title}>{sug.title}</h4>
                      <AddToPlaylistButton song={sug} />
                    </div>
                    <p className="text-xs text-zinc-400 truncate mt-0.5">
                      <button
                        type="button"
                        onClick={() => openArtistPage({ artistId: sug.artist_id, artistName: sug.artist })}
                        className="hover:text-teal-300 hover:underline text-start"
                        dir="auto"
                      >
                        {sug.artist}
                      </button>
                      {sug.genre ? ` · ${sug.genre}` : ''}
                    </p>
                    <p className="text-[11px] text-zinc-500 mt-1">
                      {[tempoWord(sug.tempo) && `${tempoWord(sug.tempo)} tempo`, !simple && sug.total_score != null && `Score ${Number(sug.total_score).toFixed(2)}`].filter(Boolean).join(' · ')}
                    </p>
                    {sug.is_exploration ? (
                      <span className="inline-flex items-center gap-1 mt-2 px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/10 text-amber-300 border border-amber-500/30">
                        <Compass className="w-3 h-3" /> {t('home.somethingNew')}
                      </span>
                    ) : match != null && (
                      <div className="mt-2 flex items-center gap-2">
                        <div className="h-1.5 flex-1 rounded-full bg-zinc-800 overflow-hidden" role="img" aria-label={t('home.matchPct', { pct: match })}>
                          <div className="h-full bg-teal-400" style={{ width: `${match}%` }} />
                        </div>
                        <span className="text-[10px] text-zinc-400 font-mono">{t('home.matchPct', { pct: match })}</span>
                      </div>
                    )}

                    {/* B17: Up to two "Why this song" reason chips */}
                    {Array.isArray(sug.reasons) && sug.reasons.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {sug.reasons.slice(0, 2).map((r: any, idx: number) => (
                          <span
                            key={r.reason_id || idx}
                            className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] bg-zinc-800/90 text-zinc-300 border border-zinc-700/70 max-w-full truncate"
                            title={r.reason_text}
                          >
                            {r.reason_text}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* B17: Component score breakdown bars in Technical view */}
                    {!simple && sug.taste_score != null && (
                      <div className="mt-2 grid grid-cols-5 gap-1.5 text-[9px] font-mono text-zinc-500">
                        {[
                          { label: 'taste', val: Number(sug.taste_score || 0), color: 'bg-sky-400' },
                          { label: 'mood', val: Number(sug.mood_match_score || 0), color: 'bg-teal-400' },
                          { label: 'sim', val: Number(sug.similar_users_score || 0), color: 'bg-indigo-400' },
                          { label: 'fresh', val: Number(sug.freshness_score || 0), color: 'bg-emerald-400' },
                          { label: 'pen', val: Number(sug.recent_penalty || 0), color: 'bg-rose-400' },
                        ].map((b) => (
                          <div key={b.label} className="space-y-0.5">
                            <div className="h-1 rounded bg-zinc-800 overflow-hidden">
                              <div className={`h-full ${b.color}`} style={{ width: `${Math.min(100, Math.round(b.val * 100))}%` }} />
                            </div>
                            <span>{b.label}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between mt-3 pt-3 border-t border-zinc-800/60">
                  <div className="flex items-center gap-0.5" onMouseLeave={() => setHoverStar(null)}>
                    <span className="text-[11px] text-zinc-400 me-1.5">{myRating ? t('home.yourRating') : t('home.rate')}</span>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        aria-label={`Rate ${n} stars`}
                        onMouseEnter={() => setHoverStar({ id: sug.suggestion_id, n })}
                        onClick={() => { setRated((r) => ({ ...r, [sug.suggestion_id]: n })); rateSong(sug.song_id, n, sug.suggestion_id); }}
                        className="p-0.5"
                      >
                        <Star className={`w-4 h-4 ${n <= shownStars ? 'text-amber-400 fill-amber-400' : 'text-zinc-600'}`} />
                      </button>
                    ))}
                  </div>
                  <button onClick={() => setReasonOpen(reasonOpen === sug.suggestion_id ? null : sug.suggestion_id)} className="text-[11px] text-teal-400 hover:text-teal-300 flex items-center gap-1">
                    <HelpCircle className="w-3 h-3" /> {t('home.whyThisSong')}
                  </button>
                </div>

                {reasonOpen === sug.suggestion_id && (
                  <div className="mt-3 p-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs space-y-1.5">
                    <span className="font-semibold text-zinc-200">{t('home.whyPicked')}</span>
                    {(sug.reasons || []).length > 0 ? (
                      sug.reasons.map((r: any, i: number) => <div key={i} className="text-zinc-300">· {r.reason_text}</div>)
                    ) : (
                      <p className="text-zinc-500">{t('home.whyFallback')}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          </div>
        )}

        {filtered.length > shown && (
          <div className="text-center">
            <button onClick={() => setShown((n) => n + 10)} className="px-5 py-2 rounded-xl bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-sm font-medium text-zinc-200">
              {t('home.showMore', { count: filtered.length - shown })}
            </button>
          </div>
        )}
      </section>

      {/* B28: Continue listening */}
      <section className="space-y-3" aria-label={t('home.continueListening')}>
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-teal-400" />
          <h2 className="text-lg font-bold text-white">{t('home.continueListening')}</h2>
        </div>
        {historyItems.length === 0 ? (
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
                <div
                  key={h.history_id || h.song_id}
                  className="flex items-center gap-3 rounded-2xl border border-zinc-800/80 bg-zinc-900/50 hover:border-teal-500/40 p-3 text-start transition"
                >
                  <button
                    type="button"
                    onClick={() => (active ? pauseSong() : playByIdOrFallback(h.song_id, h, 'history'))}
                    aria-label={active ? `Pause ${h.title}` : `Play ${h.title}`}
                    className="w-10 h-10 rounded-xl bg-zinc-800 flex items-center justify-center text-teal-300 shrink-0 hover:bg-teal-500/20"
                  >
                    {active ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ms-0.5" />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => (active ? pauseSong() : playByIdOrFallback(h.song_id, h, 'history'))}
                      className="text-sm font-semibold text-zinc-100 hover:text-teal-300 truncate block max-w-full text-start"
                      dir="auto"
                    >
                      {h.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => openArtistPage({ artistId: h.artist_id, artistName: h.artist || t('player.unknownArtist') })}
                      className="text-xs text-zinc-400 hover:text-teal-300 hover:underline truncate block max-w-full text-start"
                      dir="auto"
                    >
                      {h.artist || t('player.unknownArtist')}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* B28: Trending in Pakistan (GET /api/charts/pakistan, Last.fm credit) */}
      <section className="space-y-3" aria-label={t('home.trendingPakistan')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-amber-400" />
            <h2 className="text-lg font-bold text-white">{t('home.trendingPakistan')}</h2>
          </div>
          <a
            href="https://www.last.fm/charts"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-teal-300"
          >
            {t('home.chartCredit')} {chartFetchedAt ? `· ${new Date(chartFetchedAt).toLocaleDateString()}` : ''}
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>

        {chartLoading ? (
          <p className="text-xs text-zinc-400">{t('home.loadingCharts')}</p>
        ) : chartTracks.length === 0 ? (
          <p className="text-xs text-zinc-500 rounded-2xl border border-zinc-800/70 bg-zinc-900/30 px-4 py-4">
            {t('home.noCharts')}
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {chartTracks.slice(0, 12).map((track) =>
              track.song_id ? (
                <div
                  key={`${track.position}-${track.title}`}
                  className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/40 hover:border-teal-500/40 p-3 text-start transition"
                >
                  <span className="w-6 text-xs font-mono font-bold text-amber-300 shrink-0">#{track.position}</span>
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => playByIdOrFallback(track.song_id!, track, 'chart')}
                      className="text-xs font-semibold text-zinc-100 hover:text-teal-300 truncate block max-w-full text-start"
                      dir="auto"
                    >
                      {track.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => openArtistPage({ artistName: track.artist })}
                      className="text-[11px] text-zinc-400 hover:text-teal-300 hover:underline truncate block max-w-full text-start"
                      dir="auto"
                    >
                      {track.artist}
                    </button>
                  </div>
                  <button
                    type="button"
                    aria-label={`Play ${track.title}`}
                    onClick={() => playByIdOrFallback(track.song_id!, track, 'chart')}
                    className="p-1 text-teal-400 hover:text-teal-300 shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <a
                  key={`${track.position}-${track.title}`}
                  href={track.lastfm_url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/40 hover:border-zinc-600 p-3 text-start transition"
                >
                  <span className="w-6 text-xs font-mono font-bold text-zinc-400 shrink-0">#{track.position}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-zinc-100 truncate" dir="auto">{track.title}</p>
                    <p className="text-[11px] text-zinc-400 truncate" dir="auto">{track.artist}</p>
                  </div>
                  <ExternalLink className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                </a>
              ),
            )}
          </div>
        )}
      </section>

      {/* Quiet Pause & Goal Program entry cards (B56) */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4" aria-label="Calm Tide quick breaks">
        <GlassCard className="flex items-center justify-between gap-4 p-4 sm:p-5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-teal-500/15 border border-teal-500/30 flex items-center justify-center text-teal-300 shrink-0">
              <Wind className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">2-Minute Breathing Break</h3>
              <p className="text-xs text-zinc-400 truncate">4-4-4-4 guided inhale &amp; exhale paired with calm sound.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab?.('breathing')}
            className="px-3.5 py-2 rounded-xl bg-teal-500 hover:bg-teal-400 text-zinc-950 text-xs font-bold shrink-0 transition"
          >
            Start
          </button>
        </GlassCard>

        {homeData?.active_program ? (
          <GlassCard className="flex items-center justify-between gap-4 p-4 sm:p-5">
            <div className="min-w-0">
              <p className="text-[11px] font-mono uppercase text-amber-300">Active Program</p>
              <h3 className="text-sm font-bold text-white truncate">{homeData.active_program.title}</h3>
              <p className="text-xs text-zinc-400">
                Day {homeData.active_program.current_day} of {homeData.active_program.days_count}
              </p>
            </div>
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('programs')}
                className="px-3.5 py-2 rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-100 text-xs font-semibold shrink-0 transition"
              >
                Continue
              </button>
            )}
          </GlassCard>
        ) : onNavigateTab ? (
          <GlassCard className="flex items-center justify-between gap-4 p-4 sm:p-5">
            <div className="min-w-0">
              <p className="text-[11px] font-mono uppercase text-amber-300">Guided Rhythm</p>
              <h3 className="text-sm font-bold text-white truncate">7-Day Goal Programs</h3>
              <p className="text-xs text-zinc-400 truncate">Try Day 1 of 7-Day Calm free anytime.</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('programs')}
              className="px-3.5 py-2 rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-100 text-xs font-semibold shrink-0 transition"
            >
              Explore
            </button>
          </GlassCard>
        ) : null}

        {weeklyInsight?.headline && (
          <GlassCard className="flex items-center justify-between gap-4 p-4 sm:p-5 border-teal-400/25">
            <div className="min-w-0">
              <p className="text-[11px] font-mono uppercase text-teal-300">Weekly Insight</p>
              <p className="text-xs sm:text-sm font-medium text-white line-clamp-2">{weeklyInsight.headline}</p>
            </div>
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('profile')}
                className="px-3.5 py-2 rounded-xl border border-teal-400/40 bg-teal-500/15 hover:bg-teal-500/25 text-teal-200 text-xs font-semibold shrink-0 transition"
              >
                View Profile
              </button>
            )}
          </GlassCard>
        )}

        {onNavigateTab && (
          <GlassCard className="flex items-center justify-between gap-4 p-4 sm:p-5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-300 shrink-0">
                <HeartHandshake className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white truncate">Wellbeing Check</h3>
                <p className="text-xs text-zinc-400 truncate">Private gentle weekly check-in &amp; trusted contacts.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('wellbeing')}
              className="px-3.5 py-2 rounded-xl border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-100 text-xs font-semibold shrink-0 transition"
            >
              Open
            </button>
          </GlassCard>
        )}
      </section>
    </div>
  );
};