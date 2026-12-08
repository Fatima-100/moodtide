import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Lock, Music2, Clock, Sparkles, SkipForward, Repeat, BarChart3,
  Moon, Compass, Zap, Feather, Target, XCircle, Share2, Award,
} from 'lucide-react';
import {
  PieChart, Pie, Cell, Tooltip, ResponsiveContainer, ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid,
} from 'recharts';
import { useApp } from '../context/AppContext';
import {
  journalApi,
  playlistsApi,
  profileStatsApi,
  type ListeningStyleCard,
  type ProfileStatsResponse,
  type WeeklyInsightResponse,
} from '../lib/api';
import { MOOD_KEYS, metaOf } from '../lib/mood';
import { openArtistPage } from '../lib/creator';
import { build30DayCalendar, computeGentleBadges, fill24HourCurve, topMoodFromMap } from '../lib/profileStatsUtils';
import { shareMonthlyRecapImage } from '../lib/monthlyRecapCard';
import { Badge, Button, EmptyState, GlassCard, SkeletonCard, UndoToast } from '../components/ui';
import { LearnedPreferencesCard } from '../components/LearnedPreferencesCard';
import { COPY } from '../copy';

const STYLE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  night_owl: Moon,
  explorer: Compass,
  comfort_replayer: Repeat,
  energizer: Zap,
  mellow_soul: Feather,
  focus_builder: Target,
};

const GENRE_COLORS = ['#2dd4bf', '#f59e0b', '#818cf8', '#fb7185', '#a78bfa'];

export const ProfileStatsPage: React.FC = () => {
  const { currentUser, isAuthenticated, addToast } = useApp();
  const [stats, setStats] = useState<ProfileStatsResponse | null>(null);
  const [styles, setStyles] = useState<ListeningStyleCard[]>([]);
  const [weeklyInsight, setWeeklyInsight] = useState<WeeklyInsightResponse | null>(null);
  const [journalCount, setJournalCount] = useState(0);
  const [hasJourney, setHasJourney] = useState(false);
  const [sharingRecap, setSharingRecap] = useState(false);
  const [loading, setLoading] = useState(true);
  const [hiddenUndo, setHiddenUndo] = useState<{ card: ListeningStyleCard; index: number } | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isAuthenticated) {
      setLoading(false);
      setStats(null);
      setStyles([]);
      return;
    }
    let active = true;
    setLoading(true);
    Promise.all([
      profileStatsApi.stats(),
      profileStatsApi.styles().catch(() => ({ styles: [], hidden_count: 0 })),
      profileStatsApi.weeklyInsight().catch(() => null),
      journalApi.list({ limit: 5 }).catch(() => ({ count: 0, notes: [] })),
      playlistsApi.list().catch(() => []),
    ])
      .then(([statsRes, stylesRes, wkRes, jRes, plList]) => {
        if (!active) return;
        setStats(statsRes);
        setStyles(Array.isArray(stylesRes?.styles) ? stylesRes.styles : []);
        setWeeklyInsight(wkRes);
        setJournalCount(Number(jRes?.count || jRes?.notes?.length || 0));
        setHasJourney(Array.isArray(plList) && plList.some((p: any) => p.is_journey || p.target_mood));
      })
      .catch(() => {
        if (active) {
          addToast({ type: 'error', title: 'Profile stats unavailable', message: COPY.errors.friendlyLoad });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isAuthenticated, addToast]);

  const handleHideStyle = (card: ListeningStyleCard) => {
    const index = styles.findIndex((s) => s.style_key === card.style_key);
    if (index < 0) return;
    if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
    setStyles((prev) => prev.filter((s) => s.style_key !== card.style_key));
    setHiddenUndo({ card, index });
    void profileStatsApi.setStyleHidden(card.style_key, true).catch(() => {
      setStyles((prev) => {
        const next = [...prev];
        next.splice(Math.min(index, next.length), 0, card);
        return next;
      });
      setHiddenUndo(null);
      addToast({ type: 'error', title: 'Could not hide card', message: COPY.errors.friendlySave });
    });
    undoTimerRef.current = window.setTimeout(() => {
      setHiddenUndo(null);
      undoTimerRef.current = null;
    }, 5000);
  };

  const handleUndoHideStyle = () => {
    if (!hiddenUndo) return;
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    const { card, index } = hiddenUndo;
    setHiddenUndo(null);
    setStyles((prev) => {
      if (prev.some((s) => s.style_key === card.style_key)) return prev;
      const next = [...prev];
      next.splice(Math.min(index, next.length), 0, card);
      return next;
    });
    void profileStatsApi.setStyleHidden(card.style_key, false).catch(() => {});
  };

  const hourData = useMemo(
    () => fill24HourCurve(stats?.time_of_day_curve || []),
    [stats?.time_of_day_curve]
  );

  const moodCells = useMemo(
    () => build30DayCalendar(stats?.mood_map || []),
    [stats?.mood_map]
  );

  const gentleBadges = useMemo(
    () =>
      computeGentleBadges({
        plays: Number(stats?.summary?.plays || 0),
        activeDays: Number(stats?.summary?.active_days || 0),
        distinctGenres: Number(stats?.summary?.distinct_genres || 0),
        journalCount,
        hasJourney,
      }),
    [stats?.summary?.plays, stats?.summary?.active_days, stats?.summary?.distinct_genres, journalCount, hasJourney]
  );

  const handleShareMonth = async () => {
    if (!stats || sharingRecap) return;
    setSharingRecap(true);
    try {
      const mode = await shareMonthlyRecapImage({
        displayName: currentUser?.username || 'Listener',
        topMood: topMoodFromMap(stats.mood_map || []),
        topGenre: stats.top_genres?.[0]?.genre_name || null,
        topArtist: stats.top_artists?.[0]?.artist_name || null,
        topStyle: styles[0]?.title || null,
        minutes: stats.summary?.minutes,
        plays: stats.summary?.plays,
      });
      addToast({
        type: 'success',
        title: mode === 'shared' ? 'Recap shared' : 'Monthly recap downloaded',
        message: 'Crisp 1080×1920 MoodTide recap card is ready.',
      });
    } catch {
      addToast({ type: 'error', title: 'Could not export recap', message: COPY.errors.friendlySave });
    } finally {
      setSharingRecap(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-12">
        <EmptyState
          icon={BarChart3}
          title="Sign in to view Your Music Profile"
          body="Your listening rhythms, mood map, and favourite genres stay strictly private to you."
        />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-4">
        <SkeletonCard />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      </div>
    );
  }

  const s = stats?.summary;
  const pct = (v?: number | null) => `${Math.round(Number(v || 0) * 100)}%`;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6 pb-28">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Your Music Profile</h1>
          <p className="text-xs text-zinc-400 mt-1">
            Last {stats?.window_days ?? 30} days of music listening — calm insights with zero pressure.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone="teal" className="inline-flex items-center gap-1.5">
            <Lock className="w-3 h-3" />
            <span>Private to you</span>
          </Badge>
          {s && s.plays > 0 && (
            <Button type="button" size="sm" variant="primary" disabled={sharingRecap} onClick={() => void handleShareMonth()}>
              <Share2 className="w-3.5 h-3.5" />
              <span>{sharingRecap ? 'Creating…' : 'Share my month'}</span>
            </Button>
          )}
        </div>
      </div>

      {/* B70: Weekly Insight Banner */}
      {weeklyInsight?.headline && (
        <GlassCard glow className="p-5 flex flex-wrap items-center justify-between gap-4 border-teal-400/30">
          <div className="space-y-1 min-w-0">
            <p className="text-[11px] font-mono uppercase tracking-wider text-teal-300">Weekly Insight</p>
            <p className="text-sm sm:text-base font-medium text-white">{weeklyInsight.headline}</p>
          </div>
          {weeklyInsight.plays > 0 && (
            <div className="flex items-center gap-3 text-xs text-zinc-300 font-mono shrink-0">
              <span>{weeklyInsight.plays} plays</span>
              <span>·</span>
              <span>{Math.round(weeklyInsight.minutes)} min</span>
            </div>
          )}
        </GlassCard>
      )}

      {!s || s.plays === 0 ? (
        <EmptyState
          icon={Music2}
          title="Your taste portrait begins with your first song"
          body="Once you play a few music tracks, your top genres, listening rhythm, and 30-day mood map will bloom right here."
        />
      ) : (
        <>
          {/* Behaviour Metrics Row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <GlassCard className="p-4 space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                <Clock className="w-3.5 h-3.5 text-teal-400" />
                <span>Listening Time</span>
              </div>
              <p className="text-xl font-bold text-white">{Math.round(s.minutes)} min</p>
              <p className="text-[11px] text-zinc-400">{s.active_days} active day{s.active_days === 1 ? '' : 's'}</p>
            </GlassCard>

            <GlassCard className="p-4 space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                <SkipForward className="w-3.5 h-3.5 text-amber-400" />
                <span>Skip Rate</span>
              </div>
              <p className="text-xl font-bold text-white">{pct(s.skip_rate)}</p>
              <p className="text-[11px] text-zinc-400">{pct(s.completion_rate)} completed</p>
            </GlassCard>

            <GlassCard className="p-4 space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                <Repeat className="w-3.5 h-3.5 text-indigo-400" />
                <span>Replay Rate</span>
              </div>
              <p className="text-xl font-bold text-white">{pct(s.replay_rate)}</p>
              <p className="text-[11px] text-zinc-400">{s.plays} total plays</p>
            </GlassCard>

            <GlassCard className="p-4 space-y-1">
              <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                <Sparkles className="w-3.5 h-3.5 text-rose-400" />
                <span>Exploration</span>
              </div>
              <p className="text-xl font-bold text-white">{pct(s.exploration_score)}</p>
              <p className="text-[11px] text-zinc-400">{s.distinct_genres} genres · {s.distinct_artists} artists</p>
            </GlassCard>
          </div>

          {/* Top Genres Donut + Top Artists Ranked List */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <GlassCard className="p-5 space-y-4">
              <h2 className="text-sm font-semibold text-white">Top Genres (30 Days)</h2>
              {stats.top_genres.length === 0 ? (
                <p className="text-xs text-zinc-400">Play music across genres to see your breakdown.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                  <div className="h-44 w-full min-w-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={stats.top_genres}
                          dataKey="plays"
                          nameKey="genre_name"
                          innerRadius={42}
                          outerRadius={68}
                          paddingAngle={3}
                        >
                          {stats.top_genres.map((g, idx) => (
                            <Cell key={g.genre_id} fill={GENRE_COLORS[idx % GENRE_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip
                          contentStyle={{ background: '#18181b', border: '1px solid #3f3f46', borderRadius: 12, fontSize: 12 }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <ul className="space-y-2">
                    {stats.top_genres.map((g, idx) => (
                      <li key={g.genre_id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: GENRE_COLORS[idx % GENRE_COLORS.length] }}
                          />
                          <span className="truncate text-zinc-200">{g.genre_name}</span>
                        </span>
                        <span className="text-zinc-400 font-mono shrink-0">
                          {g.plays}p · {Math.round(Number(g.minutes || 0))}m
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </GlassCard>

            <GlassCard className="p-5 space-y-4">
              <h2 className="text-sm font-semibold text-white">Top Artists (30 Days)</h2>
              {stats.top_artists.length === 0 ? (
                <p className="text-xs text-zinc-400">Artists you listen to often will appear here.</p>
              ) : (
                <ul className="space-y-2.5">
                  {stats.top_artists.map((a, idx) => (
                    <li
                      key={a.artist_id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/50 px-3 py-2"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="text-xs font-mono text-zinc-500 w-5">#{idx + 1}</span>
                        <button
                          type="button"
                          onClick={() => openArtistPage({ artistId: a.artist_id, artistName: a.artist_name })}
                          className="text-sm font-medium text-white hover:text-teal-300 hover:underline truncate text-start"
                          dir="auto"
                        >
                          {a.artist_name}
                        </button>
                      </div>
                      <span className="text-xs text-zinc-400 font-mono shrink-0">
                        {a.plays} plays · {Math.round(Number(a.minutes || 0))}m
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </GlassCard>
          </div>

          {/* 30-Day Mood Map + 24-Hour Time-of-Day Curve */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <GlassCard className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-white">30-Day Mood Map</h2>
                <div className="flex flex-wrap items-center gap-2 text-[10px] text-zinc-400">
                  {MOOD_KEYS.map((k) => {
                    const m = metaOf(k);
                    return (
                      <span key={k} className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: m.color }} />
                        {m.label}
                      </span>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-6 sm:grid-cols-10 gap-2">
                {moodCells.map((cell) => {
                  const color = cell.mood ? metaOf(cell.mood).color : undefined;
                  const moodLabel = cell.mood ? metaOf(cell.mood).label : 'No reading';
                  return (
                    <div
                      key={cell.key}
                      title={`${cell.label}: ${moodLabel}`}
                      className="h-9 rounded-lg border border-zinc-800/80 flex items-center justify-center text-[11px] font-mono text-zinc-200"
                      style={{
                        backgroundColor: color ? `${color}30` : 'rgba(24,24,27,0.55)',
                        borderColor: color ? `${color}66` : undefined,
                      }}
                    >
                      {cell.dayNum}
                    </div>
                  );
                })}
              </div>
            </GlassCard>

            <GlassCard className="p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-white">Time-of-Day Listening Curve</h2>
                <span className="text-[11px] text-zinc-400">Plays & Avg Energy (%)</span>
              </div>
              <div className="h-52 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={hourData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                    <XAxis dataKey="label" tick={{ fill: '#a1a1aa', fontSize: 10 }} interval={3} />
                    <YAxis yAxisId="left" tick={{ fill: '#a1a1aa', fontSize: 10 }} width={28} />
                    <YAxis yAxisId="right" orientation="right" domain={[0, 100]} tick={{ fill: '#a1a1aa', fontSize: 10 }} width={30} />
                    <Tooltip
                      contentStyle={{ background: '#18181b', border: '1px solid #3f3f46', borderRadius: 12, fontSize: 12 }}
                    />
                    <Area
                      yAxisId="left"
                      type="monotone"
                      dataKey="plays"
                      name="Plays"
                      stroke="#2dd4bf"
                      fill="#2dd4bf"
                      fillOpacity={0.22}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="energyPct"
                      name="Energy %"
                      stroke="#f59e0b"
                      strokeWidth={2}
                      dot={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </GlassCard>
          </div>

          {/* B68: Playful Listening Style Cards */}
          <section className="space-y-3" aria-label="Your Listening Styles">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-white">Your Listening Styles</h2>
              <span className="text-[11px] text-zinc-400">Evidence-based traits you can always correct</span>
            </div>
            {styles.length === 0 ? (
              <GlassCard className="p-4 text-xs text-zinc-400">
                Play 5+ music tracks across different times or genres to reveal your playful listening styles.
              </GlassCard>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {styles.map((card) => {
                  const Icon = STYLE_ICONS[card.style_key] || Sparkles;
                  return (
                    <GlassCard key={card.style_key} className="p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-400/30 flex items-center justify-center shrink-0">
                            <Icon className="w-4 h-4 text-teal-300" />
                          </div>
                          <div>
                            <h3 className="text-sm font-semibold text-white">{card.title}</h3>
                            <p className="text-xs text-zinc-400">{card.description}</p>
                          </div>
                        </div>
                        <p className="text-xs text-teal-200/90 bg-zinc-950/60 border border-zinc-800/80 rounded-xl px-3 py-2">
                          {card.evidence_text}
                        </p>
                      </div>
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => handleHideStyle(card)}
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>This is not me</span>
                        </Button>
                      </div>
                    </GlassCard>
                  );
                })}
              </div>
            )}
          </section>

          {/* B71: Gentle Streaks & Milestones (zero guilt-tripping warnings) */}
          <section className="space-y-3" aria-label="Gentle Milestones">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Gentle Milestones</h2>
              <span className="text-[11px] text-zinc-400">Quiet markers at your own pace</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {gentleBadges.map((b) => (
                <GlassCard
                  key={b.key}
                  className={`p-4 space-y-1.5 transition ${
                    b.unlocked ? 'border-teal-400/40 bg-teal-500/10' : 'opacity-65'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <Award className={`w-4 h-4 ${b.unlocked ? 'text-teal-300' : 'text-zinc-500'}`} />
                    <Badge tone={b.unlocked ? 'teal' : 'neutral'}>{b.unlocked ? 'Unlocked' : 'In progress'}</Badge>
                  </div>
                  <p className="text-xs font-semibold text-white">{b.title}</p>
                  <p className="text-[11px] text-zinc-400 leading-snug">{b.description}</p>
                </GlassCard>
              ))}
            </div>
          </section>
        </>
      )}

      {/* B111 & B112: What MoodTide learned + Show everything switch (always visible even at 0 plays) */}
      <LearnedPreferencesCard />

      <UndoToast
        open={Boolean(hiddenUndo)}
        message={hiddenUndo ? `Hid "${hiddenUndo.card.title}"` : ''}
        onUndo={handleUndoHideStyle}
        onDismiss={() => setHiddenUndo(null)}
      />
    </div>
  );
};
