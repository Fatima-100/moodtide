import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Heart, Play, Pause, Volume2, VolumeX, Music2, Compass, ExternalLink } from 'lucide-react';
import { feedApi } from '../lib/api';
import { useApp } from '../context/AppContext';
import { track } from '../lib/events';
import { Badge, Button, Skeleton } from '../components/ui';

/** Vertical scroll-snap short-clip discovery feed (task B30). Uses ONE shared HTMLAudioElement. */
export const ClipsFeedPage: React.FC = () => {
  const { isAuthenticated, playSong, pauseSong, rateSong, addToast } = useApp();
  const [clips, setClips] = useState<any[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [activeIdx, setActiveIdx] = useState<number>(0);
  const [isPlayingClip, setIsPlayingClip] = useState(false);
  const [muted, setMuted] = useState(false);
  const [progress, setProgress] = useState(0);
  const [liked, setLiked] = useState<Record<string, boolean>>({});

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const cardRefs = useRef<Array<HTMLDivElement | null>>([]);
  const seenRef = useRef<Set<string>>(new Set());

  const loadPage = useCallback(async (nextCursor: string | null) => {
    try {
      const res = await feedApi.clips({ limit: 10, cursor: nextCursor });
      const incoming = (res.clips || []).filter((c) => !seenRef.current.has(c.song_id));
      incoming.forEach((c) => seenRef.current.add(c.song_id));
      setClips((prev) => (nextCursor ? [...prev, ...incoming] : incoming));
      setCursor(res.next_cursor || null);
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not load clips', message: e.message });
    }
  }, [addToast]);

  useEffect(() => {
    if (!isAuthenticated) return;
    seenRef.current.clear();
    setLoading(true);
    loadPage(null).finally(() => setLoading(false));
  }, [isAuthenticated, loadPage]);

  // Stop the global player when entering the clip feed and clean up shared audio on leave
  useEffect(() => {
    pauseSong();
    const audio = new Audio();
    audio.preload = 'auto';
    audioRef.current = audio;
    return () => {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      audioRef.current = null;
    };
  }, []);

  // IntersectionObserver (threshold 0.7) picks which clip is on screen
  useEffect(() => {
    if (!clips.length || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.7) {
            const idx = Number((entry.target as HTMLElement).dataset.idx);
            if (!Number.isNaN(idx)) setActiveIdx(idx);
          }
        }
      },
      { threshold: 0.7 },
    );
    cardRefs.current.forEach((el) => el && obs.observe(el));
    return () => obs.disconnect();
  }, [clips.length]);

  // Load next page when near the bottom
  useEffect(() => {
    if (cursor && !loadingMore && activeIdx >= clips.length - 3) {
      setLoadingMore(true);
      loadPage(cursor).finally(() => setLoadingMore(false));
    }
  }, [activeIdx, clips.length, cursor, loadingMore, loadPage]);

  // Play active clip from clip_start_sec and stop at clip_start_sec + clip_len_sec
  useEffect(() => {
    const audio = audioRef.current;
    const clip = clips[activeIdx];
    if (!audio || !clip?.audio_url) return;

    track('impression', { song_id: clip.song_id, position: activeIdx, context: { screen: 'feed' } });

    const start = Number(clip.clip_start_sec || 0);
    const len = Number(clip.clip_len_sec || 30);
    const end = start + len;

    audio.pause();
    audio.muted = muted;
    audio.src = clip.audio_url;
    setProgress(0);

    const onLoaded = () => {
      audio.currentTime = start;
      audio.play().then(() => setIsPlayingClip(true)).catch(() => setIsPlayingClip(false));
    };
    const onTime = () => {
      const elapsed = Math.max(0, audio.currentTime - start);
      setProgress(Math.min(100, Math.round((elapsed / len) * 100)));
      if (audio.currentTime >= end) {
        audio.pause();
        setIsPlayingClip(false);
        track('play_end', { song_id: clip.song_id, value: len, context: { screen: 'feed' } });
      }
    };

    audio.addEventListener('loadedmetadata', onLoaded);
    audio.addEventListener('timeupdate', onTime);
    audio.load();

    return () => {
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('timeupdate', onTime);
    };
  }, [activeIdx, clips]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted;
  }, [muted]);

  const toggleClipPlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio.play().then(() => setIsPlayingClip(true)).catch(() => {});
    } else {
      audio.pause();
      setIsPlayingClip(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-20 text-center">
        <h2 className="text-2xl font-bold text-white">Sign in to browse short clips</h2>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="max-w-md mx-auto px-6 py-10 space-y-4">
        <Skeleton className="h-[520px] w-full" />
      </div>
    );
  }

  if (clips.length === 0) {
    return (
      <div className="max-w-md mx-auto px-6 py-20 text-center space-y-3">
        <h2 className="text-xl font-bold text-white">No audio clips available right now</h2>
        <p className="text-xs text-zinc-400">Clips play Jamendo, Audius, and approved creator audio tracks.</p>
      </div>
    );
  }

  return (
    <div className="max-w-lg mx-auto px-4 py-4">
      <div className="h-[calc(100vh-11rem)] overflow-y-auto snap-y snap-mandatory space-y-4 pr-1">
        {clips.map((clip, idx) => {
          const isActive = idx === activeIdx;
          const isLiked = !!liked[clip.song_id];
          return (
            <div
              key={clip.song_id}
              data-idx={idx}
              ref={(el) => { cardRefs.current[idx] = el; }}
              className="snap-start h-full min-h-[480px] rounded-3xl border border-zinc-800 bg-gradient-to-b from-zinc-900 to-zinc-950 p-6 flex flex-col justify-between relative overflow-hidden"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge tone="teal">{clip.source}</Badge>
                  {clip.is_exploration && (
                    <Badge tone="amber">
                      <Compass className="w-3 h-3 mr-1" /> Discovery
                    </Badge>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  aria-label={muted ? 'Unmute clip' : 'Mute clip'}
                  className="p-2 rounded-full bg-zinc-900/90 border border-zinc-700 text-zinc-200 hover:border-teal-400"
                >
                  {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
              </div>

              {/* Artwork + Play/Pause overlay */}
              <div className="flex flex-col items-center justify-center my-4">
                <button
                  type="button"
                  onClick={toggleClipPlay}
                  aria-label={isActive && isPlayingClip ? 'Pause clip' : 'Play clip'}
                  className="relative w-56 h-56 rounded-3xl overflow-hidden bg-zinc-800 border border-zinc-700/80 shadow-2xl group"
                >
                  {clip.cover_url ? (
                    <img src={clip.cover_url} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <Music2 className="w-16 h-16 text-zinc-600 absolute inset-0 m-auto" />
                  )}
                  <span className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-90 group-hover:bg-black/55 transition">
                    {isActive && isPlayingClip ? (
                      <Pause className="w-10 h-10 text-white fill-current" />
                    ) : (
                      <Play className="w-10 h-10 text-white fill-current ml-1" />
                    )}
                  </span>
                </button>
              </div>

              {/* Info + Progress + Actions */}
              <div className="space-y-3">
                <div>
                  <h2 className="text-xl font-bold text-white truncate" dir="auto">{clip.title}</h2>
                  <p className="text-sm text-zinc-400 truncate" dir="auto">
                    {clip.artist}{clip.genre ? ` · ${clip.genre}` : ''}
                  </p>
                  {clip.attribution_text && (
                    <p className="text-[11px] text-zinc-500 truncate mt-0.5">
                      {clip.attribution_text}{' '}
                      {clip.source_url && (
                        <a href={clip.source_url} target="_blank" rel="noreferrer" className="text-teal-400 hover:underline inline-flex items-center gap-0.5">
                          Source <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </p>
                  )}
                </div>

                {/* Clip progress bar */}
                <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-teal-400 transition-[width] duration-200"
                    style={{ width: `${isActive ? progress : 0}%` }}
                  />
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setLiked((prev) => ({ ...prev, [clip.song_id]: true }));
                      track('like', { song_id: clip.song_id, value: 1, context: { screen: 'feed' } });
                      void rateSong(clip.song_id, 5, null);
                    }}
                  >
                    <Heart className={`w-4 h-4 ${isLiked ? 'fill-rose-500 text-rose-500' : ''}`} />
                    {isLiked ? 'Liked' : 'Like'}
                  </Button>

                  <Button
                    size="sm"
                    onClick={() => {
                      audioRef.current?.pause();
                      setIsPlayingClip(false);
                      playSong(clip, 'feed', null);
                    }}
                  >
                    <Play className="w-4 h-4 fill-current" /> Play full track
                  </Button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
