// Phase 3 Tasks B106, B107, B108, B109, B110, B111:
// Browse page showing 4 personalised shelves above an endless "For You" feed,
// 70% scroll trigger, zero repeats per session, pull-to-refresh + button,
// opt-in scroll_past/dwell/tap tracking, and remembered "Show everything" toggle.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  BrowseShelf,
  BrowseShelfItem,
  FeedItem,
  browseApi,
  catalogApi,
  feedbackApi,
  feedApi,
  habitsApi,
  languageProfileApi,
} from '../lib/api';
import { track } from '../lib/events';
import { openArtistPage } from '../lib/creator';
import { PromptPlaylistBar } from '../components/PromptPlaylistBar';
import { AddToPlaylistButton } from '../components/AddToPlaylistButton';
import { CoverArt } from '../components/CoverArt';
import { ReasonChip, SkeletonCard } from '../components/ui';
import {
  Search,
  Play,
  Pause,
  X,
  Music2,
  Loader2,
  ThumbsUp,
  ThumbsDown,
  Sparkles,
  RefreshCw,
  Globe,
  ArrowDown,
  Mic2,
  Tag,
  Calendar,
} from 'lucide-react';

export const BrowsePage: React.FC = () => {
  const {
    playSong,
    currentSong,
    isPlaying,
    pauseSong,
    resumeSong,
    currentMood,
    isAuthenticated,
    addToast,
  } = useApp();

  // B106: 4 shelves above the For You feed
  const [shelves, setShelves] = useState<BrowseShelf[]>([]);
  const [shelvesLoading, setShelvesLoading] = useState(false);
  const [boostedIds, setBoostedIds] = useState<Set<string>>(() => new Set());
  const [feedbackBusy, setFeedbackBusy] = useState<string | null>(null);

  // B107: Endless "For You" feed with zero repeats per session
  const [feedItems, setFeedItems] = useState<FeedItem[]>([]);
  const [feedCursor, setFeedCursor] = useState<string | null>(null);
  const [feedHasMore, setFeedHasMore] = useState(false);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedLoadingMore, setFeedLoadingMore] = useState(false);
  const shownIdsRef = useRef<Set<string>>(new Set());
  const triggerSentinelRef = useRef<HTMLDivElement | null>(null);

  // B108: Touch pull-to-refresh state
  const touchStartYRef = useRef<number | null>(null);
  const [pullDistance, setPullDistance] = useState(0);

  // B109: Opt-in habit tracking (scroll_past > 1s without tap, dwell, tap)
  const [habitsEnabled, setHabitsEnabled] = useState(false);
  const visibleSinceRef = useRef<Map<string, number>>(new Map());
  const tappedIdsRef = useRef<Set<string>>(new Set());
  const scrollLoggedRef = useRef<Set<string>>(new Set());

  // B111: "Show everything" language hold-back switch
  const [showEverything, setShowEverything] = useState(false);
  const [toggleBusy, setToggleBusy] = useState(false);

  // Singer-wise, Category-wise & New/Old Release Date selection (50% related / 50% different mix)
  const [artistsList, setArtistsList] = useState<Array<{ artist_id: string; name: string; song_count?: number }>>([]);
  const [genresList, setGenresList] = useState<Array<{ genre_id: string; name: string }>>([]);
  const [selectedArtistId, setSelectedArtistId] = useState<string | null>(null);
  const [selectedGenreId, setSelectedGenreId] = useState<string | null>(null);
  const [selectedEra, setSelectedEra] = useState<'all' | 'new' | 'old'>('all');
  const hasActiveFilter = Boolean(selectedArtistId || selectedGenreId || selectedEra !== 'all');

  // Optional search mode (when user types a query)
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);

  const loadShelves = useCallback(async () => {
    if (!isAuthenticated) {
      setShelves([]);
      return;
    }
    setShelvesLoading(true);
    try {
      const res = await browseApi.shelves();
      setShelves(Array.isArray(res?.shelves) ? res.shelves.slice(0, 4) : []);
    } catch {
      setShelves([]);
    } finally {
      setShelvesLoading(false);
    }
  }, [isAuthenticated]);

  const loadFeedPage = useCallback(
    async ({ reset = false, cursor = null }: { reset?: boolean; cursor?: string | null } = {}) => {
      if (!isAuthenticated) {
        setFeedItems([]);
        setFeedHasMore(false);
        return;
      }
      if (reset) {
        setFeedLoading(true);
        shownIdsRef.current = new Set();
        tappedIdsRef.current = new Set();
        scrollLoggedRef.current = new Set();
      } else {
        setFeedLoadingMore(true);
      }

      try {
        const res = await feedApi.getPage({
          limit: 20,
          refresh: reset,
          cursor: reset ? null : cursor,
          artistId: selectedArtistId,
          genreId: selectedGenreId,
          era: selectedEra,
        });
        const fresh = (res.items || []).filter((item) => {
          if (!item?.song_id || shownIdsRef.current.has(item.song_id)) return false;
          shownIdsRef.current.add(item.song_id);
          return true;
        });
        setFeedItems((prev) => (reset ? fresh : [...prev, ...fresh]));
        setFeedCursor(res.next_cursor ?? null);
        setFeedHasMore(Boolean(res.has_more && res.next_cursor));
      } catch {
        if (reset) setFeedItems([]);
        setFeedHasMore(false);
      } finally {
        setFeedLoading(false);
        setFeedLoadingMore(false);
      }
    },
    [isAuthenticated, selectedArtistId, selectedGenreId, selectedEra]
  );

  // Load Singers & Categories lists once for filter chips
  useEffect(() => {
    Promise.all([
      catalogApi.artists().catch(() => []),
      catalogApi.genres().catch(() => []),
    ]).then(([arts, gens]) => {
      if (Array.isArray(arts)) setArtistsList(arts.slice(0, 28));
      if (Array.isArray(gens)) setGenresList(gens);
    });
  }, []);

  // Initial load: shelves, endless feed, language profile, and habit consent flag
  useEffect(() => {
    void loadShelves();
    void loadFeedPage({ reset: true });
    if (!isAuthenticated) return;
    languageProfileApi
      .get()
      .then((lp) => setShowEverything(Boolean(lp.show_everything)))
      .catch(() => {});
    habitsApi
      .get()
      .then((h) => setHabitsEnabled(Boolean(h.habit_learning_enabled)))
      .catch(() => {});
  }, [isAuthenticated, currentMood, loadShelves, loadFeedPage]);

  // B110: Re-fetch shelves right after a play ends
  useEffect(() => {
    const onPlayEnded = () => {
      void loadShelves();
    };
    window.addEventListener('moodtide:play-ended', onPlayEnded);
    return () => window.removeEventListener('moodtide:play-ended', onPlayEnded);
  }, [loadShelves]);

  // B107: 70% scroll trigger for next page
  useEffect(() => {
    const el = triggerSentinelRef.current;
    if (!el || !feedHasMore || feedLoading || feedLoadingMore || searchQuery.trim()) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && feedCursor) {
          void loadFeedPage({ reset: false, cursor: feedCursor });
        }
      },
      { rootMargin: '120px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [feedHasMore, feedLoading, feedLoadingMore, feedCursor, searchQuery, loadFeedPage]);

  // B109: Observe feed cards for >1s scroll_past & dwell tracking ONLY when habitsEnabled
  useEffect(() => {
    if (!habitsEnabled || !feedItems.length || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        const now = Date.now();
        for (const entry of entries) {
          const songId = (entry.target as HTMLElement).dataset.feedSongId;
          if (!songId) continue;
          if (entry.isIntersecting) {
            if (!visibleSinceRef.current.has(songId)) {
              visibleSinceRef.current.set(songId, now);
            }
          } else {
            const entered = visibleSinceRef.current.get(songId);
            if (entered != null) {
              visibleSinceRef.current.delete(songId);
              const dwellMs = now - entered;
              if (dwellMs >= 1000 && !tappedIdsRef.current.has(songId) && !scrollLoggedRef.current.has(songId)) {
                scrollLoggedRef.current.add(songId);
                track('scroll_past', { song_id: songId, value: Number((dwellMs / 1000).toFixed(1)) });
                track('dwell', { song_id: songId, value: Number((dwellMs / 1000).toFixed(1)) });
              }
            }
          }
        }
      },
      { threshold: 0.6 }
    );

    const nodes = document.querySelectorAll<HTMLElement>('[data-feed-song-id]');
    nodes.forEach((n) => obs.observe(n));
    return () => obs.disconnect();
  }, [habitsEnabled, feedItems]);

  // Search handler (debounced)
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    const id = window.setTimeout(async () => {
      setSearching(true);
      try {
        if (habitsEnabled) {
          track('search', { context: { query: q.slice(0, 80) } });
        }
        const rows = await catalogApi.songs({ q, limit: 30 });
        setSearchResults(Array.isArray(rows) ? rows : []);
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 280);
    return () => clearTimeout(id);
  }, [searchQuery, habitsEnabled]);

  const handleToggleShowEverything = async () => {
    if (toggleBusy) return;
    const next = !showEverything;
    setToggleBusy(true);
    try {
      await languageProfileApi.setShowEverything(next);
      setShowEverything(next);
      addToast({
        type: 'info',
        title: next ? 'Showing everything' : 'Local language focus',
        message: next
          ? 'International English songs are now shown at full weight.'
          : 'Prioritising your local listening languages.',
      });
      await Promise.all([loadShelves(), loadFeedPage({ reset: true })]);
    } catch {
      addToast({ type: 'error', title: 'Update failed', message: 'Could not save language setting.' });
    } finally {
      setToggleBusy(false);
    }
  };

  const handleRefreshAll = async () => {
    await Promise.all([loadShelves(), loadFeedPage({ reset: true })]);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (window.scrollY <= 2 && e.touches[0]) {
      touchStartYRef.current = e.touches[0].clientY;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStartYRef.current == null || !e.touches[0]) return;
    const delta = e.touches[0].clientY - touchStartYRef.current;
    if (delta > 0 && window.scrollY <= 2) {
      setPullDistance(Math.min(90, delta));
    }
  };

  const handleTouchEnd = () => {
    if (pullDistance >= 65) {
      void handleRefreshAll();
    }
    touchStartYRef.current = null;
    setPullDistance(0);
  };

  const handlePlayFeedCard = (item: FeedItem | BrowseShelfItem | any, source: string) => {
    if (item?.song_id) {
      tappedIdsRef.current.add(item.song_id);
      if (habitsEnabled) {
        track('tap', { song_id: item.song_id, context: { source } });
      }
    }
    const isCurrent = currentSong?.song_id === item.song_id;
    if (isCurrent && isPlaying) {
      pauseSong();
    } else if (isCurrent) {
      resumeSong();
    } else {
      playSong(item, source, null);
    }
  };

  const handleTasteFeedback = async (song: BrowseShelfItem, direction: 'more' | 'less') => {
    setFeedbackBusy(`${song.song_id}:${direction}`);
    try {
      await feedbackApi.taste({ songId: song.song_id, direction });
      if (direction === 'more') {
        setBoostedIds((prev) => new Set(prev).add(song.song_id));
      } else {
        setShelves((prev) =>
          prev.map((sh) => ({ ...sh, items: sh.items.filter((i) => i.song_id !== song.song_id) }))
        );
      }
      addToast({
        type: 'success',
        title: direction === 'more' ? 'More like this' : 'Less like this',
        message: direction === 'more' ? 'We will surface similar tracks.' : 'We will show fewer tracks like this.',
      });
    } finally {
      setFeedbackBusy(null);
    }
  };

  // Index at 70% of loaded feed list (B107)
  const triggerIndex = Math.max(0, Math.floor(feedItems.length * 0.7) - 1);

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="max-w-7xl mx-auto px-4 sm:px-6 py-5 pb-28 space-y-6 overflow-x-clip"
    >
      {/* B108: Pull-to-refresh indicator */}
      {pullDistance > 10 && (
        <div className="flex justify-center">
          <div className="lg-shell rounded-full px-4 py-1.5 text-xs font-semibold text-white inline-flex items-center gap-2">
            <ArrowDown className={`w-3.5 h-3.5 transition-transform ${pullDistance >= 65 ? 'rotate-180 text-emerald-300' : ''}`} />
            {pullDistance >= 65 ? 'Release to refresh feed' : 'Pull down to refresh'}
          </div>
        </div>
      )}

      {/* Header bar: Search + Show Everything switch (B111) + Refresh (B108) */}
      <div className="lg-shell rounded-[26px] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">Browse &amp; For You</h1>
            <p className="text-xs text-slate-300 mt-0.5">
              4 personalised shelves followed by your endless For You feed.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isAuthenticated && (
              <button
                type="button"
                role="switch"
                aria-checked={showEverything}
                disabled={toggleBusy}
                onClick={handleToggleShowEverything}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-semibold border transition ${
                  showEverything
                    ? 'lg-pill-white border-white'
                    : 'lg-icon-btn text-white'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Show everything</span>
                <span
                  className={`w-7 h-4 rounded-full p-0.5 flex items-center transition ${
                    showEverything ? 'bg-emerald-500 justify-end' : 'bg-white/20 justify-start'
                  }`}
                >
                  <span className="w-3 h-3 rounded-full bg-white shadow" />
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={handleRefreshAll}
              disabled={feedLoading || shelvesLoading}
              className="lg-pill-green inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${feedLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Search bar */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search songs, artists, or moods..."
            aria-label="Search songs or artists"
            className="w-full rounded-full bg-black/30 border border-white/15 ps-10 pe-9 py-2.5 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-sky-300"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute end-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Singer-wise, Category-wise & New/Old Release Date Filters (50% Related / 50% Different) */}
        <div className="space-y-3 pt-2 border-t border-white/10">
          {/* Release Date row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-300 me-1">
                <Calendar className="w-3.5 h-3.5 text-sky-300" /> Release:
              </span>
              {([
                { id: 'all', label: 'All Eras' },
                { id: 'new', label: 'New Releases (2020+)' },
                { id: 'old', label: 'Classic / Old' },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSelectedEra(opt.id)}
                  className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${
                    selectedEra === opt.id ? 'lg-pill-white border-white' : 'lg-icon-btn text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {hasActiveFilter && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-emerald-200 font-semibold">
                  50% Related · 50% Different
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedArtistId(null);
                    setSelectedGenreId(null);
                    setSelectedEra('all');
                  }}
                  className="text-xs font-semibold text-rose-300 hover:underline"
                >
                  Clear filters
                </button>
              </div>
            )}
          </div>

          {/* Category / Genre-wise row */}
          {genresList.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-300 shrink-0 me-1">
                <Tag className="w-3.5 h-3.5 text-amber-300" /> Category:
              </span>
              <button
                type="button"
                onClick={() => setSelectedGenreId(null)}
                className={`px-3 py-1 rounded-full text-xs font-semibold border shrink-0 transition ${
                  selectedGenreId === null ? 'lg-pill-white border-white' : 'lg-icon-btn text-slate-200'
                }`}
              >
                All Categories
              </button>
              {genresList.map((g) => (
                <button
                  key={g.genre_id}
                  type="button"
                  onClick={() => setSelectedGenreId(selectedGenreId === g.genre_id ? null : g.genre_id)}
                  className={`px-3 py-1 rounded-full text-xs font-semibold border shrink-0 transition ${
                    selectedGenreId === g.genre_id ? 'lg-pill-white border-white' : 'lg-icon-btn text-slate-200'
                  }`}
                >
                  {g.name}
                </button>
              ))}
            </div>
          )}

          {/* Singer-wise row */}
          {artistsList.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-300 shrink-0 me-1">
                <Mic2 className="w-3.5 h-3.5 text-teal-300" /> Singer:
              </span>
              <button
                type="button"
                onClick={() => setSelectedArtistId(null)}
                className={`px-3 py-1 rounded-full text-xs font-semibold border shrink-0 transition ${
                  selectedArtistId === null ? 'lg-pill-white border-white' : 'lg-icon-btn text-slate-200'
                }`}
              >
                All Singers
              </button>
              {artistsList.map((a) => (
                <button
                  key={a.artist_id}
                  type="button"
                  onClick={() => setSelectedArtistId(selectedArtistId === a.artist_id ? null : a.artist_id)}
                  className={`px-3 py-1 rounded-full text-xs font-semibold border shrink-0 transition ${
                    selectedArtistId === a.artist_id ? 'lg-pill-white border-white' : 'lg-icon-btn text-slate-200'
                  }`}
                >
                  {a.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Prompt-to-Playlist */}
      <PromptPlaylistBar />

      {/* Search results mode */}
      {searchQuery.trim() ? (
        <section className="lg-shell rounded-[26px] p-4 sm:p-5 space-y-4">
          <h2 className="text-base font-bold text-white">
            Search results for &ldquo;{searchQuery.trim()}&rdquo;
          </h2>
          {searching ? (
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <Loader2 className="w-4 h-4 animate-spin" /> Searching...
            </div>
          ) : searchResults.length === 0 ? (
            <p className="text-xs text-slate-400">No matching tracks found.</p>
          ) : (
            <div className="space-y-2.5">
              {searchResults.map((song) => {
                const playingNow = currentSong?.song_id === song.song_id && isPlaying;
                return (
                  <div key={song.song_id} className="lg-card rounded-2xl p-3 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handlePlayFeedCard(song, 'search')}
                      aria-label={playingNow ? `Pause ${song.title}` : `Play ${song.title}`}
                      className="w-10 h-10 rounded-full lg-pill-green flex items-center justify-center shrink-0"
                    >
                      {playingNow ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ms-0.5" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-white truncate" dir="auto">{song.title}</p>
                      <button
                        type="button"
                        onClick={() => openArtistPage({ artistId: song.artist_id, artistName: song.artist })}
                        className="text-xs text-slate-300 hover:underline truncate block max-w-full text-start"
                        dir="auto"
                      >
                        {song.artist}
                      </button>
                    </div>
                    <AddToPlaylistButton song={song} />
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <>
          {/* B106: 4 Personalised Shelves */}
          <section className="space-y-5" aria-label="Personalised shelves">
            {shelvesLoading && shelves.length === 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <SkeletonCard lines={3} />
                <SkeletonCard lines={3} />
              </div>
            ) : (
              shelves.map((shelf) => (
                <div key={shelf.id} className="lg-shell rounded-[26px] p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-sky-300" />
                      {shelf.title}
                    </h2>
                    <span className="text-[11px] font-mono text-slate-400">{shelf.items.length} tracks</span>
                  </div>

                  <div className="flex gap-3 overflow-x-auto pb-2 no-scrollbar">
                    {shelf.items.slice(0, 10).map((item) => {
                      const playingNow = currentSong?.song_id === item.song_id && isPlaying;
                      return (
                        <div
                          key={`${shelf.id}-${item.song_id}`}
                          className="lg-card rounded-2xl p-3 w-56 sm:w-60 shrink-0 flex flex-col justify-between gap-2.5"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <button
                              type="button"
                              onClick={() => handlePlayFeedCard(item, 'shelf')}
                              aria-label={playingNow ? `Pause ${item.title}` : `Play ${item.title}`}
                              className="w-11 h-11 rounded-xl overflow-hidden bg-slate-900 border border-white/15 shrink-0 relative flex items-center justify-center"
                            >
                              <CoverArt src={item.cover_url} iconClassName="w-4 h-4 text-slate-400" />
                            </button>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-white truncate" dir="auto">{item.title}</p>
                              <button
                                type="button"
                                onClick={() => openArtistPage({ artistId: item.artist_id, artistName: (item as any).artist_name || (item as any).artist })}
                                className="text-[11px] text-slate-300 hover:underline truncate block max-w-full text-start"
                                dir="auto"
                              >
                                {(item as any).artist_name || (item as any).artist}
                              </button>
                            </div>
                          </div>

                          {item.reason && <ReasonChip text={item.reason} />}

                          <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-white/10">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={feedbackBusy === `${item.song_id}:more`}
                                onClick={() => handleTasteFeedback(item, 'more')}
                                aria-label="More like this"
                                className={`p-1.5 rounded-full border text-xs transition ${
                                  boostedIds.has(item.song_id)
                                    ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                                    : 'border-white/15 bg-white/5 text-slate-300 hover:text-white'
                                }`}
                              >
                                <ThumbsUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={feedbackBusy === `${item.song_id}:less`}
                                onClick={() => handleTasteFeedback(item, 'less')}
                                aria-label="Less like this"
                                className="p-1.5 rounded-full border border-white/15 bg-white/5 text-slate-300 hover:text-rose-300 transition"
                              >
                                <ThumbsDown className="w-3 h-3" />
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => handlePlayFeedCard(item, 'shelf')}
                              className="lg-pill-green px-3 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1"
                            >
                              {playingNow ? <Pause className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
                              {playingNow ? 'Pause' : 'Play'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </section>

          {/* B106 + B107: Endless "For You" Feed below the 4 shelves (NO grid) */}
          <section className="lg-shell rounded-[26px] p-4 sm:p-5 space-y-4" aria-label="For you endless feed">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-extrabold text-white">For You Feed</h2>
                <p className="text-xs text-slate-300">
                  Ranked for your mood and language preferences · {feedItems.length} loaded with zero repeats
                </p>
              </div>
              {habitsEnabled && (
                <span className="text-[11px] rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3 py-1 text-emerald-200 font-medium">
                  Learned preferences active
                </span>
              )}
            </div>

            {feedLoading && feedItems.length === 0 ? (
              <div className="space-y-3">
                <SkeletonCard lines={2} />
                <SkeletonCard lines={2} />
                <SkeletonCard lines={2} />
              </div>
            ) : feedItems.length === 0 ? (
              <p className="text-xs text-slate-400">Sign in to see your personalised For You feed.</p>
            ) : (
              <div className="space-y-2.5">
                {feedItems.map((item, idx) => {
                  const playingNow = currentSong?.song_id === item.song_id && isPlaying;
                  const isTriggerRow = idx === triggerIndex;
                  return (
                    <React.Fragment key={item.song_id}>
                      {isTriggerRow && <div ref={triggerSentinelRef} aria-hidden="true" className="h-px" />}
                      <article
                        data-feed-song-id={item.song_id}
                        className={`lg-card rounded-2xl p-3 sm:p-3.5 flex items-center gap-3 ${
                          playingNow ? 'ring-1 ring-emerald-400/70' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handlePlayFeedCard(item, 'feed')}
                          aria-label={playingNow ? `Pause ${item.title}` : `Play ${item.title}`}
                          className="w-11 h-11 rounded-full lg-pill-green flex items-center justify-center shrink-0"
                        >
                          {playingNow ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ms-0.5" />}
                        </button>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 min-w-0 flex-wrap">
                            <h3 className="text-sm font-bold text-white truncate" dir="auto">
                              {item.title}
                            </h3>
                            {item.mix_bucket === 'related' && (
                              <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/35 shrink-0">
                                Related · 50%
                              </span>
                            )}
                            {item.mix_bucket === 'different' && (
                              <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-400/35 shrink-0">
                                Different · 50%
                              </span>
                            )}
                            {item.release_year ? (
                              <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full text-[10px] font-mono bg-white/10 text-slate-200 border border-white/15 shrink-0">
                                {item.release_year}
                              </span>
                            ) : null}
                            {item.language && (
                              <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/10 text-slate-200 border border-white/15 shrink-0 capitalize">
                                {item.language}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-300 truncate mt-0.5">
                            <button
                              type="button"
                              onClick={() => openArtistPage({ artistId: item.artist_id, artistName: item.artist })}
                              className="hover:underline text-start"
                              dir="auto"
                            >
                              {item.artist}
                            </button>
                            {item.genre ? ` · ${item.genre}` : ''}
                            {item.reason ? ` · ${item.reason}` : ''}
                          </p>
                        </div>

                        <AddToPlaylistButton song={item} />
                      </article>
                    </React.Fragment>
                  );
                })}
              </div>
            )}

            {feedLoadingMore && (
              <div className="flex items-center justify-center gap-2 py-3 text-xs text-slate-300">
                <Loader2 className="w-4 h-4 animate-spin text-sky-300" /> Loading next 20 tracks...
              </div>
            )}

            {!feedLoadingMore && feedHasMore && (
              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => void loadFeedPage({ reset: false, cursor: feedCursor })}
                  className="lg-pill-white px-5 py-2 rounded-full text-xs font-bold transition"
                >
                  Load more songs
                </button>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
