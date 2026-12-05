import React, { useEffect, useMemo, useState } from 'react';
import {
  Lock, Music2, Clock, Sparkles, SkipForward, Repeat, BarChart3,
} from 'lucide-react';
import {
  PieChart, Pie, Cell, Tooltip, ResponsiveContainer, ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid,
} from 'recharts';
import { useApp } from '../context/AppContext';
import {
  profileStatsApi,
  type ProfileStatsResponse,
} from '../lib/api';
import { MOOD_KEYS, metaOf } from '../lib/mood';
import { openArtistPage } from '../lib/creator';
import { build30DayCalendar, fill24HourCurve } from '../lib/profileStatsUtils';
import { Badge, EmptyState, GlassCard, SkeletonCard } from '../components/ui';
import { COPY } from '../copy';

const GENRE_COLORS = ['#2dd4bf', '#f59e0b', '#818cf8', '#fb7185', '#a78bfa'];

export const ProfileStatsPage: React.FC = () => {
  const { isAuthenticated, addToast } = useApp();
  const [stats, setStats] = useState<ProfileStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!isAuthenticated) {
      setLoading(false);
      setStats(null);
      return;
    }
    let active = true;
    setLoading(true);
    profileStatsApi
      .stats()
      .then((res) => {
        if (active) setStats(res);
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

  const hourData = useMemo(
    () => fill24HourCurve(stats?.time_of_day_curve || []),
    [stats?.time_of_day_curve]
  );

  const moodCells = useMemo(
    () => build30DayCalendar(stats?.mood_map || []),
    [stats?.mood_map]
  );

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
        <Badge tone="teal" className="inline-flex items-center gap-1.5">
          <Lock className="w-3 h-3" />
          <span>Private to you</span>
        </Badge>
      </div>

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
        </>
      )}
    </div>
  );
};
