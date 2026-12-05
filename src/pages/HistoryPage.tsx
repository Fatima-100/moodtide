import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  History, Search, PauseCircle, Trash2, Play, Pause, Music2, FilterX, Loader2, X, CheckCircle2, PenLine,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { HistoryEntry, catalogApi, historyApi, profileApi } from '../lib/api';
import { Badge, Button, EmptyState, GlassCard, SkeletonCard, UndoToast } from '../components/ui';
import { SongNoteModal } from '../components/SongNoteModal';
import { SOURCE_CONTEXT_LABELS, formatListenedDuration, groupHistoryByDay } from '../lib/historyUtils';
import { openArtistPage } from '../lib/creator';
import { COPY } from '../copy';

const MOODS = ['all', 'happy', 'calm', 'sad', 'energetic', 'stressed'] as const;
const SOURCES = ['all', 'suggestion', 'search', 'playlist', 'shelf', 'autoplay', 'share'] as const;

export const HistoryPage: React.FC = () => {
  const { isAuthenticated, playSong, currentSong, isPlaying, pauseSong, resumeSong, addToast } = useApp();

  const [items, setItems] = useState<HistoryEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [paused, setPaused] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [genres, setGenres] = useState<Array<{ genre_id: string; name: string }>>([]);

  // Filters
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [mood, setMood] = useState<string>('all');
  const [source, setSource] = useState<string>('all');
  const [genre, setGenre] = useState<string>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  // Clear-all & Undo-delete state
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ entry: HistoryEntry; index: number } | null>(null);
  const [noteTarget, setNoteTarget] = useState<HistoryEntry | null>(null);
  const deleteTimerRef = useRef<number | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => setQ(qInput.trim()), 280);
    return () => window.clearTimeout(id);
  }, [qInput]);

  useEffect(() => {
    catalogApi.genres('music').then(setGenres).catch(() => setGenres([]));
  }, []);

  const commitPendingDelete = useCallback((target: { entry: HistoryEntry; index: number } | null) => {
    if (!target) return;
    if (deleteTimerRef.current !== null) {
      window.clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = null;
    }
    void historyApi.remove(target.entry.history_id).catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      if (deleteTimerRef.current !== null) {
        window.clearTimeout(deleteTimerRef.current);
      }
    };
  }, []);

  const loadFirstPage = useCallback(async () => {
    if (!isAuthenticated) {
      setLoading(false);
      setItems([]);
      return;
    }
    setLoading(true);
    try {
      const res = await historyApi.list({ q, mood, source, genre, from, to, limit: 30 });
      setItems(Array.isArray(res?.items) ? res.items : []);
      setNextCursor(res?.next_cursor ?? null);
      setHasMore(Boolean(res?.has_more));
      setPaused(Boolean(res?.history_paused));
    } catch {
      addToast({ type: 'error', title: 'Could not load history', message: COPY.errors.friendlyLoad });
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, q, mood, source, genre, from, to, addToast]);

  useEffect(() => {
    void loadFirstPage();
  }, [loadFirstPage]);

  const loadMore = useCallback(async () => {
    if (!hasMore || loadingMore || loading || !nextCursor) return;
    setLoadingMore(true);
    try {
      const res = await historyApi.list({ cursor: nextCursor, q, mood, source, genre, from, to, limit: 30 });
      const incoming = Array.isArray(res?.items) ? res.items : [];
      setItems((prev) => [...prev, ...incoming.filter((r) => !prev.some((p) => p.history_id === r.history_id))]);
      setNextCursor(res?.next_cursor ?? null);
      setHasMore(Boolean(res?.has_more));
    } catch {
      addToast({ type: 'error', title: 'Could not load more', message: COPY.errors.friendlyLoad });
    } finally {
      setLoadingMore(false);
    }
  }, [hasMore, loadingMore, loading, nextCursor, q, mood, source, genre, from, to, addToast]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || loading || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { rootMargin: '220px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasMore, loading, loadMore]);

  const togglePauseHistory = async () => {
    const next = !paused;
    setPaused(next);
    try {
      await profileApi.update({ history_paused: next });
      addToast({
        type: next ? 'info' : 'success',
        title: next ? 'Listening history paused' : 'Listening history resumed',
        message: next ? 'New plays will not be saved while paused.' : 'Plays will be recorded again.',
      });
    } catch {
      setPaused(!next);
      addToast({ type: 'error', title: 'Could not update setting', message: COPY.errors.friendlySave });
    }
  };

  const handleSoftDelete = (entry: HistoryEntry) => {
    // Finalize any earlier pending delete immediately before queuing a new one
    if (pendingDelete) {
      commitPendingDelete(pendingDelete);
    }
    const index = items.findIndex((i) => i.history_id === entry.history_id);
    if (index < 0) return;
    setItems((prev) => prev.filter((i) => i.history_id !== entry.history_id));
    const pending = { entry, index };
    setPendingDelete(pending);
    deleteTimerRef.current = window.setTimeout(() => {
      void historyApi.remove(entry.history_id).catch(() => {});
      setPendingDelete(null);
      deleteTimerRef.current = null;
    }, 5000);
  };

  const handleUndoDelete = () => {
    if (!pendingDelete) return;
    if (deleteTimerRef.current !== null) {
      window.clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = null;
    }
    const { entry, index } = pendingDelete;
    setPendingDelete(null);
    setItems((prev) => {
      if (prev.some((x) => x.history_id === entry.history_id)) return prev;
      const copy = [...prev];
      copy.splice(Math.min(index, copy.length), 0, entry);
      return copy;
    });
  };

  const handleClearAll = async () => {
    setClearing(true);
    try {
      await historyApi.clearAll();
      setItems([]);
      setNextCursor(null);
      setHasMore(false);
      setClearModalOpen(false);
      addToast({ type: 'info', title: 'History cleared', message: 'All listening history entries have been removed.' });
    } catch {
      addToast({ type: 'error', title: 'Could not clear history', message: COPY.errors.friendlySave });
    } finally {
      setClearing(false);
    }
  };

  const grouped = useMemo(() => groupHistoryByDay(items), [items]);
  const hasFilters = Boolean(q || mood !== 'all' || source !== 'all' || genre !== 'all' || from || to);

  const resetFilters = () => {
    setQInput('');
    setQ('');
    setMood('all');
    setSource('all');
    setGenre('all');
    setFrom('');
    setTo('');
  };

  if (!isAuthenticated) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12">
        <EmptyState
          icon={History}
          title="Sign in to view your Listening History"
          body="Your listening timeline is private to you — pause or clear it anytime."
        />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6 pb-28">
      {/* Header + Pause Switch + Clear All */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2">
            <History className="w-6 h-6 text-teal-400" />
            <span>Listening History</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Only you can see what you played. Pause recording or remove individual tracks anytime.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant={paused ? 'primary' : 'secondary'}
            size="sm"
            aria-pressed={paused}
            onClick={() => void togglePauseHistory()}
          >
            <PauseCircle className="w-4 h-4" />
            <span>{paused ? 'History paused' : 'Pause listening history'}</span>
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={items.length === 0 && !loading}
            onClick={() => setClearModalOpen(true)}
          >
            <Trash2 className="w-4 h-4" />
            <span>Clear all</span>
          </Button>
        </div>
      </div>

      {paused && (
        <GlassCard className="p-3.5 border-amber-400/30 bg-amber-500/10 flex items-center justify-between gap-3">
          <p className="text-xs text-amber-200">
            Listening history is currently paused — new songs you play will not be added here.
          </p>
          <Button type="button" size="sm" variant="secondary" onClick={() => void togglePauseHistory()}>
            Resume
          </Button>
        </GlassCard>
      )}

      {/* Filter Bar */}
      <GlassCard className="p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative sm:col-span-2">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              placeholder="Search song or artist"
              aria-label="Search listening history"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950/70 pl-9 pr-8 py-2 text-sm text-zinc-100 outline-none focus:border-teal-400"
            />
            {qInput && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => { setQInput(''); setQ(''); }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <select
            value={mood}
            onChange={(e) => setMood(e.target.value)}
            aria-label="Filter by mood"
            className="rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-sm text-zinc-200 outline-none focus:border-teal-400"
          >
            {MOODS.map((m) => (
              <option key={m} value={m}>
                {m === 'all' ? 'All moods' : m.charAt(0).toUpperCase() + m.slice(1)}
              </option>
            ))}
          </select>

          <select
            value={source}
            onChange={(e) => setSource(e.target.value)}
            aria-label="Filter by source"
            className="rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-sm text-zinc-200 outline-none focus:border-teal-400"
          >
            {SOURCES.map((s) => (
              <option key={s} value={s}>
                {s === 'all' ? 'All sources' : SOURCE_CONTEXT_LABELS[s] || s}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={genre}
            onChange={(e) => setGenre(e.target.value)}
            aria-label="Filter by genre"
            className="rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-1.5 text-xs text-zinc-200 outline-none focus:border-teal-400"
          >
            <option value="all">All genres</option>
            {genres.map((g) => (
              <option key={g.genre_id} value={g.genre_id}>{g.name}</option>
            ))}
          </select>

          <label className="flex items-center gap-1.5 text-xs text-zinc-400">
            <span>From</span>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-1 text-xs text-zinc-200 outline-none focus:border-teal-400"
            />
          </label>

          <label className="flex items-center gap-1.5 text-xs text-zinc-400">
            <span>To</span>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-1 text-xs text-zinc-200 outline-none focus:border-teal-400"
            />
          </label>

          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 text-xs text-teal-400 hover:underline ml-auto"
            >
              <FilterX className="w-3.5 h-3.5" /> Reset filters
            </button>
          )}
        </div>
      </GlassCard>

      {/* Timeline */}
      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)}
        </div>
      ) : grouped.length === 0 ? (
        <EmptyState
          icon={Music2}
          title={hasFilters ? 'No history entries match these filters' : COPY.emptyStates.noHistoryTitle}
          body={hasFilters ? 'Try clearing a filter or broadening your search.' : COPY.emptyStates.noHistoryBody}
          actionLabel={hasFilters ? 'Reset filters' : undefined}
          onAction={hasFilters ? resetFilters : undefined}
        />
      ) : (
        <div className="space-y-6">
          {grouped.map((group) => (
            <section key={group.key} className="space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 px-1">
                {group.label}
              </h2>
              <div className="space-y-2">
                {group.items.map((entry) => {
                  const playingThis = currentSong?.song_id === entry.song_id && isPlaying;
                  const timeStr = new Date(entry.played_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                  const sourceLabel = SOURCE_CONTEXT_LABELS[entry.source_context] || SOURCE_CONTEXT_LABELS[entry.source] || entry.source_context || 'Music';
                  return (
                    <GlassCard
                      key={entry.history_id}
                      className="p-3 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="text-[11px] font-mono text-zinc-500 w-12 shrink-0">{timeStr}</span>

                        <button
                          type="button"
                          onClick={() => {
                            if (currentSong?.song_id === entry.song_id) {
                              isPlaying ? pauseSong() : resumeSong();
                            } else {
                              playSong(entry, entry.source_context || entry.source || 'history', null);
                            }
                          }}
                          aria-label={playingThis ? `Pause ${entry.title}` : `Play ${entry.title}`}
                          className="relative w-11 h-11 rounded-lg overflow-hidden bg-zinc-800 shrink-0 group"
                        >
                          {entry.cover_url ? (
                            <img src={entry.cover_url} alt="" className="w-full h-full object-cover" loading="lazy" />
                          ) : (
                            <Music2 className="w-4 h-4 text-zinc-500 absolute inset-0 m-auto" />
                          )}
                          <span
                            className={`absolute inset-0 flex items-center justify-center bg-black/55 transition-opacity ${
                              playingThis ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                            }`}
                          >
                            {playingThis ? <Pause className="w-4 h-4 text-white" /> : <Play className="w-4 h-4 text-white" />}
                          </span>
                        </button>

                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white truncate" dir="auto">{entry.title}</p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-400">
                            <button
                              type="button"
                              onClick={() => openArtistPage({ artistId: entry.artist_id || undefined, artistName: entry.artist })}
                              className="hover:text-teal-300 hover:underline truncate max-w-[160px]"
                              dir="auto"
                            >
                              {entry.artist}
                            </button>
                            <span className="text-zinc-600">·</span>
                            <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
                              {formatListenedDuration(entry.listened_sec)}
                              {entry.completed && <CheckCircle2 className="w-3 h-3 text-teal-400" />}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {entry.mood_at_play && (
                          <Badge tone="teal" className="hidden sm:inline-flex">{entry.mood_at_play}</Badge>
                        )}
                        <Badge tone="neutral" className="hidden md:inline-flex">{sourceLabel}</Badge>
                        <button
                          type="button"
                          onClick={() => setNoteTarget(entry)}
                          aria-label={`Add a note for ${entry.title}`}
                          title="Add a note"
                          className="p-2 rounded-lg text-zinc-400 hover:text-teal-300 hover:bg-zinc-800/80 transition"
                        >
                          <PenLine className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSoftDelete(entry)}
                          aria-label={`Remove ${entry.title} from history`}
                          title="Remove from history"
                          className="p-2 rounded-lg text-zinc-500 hover:text-rose-300 hover:bg-zinc-800/80 transition"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </GlassCard>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      <div ref={sentinelRef} className="h-2" />
      {hasMore && !loading && (
        <div className="text-center">
          <Button variant="secondary" size="sm" onClick={() => void loadMore()} disabled={loadingMore}>
            {loadingMore ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading…
              </>
            ) : (
              'Load more history'
            )}
          </Button>
        </div>
      )}

      {/* Clear all modal */}
      {clearModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Clear all listening history"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setClearModalOpen(false)}
        >
          <GlassCard className="w-full max-w-md p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-white">Clear all listening history?</h3>
            <p className="text-xs text-zinc-300">
              This permanently removes your listening timeline entries from MoodTide. This cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => setClearModalOpen(false)}>
                Cancel
              </Button>
              <Button type="button" variant="danger" size="sm" disabled={clearing} onClick={() => void handleClearAll()}>
                {clearing ? 'Clearing…' : 'Clear history'}
              </Button>
            </div>
          </GlassCard>
        </div>
      )}

      <UndoToast
        open={Boolean(pendingDelete)}
        message={pendingDelete ? `Removed "${pendingDelete.entry.title}"` : ''}
        onUndo={handleUndoDelete}
        onDismiss={() => {
          setPendingDelete(null);
        }}
      />

      <SongNoteModal
        open={Boolean(noteTarget)}
        song={noteTarget ? { song_id: noteTarget.song_id, title: noteTarget.title, artist: noteTarget.artist } : null}
        defaultMood={noteTarget?.mood_at_play || undefined}
        onClose={() => setNoteTarget(null)}
      />
    </div>
  );
};
