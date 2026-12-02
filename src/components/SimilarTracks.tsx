import React, { useEffect, useState } from 'react';
import { Play, Music2, Sparkles } from 'lucide-react';
import { catalogApi } from '../lib/api';
import { useApp } from '../context/AppContext';
import { track } from '../lib/events';
import { Skeleton } from './ui';

/** "More like this" similar tracks strip for the currently playing song (task B18). */
export const SimilarTracks: React.FC = () => {
  const { currentSong, playSong } = useApp();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!currentSong?.song_id) {
      setItems([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    catalogApi
      .similar(currentSong.song_id, 5)
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res) ? res : res?.similar ?? res?.songs ?? [];
        setItems(list.slice(0, 5));
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentSong?.song_id]);

  if (!currentSong) return null;

  return (
    <section className="rounded-2xl bg-zinc-900/50 border border-zinc-800/80 p-5 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-teal-400" />
          <h3 className="text-sm font-semibold text-zinc-100">
            More like <span className="text-teal-300" dir="auto">{currentSong.title}</span>
          </h3>
        </div>
        <span className="text-[11px] text-zinc-500">Similar tracks</span>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <p className="text-xs text-zinc-500">No similar tracks found for this song yet.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {items.map((song) => (
            <button
              key={song.song_id}
              type="button"
              onClick={() => {
                track('play_start', {
                  song_id: song.song_id,
                  context: { from: 'similar', after: currentSong.song_id },
                });
                playSong(song, 'similar', null);
              }}
              className="flex items-center gap-2.5 p-2.5 rounded-xl bg-zinc-950/70 border border-zinc-800 hover:border-teal-500/50 text-left transition group"
            >
              <div className="relative w-10 h-10 rounded-lg overflow-hidden bg-zinc-800 shrink-0">
                {song.cover_url ? (
                  <img src={song.cover_url} alt="" className="w-full h-full object-cover" />
                ) : (
                  <Music2 className="w-4 h-4 text-zinc-500 absolute inset-0 m-auto" />
                )}
                <span className="absolute inset-0 flex items-center justify-center bg-black/55 opacity-0 group-hover:opacity-100 transition-opacity">
                  <Play className="w-4 h-4 text-white fill-current" />
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-zinc-100 truncate" dir="auto">{song.title}</p>
                <p className="text-[11px] text-zinc-400 truncate" dir="auto">{song.artist || 'Unknown'}</p>
              </div>
            </button>
          ))}
        </div>
      )}
    </section>
  );
};
