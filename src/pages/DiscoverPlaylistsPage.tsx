import React, { useCallback, useEffect, useState } from 'react';
import { Compass, Heart, ListMusic, Sparkles } from 'lucide-react';
import { publicPlaylistsApi, PublicPlaylistSummary } from '../lib/api';
import { GlassCard, EmptyState } from '../components/ui';

const MOOD_FILTERS = ['All', 'happy', 'calm', 'sad', 'energetic', 'stressed'];
const REGION_FILTERS = ['All', 'Pakistan', 'South Asia', 'Global', 'Devotional'];

interface DiscoverPlaylistsPageProps {
  onOpenPublicPlaylist: (slug: string) => void;
}

export const DiscoverPlaylistsPage: React.FC<DiscoverPlaylistsPageProps> = ({
  onOpenPublicPlaylist,
}) => {
  const [mood, setMood] = useState('All');
  const [region, setRegion] = useState('All');
  const [playlists, setPlaylists] = useState<PublicPlaylistSummary[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await publicPlaylistsApi.discover({ mood, region, limit: 24 });
      setPlaylists(res.playlists || []);
    } catch {
      setPlaylists([]);
    } finally {
      setLoading(false);
    }
  }, [mood, region]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-white flex items-center gap-2.5">
          <Compass className="w-7 h-7 text-teal-400" />
          Community Discover
        </h1>
        <p className="text-sm text-zinc-400 mt-1">
          Explore public mood playlists curated safely by adult listeners across MoodTide.
        </p>
      </div>

      {/* Filters */}
      <GlassCard className="p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-zinc-400 mr-1">Mood:</span>
          {MOOD_FILTERS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMood(m)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold capitalize border transition ${
                mood === m
                  ? 'bg-teal-500 text-zinc-950 border-teal-400'
                  : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-700'
              }`}
            >
              {m}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-zinc-400 mr-1">Region:</span>
          {REGION_FILTERS.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRegion(r)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                region === r
                  ? 'bg-amber-400 text-zinc-950 border-amber-300'
                  : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-700'
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      </GlassCard>

      {loading ? (
        <GlassCard className="p-8 text-center text-sm text-zinc-400">Loading community playlists...</GlassCard>
      ) : playlists.length === 0 ? (
        <EmptyState
          icon={Compass}
          title="No public playlists match these filters"
          body="Try clearing the mood or region filter, or publish your own playlist from My Playlists."
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {playlists.map((p) => (
            <button
              key={p.playlist_id}
              type="button"
              onClick={() => onOpenPublicPlaylist(p.slug)}
              className="text-left group"
            >
              <GlassCard className="p-5 h-full flex flex-col justify-between gap-4 hover:border-teal-400/50 transition">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-teal-500/25 via-indigo-500/20 to-amber-500/20 border border-zinc-800 flex items-center justify-center shrink-0">
                      <ListMusic className="w-6 h-6 text-teal-300" />
                    </div>
                    {p.target_mood && (
                      <span className="text-[11px] capitalize px-2.5 py-0.5 rounded-full bg-zinc-800 text-zinc-300">
                        {p.target_mood}
                      </span>
                    )}
                  </div>

                  <div>
                    <h2 className="text-base font-bold text-white group-hover:text-teal-300 transition truncate">
                      {p.name}
                    </h2>
                    {p.description && (
                      <p className="text-xs text-zinc-400 mt-1 line-clamp-2">{p.description}</p>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs text-zinc-400 pt-2 border-t border-zinc-800/70">
                  <span className="truncate font-mono text-teal-300">
                    {p.author_handle ? `@${p.author_handle}` : p.author_name}
                  </span>
                  <span className="flex items-center gap-3 shrink-0">
                    <span className="inline-flex items-center gap-1">
                      <Sparkles className="w-3.5 h-3.5 text-zinc-500" />
                      {p.song_count}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Heart className="w-3.5 h-3.5 text-rose-400" />
                      {p.like_count}
                    </span>
                  </span>
                </div>
              </GlassCard>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
