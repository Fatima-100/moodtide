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
import { GoalSelector } from '../components/GoalSelector';
import { BrowseCustomizeView, type BrowseSelection } from '../components/BrowseCustomizeView';
import {
  clearBrowseCache,
  consumePendingHeaderSearch,
  getBrowseCache,
  setBrowseCache,
  updateBrowseScroll,
} from '../lib/browseCache';
import { ReasonChip, SkeletonCard } from '../components/ui';
import {
  Search,
  Play,
  Pause,
  X,
  Loader2,
  ThumbsUp,
  ThumbsDown,
  Sparkles,
  RefreshCw,
  Globe,
  ArrowDown,
  SlidersHorizontal,
} from 'lucide-react';

export const BrowsePage: React.FC = () => {
  const {
    playSong,
    currentSong,
    isPlaying,
    pauseSong,
    resumeSong,
    currentMood,
    listeningGoal,
    setListeningGoal,
    isAuthenticated,
    addToast,
  } = useApp();

  const initialCacheRef = useRef(getBrowseCache());
  const initialCache = initialCacheRef.current;

  // B106: 4 shelves above the For You feed
  const [shelves, setShelves] = useState<BrowseShelf[]>(() => initialCache?.shelves || []);
  const [shelvesLoading, setShelvesLoading] = useState(false);
  const [boostedIds, setBoostedIds] = useState<Set<string>>(() => new Set());
  const [feedbackBusy, setFeedbackBusy] = useState<string | null>(null);

  // B107: Endless "For You" feed with zero repeats per session
  const [feedItems, setFeedItems] = useState<FeedItem[]>(() => initialCache?.feedItems || []);
  const [feedCursor, setFeedCursor] = useState<string | null>(() => initialCache?.feedCursor ?? null);
  const [feedHasMore, setFeedHasMore] = useState<boolean>(() => Boolean(initialCache?.feedHasMore));
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedLoadingMore, setFeedLoadingMore] = useState(false);
  const shownIdsRef = useRef<Set<string>>(new Set(initialCache?.shownIds || []));
  const triggerSentinelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // B108: Touch pull-to-refresh state
  const touchStartYRef = useRef<number | null>(null);
  const [pullDistance, setPullDistance] = useState(0);

  // B109: Opt-in habit tracking (scroll_past > 1s without tap, dwell, tap)
  const [habitsEnabled, setHabitsEnabled] = useState(false);
  const visibleSinceRef = useRef<Map<string, number>>(new Map());
  const tappedIdsRef = useRef<Set<string>>(new Set());
  const scrollLoggedRef = useRef<Set<string>>(new Set());

  // B111: "Show everything" language hold-back switch
  const [showEverything, setShowEverything] = useState<boolean>(() => Boolean(initialCache?.showEverything));
  const [toggleBusy, setToggleBusy] = useState(false);

  // Customize Selection page state (Category, Old/New, Singer -> 50% habits+selection / 50% similar-vibe different)
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [artistsList, setArtistsList] = useState<Array<{ artist_id: string; name: string; song_count?: number }>>([]);
  const [genresList, setGenresList] = useState<Array<{ genre_id: string; name: string }>>([]);
  const [selection, setSelection] = useState<BrowseSelection>(
    () =>
      initialCache?.selection || {
        genreId: null,
        genreName: null,
        artistId: null,
        artistName: null,
        era: 'all',
        imageUrl: null,
        gradient: undefined,
      }
  );
  const selectedArtistId = selection.artistId;
  const selectedGenreId = selection.genreId;
  const selectedEra = selection.era;
  const hasActiveFilter = Boolean(selectedArtistId || selectedGenreId || selectedEra !== 'all');
  const currentCacheKey = `${isAuthenticated ? '1' : '0'}|${currentMood}|${listeningGoal || ''}|${selectedArtistId || ''}|${selectedGenreId || ''}|${selectedEra}`;

  const pendingHeaderRef = useRef<string | null>(consumePendingHeaderSearch());
  // YouTube-style smart search (songs, artists, moods, or any line of lyrics)
  const [searchQuery, setSearchQuery] = useState(() => pendingHeaderRef.current || initialCache?.searchQuery || '');
  const [searchResults, setSearchResults] = useState<any[]>(() => (pendingHeaderRef.current ? [] : initialCache?.searchResults || []));
  const [searching, setSearching] = useState(false);
  const [loadingMoreSearch, setLoadingMoreSearch] = useState(false);
  const [searchHasMore, setSearchHasMore] = useState(false);
  const [searchTab, setSearchTab] = useState<'songs' | 'artists'>('songs');
  const [searchLangFilter, setSearchLangFilter] = useState<string>('all');
  const [searchGenreFilter, setSearchGenreFilter] = useState<string>('all');
  const [quickLang, setQuickLang] = useState<string | null>(null);
  const [recognizedSong, setRecognizedSong] = useState<{ title: string; artist: string } | null>(
    () => (pendingHeaderRef.current ? null : initialCache?.recognizedSong ?? null)
  );
  const [autoImportedCount, setAutoImportedCount] = useState(() => (pendingHeaderRef.current ? 0 : initialCache?.autoImportedCount || 0));
  const skipNextResetRef = useRef<boolean>(
    Boolean(
      !pendingHeaderRef.current &&
        initialCache &&
        initialCache.key === currentCacheKey &&
        (initialCache.feedItems.length > 0 || initialCache.shelves.length > 0 || initialCache.searchQuery.trim().length > 0)
    )
  );
  const restoredSearchRef = useRef<string | null>(
    !pendingHeaderRef.current && initialCache?.key === currentCacheKey && initialCache.searchQuery.trim() && initialCache.searchResults.length > 0
      ? initialCache.searchQuery.trim()
      : null
  );
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem('moodtide_recent_searches_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
    } catch {
      return [];
    }
  });

  const saveRecentSearch = useCallback((term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
      try {
        window.localStorage.setItem('moodtide_recent_searches_v1', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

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
          goal: listeningGoal,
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
    [isAuthenticated, listeningGoal, selectedArtistId, selectedGenreId, selectedEra]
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

  // Initial load (skip wiping state when restoring cached Browse session, U06)
  useEffect(() => {
    const restored = skipNextResetRef.current && initialCacheRef.current?.key === currentCacheKey;
    if (restored) {
      skipNextResetRef.current = false;
      const y = initialCacheRef.current?.scrollY || 0;
      if (y > 0 && typeof window !== 'undefined') {
        window.requestAnimationFrame(() => window.scrollTo(0, y));
      }
      if (!isAuthenticated) return;
    } else {
      skipNextResetRef.current = false;
      void loadShelves();
      void loadFeedPage({ reset: true });
      if (!isAuthenticated) return;
    }
    languageProfileApi
      .get()
      .then((lp) => setShowEverything(Boolean(lp.show_everything)))
      .catch(() => {});
    habitsApi
      .get()
      .then((h) => setHabitsEnabled(Boolean(h.habit_learning_enabled)))
      .catch(() => {});
  }, [isAuthenticated, currentMood, currentCacheKey, loadShelves, loadFeedPage]);

  // U06: Persist Browse state in memory across tab switches & record scrollY
  useEffect(() => {
    setBrowseCache({
      key: currentCacheKey,
      searchQuery,
      searchResults,
      recognizedSong,
      autoImportedCount,
      selection,
      feedItems,
      feedCursor,
      feedHasMore,
      shelves,
      showEverything,
      scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
      shownIds: Array.from(shownIdsRef.current),
    });
  }, [
    currentCacheKey,
    searchQuery,
    searchResults,
    recognizedSong,
    autoImportedCount,
    selection,
    feedItems,
    feedCursor,
    feedHasMore,
    shelves,
    showEverything,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onScroll = () => updateBrowseScroll(window.scrollY);
    const onFocusSearch = () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      searchInputRef.current?.focus();
    };
    const onHeaderSearch = (ev: Event) => {
      const q = (ev as CustomEvent<{ query?: string }>).detail?.query;
      if (typeof q === 'string' && q.trim()) {
        setSearchQuery(q.trim());
        setSearchTab('songs');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('moodtide:focus-browse-search', onFocusSearch);
    window.addEventListener('moodtide:header-search', onHeaderSearch);
    return () => {
      updateBrowseScroll(window.scrollY);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('moodtide:focus-browse-search', onFocusSearch);
      window.removeEventListener('moodtide:header-search', onHeaderSearch);
    };
  }, []);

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

  // Smart YouTube-style search handler (debounced + instant on Enter/Search button)
  const runSmartSearch = useCallback(async (raw: string, recordHistory = false) => {
    const q = raw.trim();
    if (!q) {
      restoredSearchRef.current = null;
      setSearchResults([]);
      setRecognizedSong(null);
      setAutoImportedCount(0);
      return;
    }
    setSearching(true);
    try {
      if (habitsEnabled) {
        track('search', { context: { query: q.slice(0, 80) } });
      }
      if (recordHistory) saveRecentSearch(q);
      const res = await catalogApi.smartSearch(q, 30);
      const list = Array.isArray(res?.songs) ? res.songs : [];
      setSearchResults(list);
      setSearchHasMore(list.length >= 20);
      setRecognizedSong(res?.recognized || null);
      setAutoImportedCount(Number(res?.auto_imported || 0));
    } catch {
      // Fallback to standard local search if smart-search is unavailable
      try {
        const rows = await catalogApi.songs({ q, limit: 30 });
        const list = Array.isArray(rows) ? rows : [];
        setSearchResults(list);
        setSearchHasMore(list.length >= 20);
      } catch {
        setSearchResults([]);
        setSearchHasMore(false);
      }
      setRecognizedSong(null);
      setAutoImportedCount(0);
    } finally {
      setSearching(false);
    }
  }, [habitsEnabled, saveRecentSearch]);

  const handleLoadMoreSearch = async () => {
    const q = searchQuery.trim();
    if (!q || loadingMoreSearch) return;
    setLoadingMoreSearch(true);
    try {
      const more = await catalogApi.songs({ q, limit: 30, offset: searchResults.length });
      const rows = Array.isArray(more) ? more : [];
      setSearchResults((prev) => {
        const seen = new Set(prev.map((s) => s.song_id));
        const next = [...prev];
        for (const r of rows) {
          if (r?.song_id && !seen.has(r.song_id)) {
            seen.add(r.song_id);
            next.push(r);
          }
        }
        return next;
      });
      setSearchHasMore(rows.length >= 30);
    } catch {
      setSearchHasMore(false);
    } finally {
      setLoadingMoreSearch(false);
    }
  };

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      restoredSearchRef.current = null;
      setSearchResults([]);
      setRecognizedSong(null);
      setAutoImportedCount(0);
      return;
    }
    if (restoredSearchRef.current === q) {
      restoredSearchRef.current = null;
      return;
    }
    const id = window.setTimeout(() => {
      void runSmartSearch(q, false);
    }, 420);
    return () => clearTimeout(id);
  }, [searchQuery, runSmartSearch]);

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
      clearBrowseCache();
      await Promise.all([loadShelves(), loadFeedPage({ reset: true })]);
    } catch {
      addToast({ type: 'error', title: 'Update failed', message: 'Could not save language setting.' });
    } finally {
      setToggleBusy(false);
    }
  };

  const handleRefreshAll = async () => {
    clearBrowseCache();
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

  if (customizeOpen) {
    return (
      <BrowseCustomizeView
        selection={selection}
        genres={genresList}
        artists={artistsList}
        onBack={() => setCustomizeOpen(false)}
        onApply={(next) => {
          setSelection(next);
          setCustomizeOpen(false);
        }}
      />
    );
  }

  const selectionSummaryParts = [
    selection.genreName,
    selection.artistName,
    selection.era === 'new' ? 'New Releases (2020+)' : selection.era === 'old' ? 'Old & Classic Era' : null,
  ].filter(Boolean);

  // U14/U15/U13 derived lists
  const nonEmptyShelves = shelves.filter((s) => Array.isArray(s.items) && s.items.length > 0);
  const displayedFeedItems = quickLang
    ? feedItems.filter((item) => {
        const lang = String(item.language || '').toLowerCase();
        const region = String(item.region || '').toLowerCase();
        return lang === quickLang || (quickLang === 'urdu' && region === 'pakistani') || (quickLang === 'punjabi' && region === 'punjabi') || (quickLang === 'hindi' && region === 'indian');
      })
    : feedItems;

  const availableSearchLanguages = Array.from(
    new Set(searchResults.map((s) => String(s.language || '').toLowerCase()).filter(Boolean))
  );
  const availableSearchGenres = Array.from(
    new Set(searchResults.map((s) => String(s.genre || '')).filter(Boolean))
  );
  const filteredSearchSongs = searchResults.filter((s) => {
    if (searchLangFilter !== 'all' && String(s.language || '').toLowerCase() !== searchLangFilter) return false;
    if (searchGenreFilter !== 'all' && String(s.genre || '') !== searchGenreFilter) return false;
    return true;
  });

  const matchingArtists = (() => {
    const qLower = searchQuery.trim().toLowerCase();
    if (!qLower) return [];
    const byName = new Map<string, { artist_id?: string; name: string; count: number }>();
    for (const s of searchResults) {
      const name = String(s.artist || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const prev = byName.get(key);
      byName.set(key, { artist_id: prev?.artist_id || s.artist_id, name, count: (prev?.count || 0) + 1 });
    }
    for (const a of artistsList) {
      if (a.name.toLowerCase().includes(qLower)) {
        const key = a.name.toLowerCase();
        if (!byName.has(key)) byName.set(key, { artist_id: a.artist_id, name: a.name, count: a.song_count || 0 });
      }
    }
    return Array.from(byName.values());
  })();

  const QUICK_MOODS = ['Happy', 'Calm', 'Sad', 'Energetic', 'Stressed'];
  const QUICK_LANGS = [
    { id: 'urdu', label: 'Urdu' },
    { id: 'punjabi', label: 'Punjabi' },
    { id: 'english', label: 'English' },
    { id: 'hindi', label: 'Hindi' },
  ];
  const hasQuickFilter = Boolean(hasActiveFilter || quickLang || searchQuery.trim());

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="max-w-7xl mx-auto px-4 sm:px-6 py-4 pb-28 space-y-4 overflow-x-clip"
    >
      {/* B108: Pull-to-refresh indicator */}
      {pullDistance > 10 && (
        <div className="flex justify-center">
          <div className="lg-shell rounded-full px-4 py-1.5 text-xs font-semibold text-white inline-flex items-center gap-2">
            <ArrowDown className={`w-3.5 h-3.5 transition-transform ${pullDistance >= 65 ? 'rotate-180 text-emerald-300' : ''}`} />
            {pullDistance >= 65 ? 'Release to refresh' : 'Pull down to refresh'}
          </div>
        </div>
      )}

      {/* Header bar: Search + Quick Category Chips (U12/U14/U16/U18) */}
      <div className="lg-shell rounded-[24px] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">Browse</h1>
            <p className="text-xs text-slate-300 mt-0.5">
              Find songs by mood, artist, language, or genre.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCustomizeOpen(true)}
              className="lg-pill-white inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-full text-xs font-bold transition"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Customize
            </button>

            {isAuthenticated && (
              <button
                type="button"
                role="switch"
                aria-checked={showEverything}
                disabled={toggleBusy}
                onClick={handleToggleShowEverything}
                className={`inline-flex items-center gap-2 px-3 py-2 min-h-[40px] rounded-full text-xs font-semibold border transition ${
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
              className="lg-pill-green inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-full text-xs font-bold transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${feedLoading ? 'animate-spin' : ''}`} />
              Refresh list
            </button>
          </div>
        </div>

        {/* Smart search bar (songs, artists, moods, or lyrics — U12) */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSmartSearch(searchQuery, true);
          }}
          className="space-y-2"
        >
          <div className="relative flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchLangFilter('all');
                  setSearchGenreFilter('all');
                }}
                placeholder="Search songs, artists, moods, or lyrics..."
                aria-label="Search songs, artists, or lyrics"
                className="w-full rounded-full bg-black/30 border border-white/15 ps-10 pe-9 py-2.5 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-sky-300"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setRecognizedSong(null);
                    setAutoImportedCount(0);
                    setSearchLangFilter('all');
                    setSearchGenreFilter('all');
                  }}
                  aria-label="Clear search"
                  className="absolute end-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-1"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              type="submit"
              disabled={!searchQuery.trim() || searching}
              className="lg-pill-green px-4 py-2.5 min-h-[44px] rounded-full text-xs font-bold shrink-0 inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              Search
            </button>
          </div>
          {!searchQuery.trim() && recentSearches.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 ps-1">
              <span className="text-[11px] text-slate-400">Recent:</span>
              {recentSearches.map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => {
                    setSearchQuery(term);
                    void runSmartSearch(term, true);
                  }}
                  className="px-2.5 py-1 rounded-full lg-icon-btn text-[11px] text-slate-200 hover:text-white transition"
                >
                  {term}
                </button>
              ))}
            </div>
          )}
        </form>

        {/* U14: One-tap category chips (mood, language, era, genre) */}
        <div
          data-testid="browse-quick-chips"
          aria-label="Quick category filters"
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
        >
          {QUICK_MOODS.map((m) => {
            const active = searchQuery.trim().toLowerCase() === m.toLowerCase();
            return (
              <button
                key={`mood-${m}`}
                type="button"
                aria-pressed={active}
                onClick={() => setSearchQuery(active ? '' : m)}
                className={`px-3 py-1.5 min-h-[36px] rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
                  active ? 'lg-pill-green border-emerald-400' : 'lg-icon-btn text-slate-200 hover:text-white'
                }`}
              >
                {m}
              </button>
            );
          })}

          {QUICK_LANGS.map((l) => {
            const active = quickLang === l.id;
            return (
              <button
                key={`lang-${l.id}`}
                type="button"
                aria-pressed={active}
                onClick={() => setQuickLang(active ? null : l.id)}
                className={`px-3 py-1.5 min-h-[36px] rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
                  active ? 'lg-pill-white border-white' : 'lg-icon-btn text-slate-200 hover:text-white'
                }`}
              >
                {l.label}
              </button>
            );
          })}

          {(['old', 'new'] as const).map((eraKey) => {
            const active = selection.era === eraKey;
            const label = eraKey === 'old' ? 'Classic' : 'New';
            return (
              <button
                key={`era-${eraKey}`}
                type="button"
                aria-pressed={active}
                onClick={() => setSelection((prev) => ({ ...prev, era: active ? 'all' : eraKey }))}
                className={`px-3 py-1.5 min-h-[36px] rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
                  active ? 'lg-pill-white border-white' : 'lg-icon-btn text-slate-200 hover:text-white'
                }`}
              >
                {label}
              </button>
            );
          })}

          {genresList.slice(0, 4).map((g) => {
            const active = selection.genreId === g.genre_id;
            return (
              <button
                key={g.genre_id}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  setSelection((prev) => ({
                    ...prev,
                    genreId: active ? null : g.genre_id,
                    genreName: active ? null : g.name,
                  }))
                }
                className={`px-3 py-1.5 min-h-[36px] rounded-full text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
                  active ? 'lg-pill-white border-white' : 'lg-icon-btn text-slate-200 hover:text-white'
                }`}
              >
                {g.name}
              </button>
            );
          })}

          {hasQuickFilter && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setQuickLang(null);
                setSelection({
                  genreId: null,
                  genreName: null,
                  artistId: null,
                  artistName: null,
                  era: 'all',
                  imageUrl: null,
                  gradient: undefined,
                });
              }}
              className="px-3 py-1.5 min-h-[36px] rounded-full text-xs font-semibold border border-rose-400/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25 whitespace-nowrap shrink-0 transition"
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      {/* Active Customize Selection Box */}
      {hasActiveFilter && (
        <section
          aria-label="Active browse selection"
          className="lg-shell rounded-[22px] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-emerald-400/35"
        >
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-extrabold text-white truncate">
              {selectionSummaryParts.join(' · ')}
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Mix of your picks and similar songs.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCustomizeOpen(true)}
              className="lg-pill-white px-3.5 py-2 rounded-full text-xs font-bold transition"
            >
              Change filter
            </button>
            <button
              type="button"
              onClick={() =>
                setSelection({
                  genreId: null,
                  genreName: null,
                  artistId: null,
                  artistName: null,
                  era: 'all',
                  imageUrl: null,
                  gradient: undefined,
                })
              }
              className="lg-icon-btn px-3.5 py-2 rounded-full text-xs font-semibold text-rose-300 transition"
            >
              Clear
            </button>
          </div>
        </section>
      )}

      {/* Search results mode (U13: Songs/Artists tabs, Language/Genre filters, Load more, helpful empty state) */}
      {searchQuery.trim() ? (
        <section className="lg-shell rounded-[24px] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-white">
              Results for &ldquo;{searchQuery.trim()}&rdquo;
            </h2>
            {autoImportedCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                <Sparkles className="w-3 h-3" /> +{autoImportedCount} new tracks added
              </span>
            )}
          </div>

          {/* U13: Tabs + Language/Genre filters */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="tablist" aria-label="Search result type" className="inline-flex rounded-full bg-black/30 p-1 border border-white/10">
              <button
                type="button"
                role="tab"
                aria-selected={searchTab === 'songs'}
                onClick={() => setSearchTab('songs')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
                  searchTab === 'songs' ? 'lg-pill-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                Songs ({filteredSearchSongs.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={searchTab === 'artists'}
                onClick={() => setSearchTab('artists')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
                  searchTab === 'artists' ? 'lg-pill-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                Artists ({matchingArtists.length})
              </button>
            </div>

            {searchTab === 'songs' && (availableSearchLanguages.length > 0 || availableSearchGenres.length > 0) && (
              <div className="flex flex-wrap items-center gap-2">
                {availableSearchLanguages.length > 0 && (
                  <select
                    aria-label="Filter search by language"
                    value={searchLangFilter}
                    onChange={(e) => setSearchLangFilter(e.target.value)}
                    className="rounded-full bg-zinc-900 border border-white/15 px-3 py-1.5 text-xs text-white"
                  >
                    <option value="all">All languages</option>
                    {availableSearchLanguages.map((l) => (
                      <option key={l} value={l}>
                        {l.charAt(0).toUpperCase() + l.slice(1)}
                      </option>
                    ))}
                  </select>
                )}
                {availableSearchGenres.length > 0 && (
                  <select
                    aria-label="Filter search by genre"
                    value={searchGenreFilter}
                    onChange={(e) => setSearchGenreFilter(e.target.value)}
                    className="rounded-full bg-zinc-900 border border-white/15 px-3 py-1.5 text-xs text-white"
                  >
                    <option value="all">All genres</option>
                    {availableSearchGenres.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>

          {recognizedSong && (
            <div className="rounded-2xl border border-teal-400/35 bg-teal-500/10 px-3.5 py-2.5 text-xs text-teal-200 flex flex-wrap items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-teal-300 shrink-0" />
              <span>Matched from lyrics:</span>
              <strong className="text-white">{recognizedSong.title}</strong>
              {recognizedSong.artist && (
                <>
                  <span>by</span>
                  <strong className="text-white">{recognizedSong.artist}</strong>
                </>
              )}
            </div>
          )}

          {searching ? (
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <Loader2 className="w-4 h-4 animate-spin" /> Searching songs, artists &amp; moods...
            </div>
          ) : searchTab === 'artists' ? (
            matchingArtists.length === 0 ? (
              <p className="text-xs text-slate-400">No artists matched &ldquo;{searchQuery.trim()}&rdquo;.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {matchingArtists.map((a) => (
                  <button
                    key={a.artist_id || a.name}
                    type="button"
                    onClick={() => openArtistPage({ artistId: a.artist_id || null, artistName: a.name })}
                    className="lg-card rounded-2xl p-3 flex items-center justify-between gap-2 text-start hover:border-teal-400/50 transition"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate" dir="auto">{a.name}</p>
                      <p className="text-xs text-slate-400">
                        {a.count > 0 ? `${a.count} track${a.count === 1 ? '' : 's'}` : 'Open artist page'}
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-teal-300 shrink-0">View →</span>
                  </button>
                ))}
              </div>
            )
          ) : filteredSearchSongs.length === 0 ? (
            <div className="space-y-2.5">
              <p className="text-xs text-slate-300">
                No matching songs found. Try one of these instead:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {['Calm', 'Happy', 'Lo-Fi', 'Ghazal', 'Coke Studio'].map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => {
                      setSearchLangFilter('all');
                      setSearchGenreFilter('all');
                      setSearchQuery(suggestion);
                    }}
                    className="px-3 py-1.5 rounded-full lg-icon-btn text-xs font-semibold text-white hover:border-teal-400 transition"
                  >
                    Try &ldquo;{suggestion}&rdquo;
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {filteredSearchSongs.map((song) => {
                  const playingNow = currentSong?.song_id === song.song_id && isPlaying;
                  return (
                    <div
                      key={song.song_id}
                      className={`lg-card cv-auto group rounded-2xl p-2.5 flex items-center gap-3 ${
                        playingNow ? 'ring-1 ring-emerald-400/75' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handlePlayFeedCard(song, 'search')}
                        aria-label={playingNow ? `Pause ${song.title}` : `Play ${song.title}`}
                        className="relative w-14 h-14 rounded-xl overflow-hidden bg-slate-900 border border-white/15 shrink-0 flex items-center justify-center"
                      >
                        <CoverArt
                          src={song.cover_url}
                          className="w-full h-full object-cover"
                          iconClassName="w-5 h-5 text-slate-400"
                        />
                        <span
                          className={`absolute inset-0 flex items-center justify-center bg-black/45 transition-opacity ${
                            playingNow ? 'opacity-100' : 'opacity-80 group-hover:opacity-100'
                          }`}
                        >
                          <span className="w-8 h-8 rounded-full lg-pill-green flex items-center justify-center shadow-lg">
                            {playingNow ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current ms-0.5" />}
                          </span>
                        </span>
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
                        {song.genre && (
                          <span className="inline-block mt-0.5 text-[11px] text-slate-400 truncate max-w-full">
                            {song.genre}
                          </span>
                        )}
                      </div>
                      <AddToPlaylistButton song={song} />
                    </div>
                  );
                })}
              </div>

              {searchHasMore && (
                <div className="text-center pt-1">
                  <button
                    type="button"
                    disabled={loadingMoreSearch}
                    onClick={() => void handleLoadMoreSearch()}
                    className="lg-pill-white px-5 py-2.5 min-h-[44px] rounded-full text-xs font-bold transition disabled:opacity-50"
                  >
                    {loadingMoreSearch ? 'Loading more…' : 'Load more results'}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      ) : (
        <>
          {/* U16 + U17 + U18: Songs FIRST on Browse in clean cover rows (no '50%' tags or jargon) */}
          <section className="lg-shell rounded-[24px] p-4 sm:p-5 space-y-3" aria-label="For you songs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-white">For You</h2>
                <p className="text-xs text-slate-300">
                  Picked for your mood ({displayedFeedItems.length} songs)
                </p>
              </div>
              {habitsEnabled && (
                <span className="text-[11px] rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3 py-1 text-emerald-200 font-medium">
                  Learning from your plays
                </span>
              )}
            </div>

            {feedLoading && displayedFeedItems.length === 0 ? (
              <div className="space-y-2.5">
                <SkeletonCard lines={2} />
                <SkeletonCard lines={2} />
                <SkeletonCard lines={2} />
              </div>
            ) : displayedFeedItems.length === 0 ? (
              <p className="text-xs text-slate-400">
                {isAuthenticated
                  ? 'No songs match this filter yet. Tap Clear filters to see all songs.'
                  : 'Sign in to see songs picked for your mood.'}
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {displayedFeedItems.map((item, idx) => {
                  const playingNow = currentSong?.song_id === item.song_id && isPlaying;
                  const isTriggerRow = idx === triggerIndex;
                  const metaLine = [item.genre, item.language ? item.language.charAt(0).toUpperCase() + item.language.slice(1) : null]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <React.Fragment key={item.song_id}>
                      {isTriggerRow && <div ref={triggerSentinelRef} aria-hidden="true" className="sr-only" />}
                      <article
                        data-feed-song-id={item.song_id}
                        className={`lg-card cv-auto group rounded-2xl p-2.5 flex items-center gap-3 ${
                          playingNow ? 'ring-2 ring-emerald-400/80' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handlePlayFeedCard(item, 'feed')}
                          aria-label={playingNow ? `Pause ${item.title}` : `Play ${item.title}`}
                          className="relative w-14 h-14 rounded-xl overflow-hidden bg-slate-900 border border-white/15 shrink-0 flex items-center justify-center"
                        >
                          <CoverArt
                            src={item.cover_url}
                            className="w-full h-full object-cover"
                            iconClassName="w-5 h-5 text-slate-400"
                          />
                          <span
                            className={`absolute inset-0 flex items-center justify-center bg-black/45 transition-opacity ${
                              playingNow ? 'opacity-100' : 'opacity-80 group-hover:opacity-100'
                            }`}
                          >
                            <span className="w-9 h-9 rounded-full lg-pill-green flex items-center justify-center shadow-lg">
                              {playingNow ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ms-0.5" />}
                            </span>
                          </span>
                        </button>

                        <div className="min-w-0 flex-1">
                          <h3 className="text-sm font-bold text-white truncate" dir="auto" title={item.title}>
                            {item.title}
                          </h3>
                          <button
                            type="button"
                            onClick={() => openArtistPage({ artistId: item.artist_id, artistName: item.artist })}
                            className="text-xs text-slate-300 hover:underline truncate block max-w-full text-start"
                            dir="auto"
                          >
                            {item.artist}
                          </button>
                          {metaLine && (
                            <p className="text-[11px] text-slate-400 truncate mt-0.5">{metaLine}</p>
                          )}
                        </div>

                        <AddToPlaylistButton song={item} />
                      </article>
                    </React.Fragment>
                  );
                })}
              </div>
            )}

            {feedLoadingMore && (
              <div className="flex items-center justify-center gap-2 py-2 text-xs text-slate-300">
                <Loader2 className="w-4 h-4 animate-spin text-sky-300" /> Loading more songs...
              </div>
            )}

            {!feedLoadingMore && feedHasMore && (
              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => void loadFeedPage({ reset: false, cursor: feedCursor })}
                  className="lg-pill-white px-5 py-2.5 min-h-[44px] rounded-full text-xs font-bold transition"
                >
                  Load more songs
                </button>
              </div>
            )}
          </section>

          {/* U15: Non-empty Personalised Shelves only (or one short line for new accounts) */}
          <section className="space-y-4" aria-label="Personalised shelves">
            {shelvesLoading && shelves.length === 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <SkeletonCard lines={2} />
                <SkeletonCard lines={2} />
              </div>
            ) : nonEmptyShelves.length === 0 ? (
              isAuthenticated ? (
                <p className="text-xs text-slate-400 px-1">
                  Play a few songs to unlock personal shelves here.
                </p>
              ) : null
            ) : (
              nonEmptyShelves.map((shelf) => (
                <div key={shelf.id} className="lg-shell rounded-[24px] p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base font-bold text-white flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-sky-300" />
                      {shelf.title}
                    </h2>
                    <span className="text-xs text-slate-400">{shelf.items.length} songs</span>
                  </div>

                  <div className="flex gap-3 overflow-x-auto pb-2 no-scrollbar">
                    {shelf.items.slice(0, 10).map((item) => {
                      const playingNow = currentSong?.song_id === item.song_id && isPlaying;
                      return (
                        <div
                          key={`${shelf.id}-${item.song_id}`}
                          className="lg-card rounded-2xl p-3 w-56 shrink-0 flex flex-col justify-between gap-2.5"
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

                          <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-white/10">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={feedbackBusy === `${item.song_id}:more`}
                                onClick={() => handleTasteFeedback(item, 'more')}
                                aria-label="More like this"
                                className={`p-2 rounded-full border text-xs transition ${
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
                                className="p-2 rounded-full border border-white/15 bg-white/5 text-slate-300 hover:text-rose-300 transition"
                              >
                                <ThumbsDown className="w-3 h-3" />
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => handlePlayFeedCard(item, 'shelf')}
                              className="lg-pill-green px-3 py-1.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1"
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

          {/* U16: Prompt box & Listening goal folded cleanly below songs */}
          <details className="lg-shell rounded-2xl p-4 space-y-4">
            <summary className="cursor-pointer text-xs sm:text-sm font-bold text-white select-none">
              Playlist prompt &amp; listening goal
            </summary>
            <div className="pt-3 space-y-4">
              <GoalSelector
                value={listeningGoal}
                onChange={setListeningGoal}
                compact
                loading={feedLoading}
                label="Listening goal"
              />
              <PromptPlaylistBar />
            </div>
          </details>
        </>
      )}
    </div>
  );
};
