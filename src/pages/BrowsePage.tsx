import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { BrowseShelf, BrowseShelfItem, browseApi, catalogApi, feedbackApi } from '../lib/api';
import { Search, Play, Pause, X, Music2, FilterX, Loader2, ThumbsUp, ThumbsDown, Sparkles } from 'lucide-react';
import { MOOD_COORDINATES } from '../lib/mood';
import { Badge, Button, Chip, GlassCard, ReasonChip, SkeletonCard } from '../components/ui';
import { COPY } from '../copy';
import { openArtistPage } from '../lib/creator';
import { PromptPlaylistBar } from '../components/PromptPlaylistBar';

const REGIONS = [
  { id: 'all', label: 'Everything', hint: 'A mix of all music' },
  { id: 'pakistani', label: 'Pakistani', hint: 'Songs from Pakistan' },
  { id: 'punjabi', label: 'Punjabi', hint: 'Punjabi songs' },
  { id: 'asian', label: 'Asian', hint: 'Bollywood, K-pop, J-pop and more' },
  { id: 'international', label: 'Universal', hint: 'International and English music' },
];

const SOURCES = [
  { id: 'all', label: 'All sources' },
  { id: 'jamendo', label: 'Jamendo' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'creator', label: 'Creator' },
  { id: 'demo', label: 'Demo' },
];

const LENGTHS = [
  { id: 'all', label: 'Any length' },
  { id: 'short', label: 'Short (< 90s)' },
  { id: 'standard', label: 'Standard (1.5–8m)' },
  { id: 'long', label: 'Long (> 8m)' },
];

const PAGE = 40;

const SORTS = [
  { id: 'popular', label: 'Most popular' },
  { id: 'newest', label: 'Newest first' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'title', label: 'Song A-Z' },
  { id: 'artist', label: 'Singer A-Z' },
];

const moodMatch = (song: any, mood: string) => {
  const t = (MOOD_COORDINATES as Record<string, { energy: number; happiness: number }>)[mood];
  if (!t || song.energy == null || song.happiness == null) return null;
  return Math.round(100 * Math.max(0, 1 - Math.hypot(song.energy - t.energy, song.happiness - t.happiness)));
};

function lengthClassOf(song: any): 'short' | 'standard' | 'long' | null {
  if (song?.length_class) return song.length_class;
  const sec = Number(song?.duration_sec);
  if (!Number.isFinite(sec) || sec <= 0) return null;
  if (sec < 90) return 'short';
  if (sec <= 480) return 'standard';
  return 'long';
}

function readInitialFilters() {
  if (typeof window === 'undefined') {
    return {
      q: '',
      type: 'music' as 'music' | 'islamic',
      genre: null as string | null,
      region: 'all',
      source: 'all',
      length: 'all',
      sort: 'popular',
      artist: null as { artist_id: string; name: string } | null,
    };
  }
  const sp = new URLSearchParams(window.location.search);
  const artistId = sp.get('artist');
  const artistName = sp.get('artistName');
  return {
    q: sp.get('q') || '',
    type: (sp.get('type') === 'islamic' ? 'islamic' : 'music') as 'music' | 'islamic',
    genre: sp.get('genre') || null,
    region: sp.get('region') || 'all',
    source: sp.get('source') || 'all',
    length: sp.get('length') || 'all',
    sort: sp.get('sort') || 'popular',
    artist: artistId ? { artist_id: artistId, name: artistName || artistId } : null,
  };
}

export const BrowsePage: React.FC = () => {
  const { playSong, currentSong, isPlaying, pauseSong, resumeSong, currentMood, isAuthenticated, addToast } = useApp();
  const initial = useMemo(() => readInitialFilters(), []);

  const [browseView, setBrowseView] = useState<'shelves' | 'catalog'>('shelves');
  const [shelves, setShelves] = useState<BrowseShelf[]>([]);
  const [shelvesLoading, setShelvesLoading] = useState(false);
  const [boostedIds, setBoostedIds] = useState<Set<string>>(() => new Set());
  const [feedbackBusy, setFeedbackBusy] = useState<string | null>(null);

  const [q, setQ] = useState(initial.q);
  const [contentType, setContentType] = useState<'music' | 'islamic'>(initial.type);
  const [genre, setGenre] = useState<string | null>(initial.genre);
  const [artist, setArtist] = useState<{ artist_id: string; name: string } | null>(initial.artist);
  const [sort, setSort] = useState(initial.sort);
  const [region, setRegion] = useState(initial.region);
  const [sourceFilter, setSourceFilter] = useState(initial.source);
  const [lengthFilter, setLengthFilter] = useState(initial.length);

  const [songs, setSongs] = useState<any[]>([]);
  const [genres, setGenres] = useState<any[]>([]);
  const [artists, setArtists] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const offsetRef = useRef(0);

  // Sync active filters to URL query string so reloads preserve them (B13)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams();
    if (q.trim()) sp.set('q', q.trim());
    if (contentType !== 'music') sp.set('type', contentType);
    if (genre) sp.set('genre', genre);
    if (region !== 'all') sp.set('region', region);
    if (sourceFilter !== 'all') sp.set('source', sourceFilter);
    if (lengthFilter !== 'all') sp.set('length', lengthFilter);
    if (sort !== 'popular') sp.set('sort', sort);
    if (artist) {
      sp.set('artist', artist.artist_id);
      sp.set('artistName', artist.name);
    }
    const qs = sp.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
    window.history.replaceState(null, '', nextUrl);
  }, [q, contentType, genre, region, sourceFilter, lengthFilter, sort, artist]);

  // Load categories dynamically from API whenever music/islamic mode changes
  useEffect(() => {
    catalogApi.genres(contentType).then(setGenres).catch(() => setGenres([]));
  }, [contentType]);

  // Load personalized shelves when authenticated (B61)
  useEffect(() => {
    if (!isAuthenticated) {
      setShelves([]);
      return;
    }
    let active = true;
    setShelvesLoading(true);
    browseApi
      .shelves()
      .then((res) => {
        if (active && Array.isArray(res?.shelves)) setShelves(res.shelves);
      })
      .catch(() => {
        if (active) setShelves([]);
      })
      .finally(() => {
        if (active) setShelvesLoading(false);
      });
    return () => { active = false; };
  }, [isAuthenticated]);

  // Singers load once
  useEffect(() => {
    catalogApi.artists().then(setArtists).catch(() => {});
  }, []);

  // Load first page whenever filters change (300ms search debounce)
  useEffect(() => {
    const t = setTimeout(async () => {
      setLoading(true);
      setError('');
      offsetRef.current = 0;
      try {
        const rows = await catalogApi.songs({
          q,
          type: contentType,
          genre,
          artist: artist?.artist_id,
          source: sourceFilter,
          length: lengthFilter,
          sort,
          limit: PAGE,
          offset: 0,
          region,
        });
        offsetRef.current = rows.length;
        setSongs(rows);
        setHasMore(rows.length === PAGE);
      } catch (e: any) {
        setError(e.message || 'Could not load songs');
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [q, contentType, genre, artist, sourceFilter, lengthFilter, sort, region]);

  const loadMore = useCallback(async () => {
    if (loadingMore || loading || !hasMore) return;
    setLoadingMore(true);
    try {
      const rows = await catalogApi.songs({
        q,
        type: contentType,
        genre,
        artist: artist?.artist_id,
        source: sourceFilter,
        length: lengthFilter,
        sort,
        limit: PAGE,
        offset: offsetRef.current,
        region,
      });
      offsetRef.current += rows.length;
      setSongs((prev) => [...prev, ...rows.filter((r) => !prev.some((p) => p.song_id === r.song_id))]);
      setHasMore(rows.length === PAGE);
    } catch (e: any) {
      setError(e.message || 'Could not load more songs');
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, loading, hasMore, q, contentType, genre, artist, sourceFilter, lengthFilter, sort, region]);

  // Infinite scroll via IntersectionObserver on bottom sentinel (B13)
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || loading || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void loadMore();
        }
      },
      { rootMargin: '220px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loading, loadMore]);

  // Client-side fallback filter for source/length in case backend query filters are still rolling out
  const visibleSongs = useMemo(() => {
    return songs.filter((s) => {
      if (sourceFilter !== 'all' && String(s.source || '').toLowerCase() !== sourceFilter) return false;
      if (lengthFilter !== 'all' && lengthClassOf(s) !== lengthFilter) return false;
      return true;
    });
  }, [songs, sourceFilter, lengthFilter]);

      // Source and length are filtered in the browser until the API supports them:
  // if the loaded pages show too few matches, load a few more pages (at most 8 per filter choice).
  const autoLoads = useRef(0);
  useEffect(() => {
    autoLoads.current = 0;
  }, [q, contentType, genre, artist, sourceFilter, lengthFilter, sort, region]);
  useEffect(() => {
    if (
      (sourceFilter !== 'all' || lengthFilter !== 'all') &&
      visibleSongs.length < 10 && hasMore && !loading && !loadingMore &&
      autoLoads.current < 8
    ) {
      autoLoads.current += 1;
      void loadMore();
    }
  }, [visibleSongs.length, hasMore, loading, loadingMore, sourceFilter, lengthFilter]);
  const togglePlay = (song: any, source = 'search') => {
    if (currentSong?.song_id === song.song_id) {
      isPlaying ? pauseSong() : resumeSong();
    } else {
      playSong({ ...song, artist: song.artist || song.artist_name }, source, song.suggestion_id || null);
    }
  };

  const handleShelfFeedback = async (shelfId: string, item: BrowseShelfItem, direction: 'more' | 'less') => {
    const busyKey = `${shelfId}:${item.song_id}`;
    if (feedbackBusy === busyKey) return;
    setFeedbackBusy(busyKey);
    try {
      const res = await feedbackApi.taste({ songId: item.song_id, direction, shelfId });
      const replacements: BrowseShelfItem[] = Array.isArray(res?.replacement_songs) ? res.replacement_songs : [];

      setShelves((prev) =>
        prev.map((shelf) => {
          if (shelf.id !== shelfId) return shelf;
          const existingIds = new Set(shelf.items.map((x) => x.song_id));
          const fresh = replacements.find((r) => !existingIds.has(r.song_id));
          if (direction === 'less') {
            const idx = shelf.items.findIndex((x) => x.song_id === item.song_id);
            if (idx < 0) return shelf;
            const nextItems = [...shelf.items];
            if (fresh) {
              nextItems.splice(idx, 1, { ...fresh, reason: fresh.reason || 'Swapped for a fresher fit' });
            } else {
              nextItems.splice(idx, 1);
            }
            return { ...shelf, items: nextItems };
          }
          if (fresh) {
            const idx = shelf.items.findIndex((x) => x.song_id === item.song_id);
            const nextItems = [...shelf.items];
            nextItems.splice(idx + 1, 0, { ...fresh, reason: fresh.reason || `More like ${item.title}` });
            return { ...shelf, items: nextItems };
          }
          return shelf;
        })
      );

      if (direction === 'more') {
        setBoostedIds((prev) => new Set(prev).add(item.song_id));
        addToast({ type: 'success', title: 'Taste tuned', message: COPY.player.moreLikeThis });
      } else {
        addToast({ type: 'info', title: 'Shelf updated', message: COPY.player.lessLikeThis });
      }
    } catch {
      addToast({ type: 'error', title: 'Could not update', message: COPY.errors.friendlySave });
    } finally {
      setFeedbackBusy(null);
    }
  };

  const clearFilters = () => {
    setQ('');
    setContentType('music');
    setGenre(null);
    setArtist(null);
    setRegion('all');
    setSourceFilter('all');
    setLengthFilter('all');
    setSort('popular');
  };

  const hasFilter =
    !!q ||
    contentType !== 'music' ||
    !!genre ||
    !!artist ||
    region !== 'all' ||
    sourceFilter !== 'all' ||
    lengthFilter !== 'all' ||
    sort !== 'popular';

  const showShelves = isAuthenticated && !hasFilter && browseView === 'shelves';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5 pb-28">
      {/* Top view switch when authenticated & search bar */}
      {isAuthenticated && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-white tracking-tight">Discover</h1>
            <p className="text-xs text-zinc-400">Personalized shelves tuned by your mood & taste, plus full catalog filters.</p>
          </div>
          <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-900 p-1 text-xs">
            <button
              type="button"
              onClick={() => { clearFilters(); setBrowseView('shelves'); }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition ${
                showShelves ? 'bg-teal-500 text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" /> For You Shelves
            </button>
            <button
              type="button"
              onClick={() => setBrowseView('catalog')}
              className={`px-3 py-1.5 rounded-lg font-medium transition ${
                !showShelves ? 'bg-teal-500 text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Full Catalog
            </button>
          </div>
        </div>
      )}

      {/* B76: Prompt-to-Playlist bar */}
      <PromptPlaylistBar />

      {/* Search + Sort + Music/Islamic toggle */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search songs, singers or albums"
            aria-label="Search songs, singers or albums"
            className="w-full bg-zinc-900 border border-zinc-800 rounded-xl pl-9 pr-9 py-2.5 text-sm text-zinc-100 outline-none focus:border-teal-400"
          />
          {q && (
            <button
              type="button"
              onClick={() => setQ('')}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex gap-2">
          <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-900 p-1 text-xs">
            <button
              type="button"
              onClick={() => { setContentType('music'); setGenre(null); }}
              className={`px-3 py-1.5 rounded-lg font-medium transition ${
                contentType === 'music' ? 'bg-teal-500 text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Music
            </button>
            <button
              type="button"
              onClick={() => { setContentType('islamic'); setGenre(null); }}
              className={`px-3 py-1.5 rounded-lg font-medium transition ${
                contentType === 'islamic' ? 'bg-teal-500 text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Islamic
            </button>
          </div>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            aria-label="Sort songs"
            className="bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-2 text-sm text-zinc-200 outline-none focus:border-teal-400"
          >
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
        </div>
      </div>

      {/* B61: 7 Personalized Browse Shelves */}
      {showShelves ? (
        <div className="space-y-7">
          {shelvesLoading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
              {Array.from({ length: 5 }).map((_, i) => <SkeletonCard key={i} />)}
            </div>
          ) : shelves.filter((sh) => sh.items.length > 0).length === 0 ? (
            <GlassCard className="p-6 text-center space-y-2">
              <p className="text-sm font-medium text-zinc-200">Play a few songs to unlock your personal shelves.</p>
              <p className="text-xs text-zinc-400">You can explore everything below in Full Catalog anytime.</p>
              <Button variant="secondary" size="sm" onClick={() => setBrowseView('catalog')}>
                Browse Full Catalog
              </Button>
            </GlassCard>
          ) : (
            shelves
              .filter((sh) => sh.items.length > 0)
              .map((shelf) => (
                <section key={shelf.id} aria-label={shelf.title} className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-white">{shelf.title}</h2>
                    <span className="text-[11px] text-zinc-500">{shelf.items.length} tracks</span>
                  </div>
                  <div className="flex gap-3.5 overflow-x-auto pb-2 snap-x">
                    {shelf.items.map((item) => {
                      const playingThis = currentSong?.song_id === item.song_id && isPlaying;
                      const busy = feedbackBusy === `${shelf.id}:${item.song_id}`;
                      const boosted = boostedIds.has(item.song_id);
                      const artistName = item.artist_name || 'Unknown Artist';
                      return (
                        <GlassCard
                          key={`${shelf.id}-${item.song_id}`}
                          className={`w-48 sm:w-52 shrink-0 snap-start p-3 flex flex-col justify-between transition ${
                            boosted ? 'border-teal-400/50' : ''
                          }`}
                        >
                          <div>
                            <button
                              type="button"
                              onClick={() => togglePlay(item, 'shelf')}
                              aria-label={playingThis ? `Pause ${item.title}` : `Play ${item.title}`}
                              className="group relative block w-full aspect-square rounded-xl overflow-hidden bg-zinc-800"
                            >
                              {item.cover_url ? (
                                <img src={item.cover_url} alt="" className="w-full h-full object-cover" loading="lazy" />
                              ) : (
                                <Music2 className="w-8 h-8 text-zinc-600 absolute inset-0 m-auto" />
                              )}
                              <span
                                className={`absolute inset-0 flex items-center justify-center bg-black/50 transition-opacity ${
                                  playingThis ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
                                }`}
                              >
                                {playingThis ? <Pause className="w-8 h-8 text-white" /> : <Play className="w-8 h-8 text-white" />}
                              </span>
                            </button>

                            <h3 className="mt-2.5 text-sm font-semibold text-white truncate" dir="auto" title={item.title}>
                              {item.title}
                            </h3>
                            <button
                              type="button"
                              onClick={() => openArtistPage({ artistId: item.artist_id || undefined, artistName })}
                              className="text-xs text-zinc-400 hover:text-teal-300 hover:underline truncate block max-w-full text-left"
                              dir="auto"
                            >
                              {artistName}
                            </button>

                            {item.reason && (
                              <div className="mt-2">
                                <ReasonChip text={item.reason} />
                              </div>
                            )}
                          </div>

                          <div className="mt-3 pt-2 border-t border-zinc-800/70 flex items-center justify-between gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleShelfFeedback(shelf.id, item, 'more')}
                              title="More like this"
                              aria-label={`More like ${item.title}`}
                              className={`flex-1 inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                                boosted
                                  ? 'border-teal-400/50 bg-teal-500/15 text-teal-300'
                                  : 'border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:border-teal-500/40 hover:text-teal-300'
                              }`}
                            >
                              <ThumbsUp className="w-3 h-3" />
                              <span>More</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleShelfFeedback(shelf.id, item, 'less')}
                              title="Less like this"
                              aria-label={`Less like ${item.title}`}
                              className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/60 px-2 py-1 text-[11px] font-medium text-zinc-400 hover:border-rose-500/40 hover:text-rose-300 transition disabled:opacity-50"
                            >
                              <ThumbsDown className="w-3 h-3" />
                              <span>Less</span>
                            </button>
                          </div>
                        </GlassCard>
                      );
                    })}
                  </div>
                </section>
              ))
          )}
        </div>
      ) : (
      <>
      {/* Category chips (loaded from API) */}
      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Categories">
        <Chip selected={genre === null} onClick={() => setGenre(null)} className="whitespace-nowrap">
          All categories
        </Chip>
        {genres.map((g) => (
          <Chip
            key={g.genre_id}
            selected={genre === g.genre_id}
            onClick={() => setGenre(genre === g.genre_id ? null : g.genre_id)}
            className="whitespace-nowrap"
          >
            {g.name}
          </Chip>
        ))}
      </div>

      {/* Region, Source & Length filters (B13) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="flex gap-1.5 overflow-x-auto pb-1 items-center" role="group" aria-label="Region">
          {REGIONS.map((r) => (
            <Chip
              key={r.id}
              selected={region === r.id}
              onClick={() => setRegion(r.id)}
              title={r.hint}
              className="whitespace-nowrap"
            >
              {r.label}
            </Chip>
          ))}
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1 items-center" role="group" aria-label="Source filter">
          {SOURCES.map((s) => (
            <Chip
              key={s.id}
              selected={sourceFilter === s.id}
              onClick={() => setSourceFilter(s.id)}
              className="whitespace-nowrap"
            >
              {s.label}
            </Chip>
          ))}
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1 items-center" role="group" aria-label="Length filter">
          {LENGTHS.map((l) => (
            <Chip
              key={l.id}
              selected={lengthFilter === l.id}
              onClick={() => setLengthFilter(l.id)}
              className="whitespace-nowrap"
            >
              {l.label}
            </Chip>
          ))}
        </div>
      </div>

      {/* Singers */}
      {artists.length > 0 && contentType === 'music' && (
        <div>
          <h2 className="text-sm font-semibold text-zinc-300 mb-3">Singers</h2>
          <div className="flex gap-4 overflow-x-auto pb-2">
            {artists.slice(0, 20).map((a) => {
              const active = artist?.artist_id === a.artist_id;
              return (
                <button
                  key={a.artist_id}
                  type="button"
                  onClick={() => setArtist(active ? null : { artist_id: a.artist_id, name: a.name })}
                  className="flex flex-col items-center gap-1.5 w-20 shrink-0"
                >
                  <div
                    className={`w-16 h-16 rounded-full overflow-hidden bg-zinc-800 flex items-center justify-center border-2 ${
                      active ? 'border-teal-400' : 'border-transparent'
                    }`}
                  >
                    {a.cover_url ? (
                      <img src={a.cover_url} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <Music2 className="w-5 h-5 text-zinc-500" />
                    )}
                  </div>
                  <span className={`text-[11px] text-center leading-tight line-clamp-2 ${active ? 'text-teal-300' : 'text-zinc-400'}`}>
                    {a.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Active filters bar */}
      {hasFilter && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
          <span>
            {visibleSongs.length} result{visibleSongs.length === 1 ? '' : 's'}
          </span>
          {artist && <Badge tone="teal">{artist.name}</Badge>}
          {sourceFilter !== 'all' && <Badge tone="neutral">Source: {sourceFilter}</Badge>}
          {lengthFilter !== 'all' && <Badge tone="neutral">Length: {lengthFilter}</Badge>}
          <button type="button" onClick={clearFilters} className="inline-flex items-center gap-1 text-teal-400 hover:underline ml-1">
            <FilterX className="w-3.5 h-3.5" /> Clear filters
          </button>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {loading && songs.length === 0 ? (
        <p className="text-sm text-zinc-400">Loading songs…</p>
      ) : visibleSongs.length === 0 && !error ? (
        <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 p-8 text-center space-y-3">
          <Music2 className="w-8 h-8 text-zinc-600 mx-auto" />
          <p className="text-sm font-medium text-zinc-300">No songs match these filters.</p>
          <p className="text-xs text-zinc-500">Try another keyword, or reset filters to see the full catalog.</p>
          {hasFilter && (
            <Button variant="secondary" size="sm" onClick={clearFilters}>
              <FilterX className="w-3.5 h-3.5" /> Clear filters
            </Button>
          )}
        </div>
      ) : (
        <div className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 ${loading ? 'opacity-60' : ''}`}>
          {visibleSongs.map((s) => {
            const match = moodMatch(s, currentMood);
            const playingThis = currentSong?.song_id === s.song_id && isPlaying;
            return (
              <div key={s.song_id} className="group rounded-xl border border-zinc-800 bg-zinc-900/40 p-3">
                <button
                  type="button"
                  onClick={() => togglePlay(s)}
                  aria-label={playingThis ? `Pause ${s.title}` : `Play ${s.title}`}
                  className="relative block w-full aspect-square rounded-lg overflow-hidden bg-zinc-800"
                >
                  {s.cover_url ? (
                    <img src={s.cover_url} alt="" className="w-full h-full object-cover" loading="lazy" />
                  ) : (
                    <Music2 className="w-8 h-8 text-zinc-600 absolute inset-0 m-auto" />
                  )}
                  <span
                    className={`absolute inset-0 flex items-center justify-center bg-black/50 transition-opacity ${
                      playingThis ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
                    }`}
                  >
                    {playingThis ? <Pause className="w-8 h-8 text-white" /> : <Play className="w-8 h-8 text-white" />}
                  </span>
                </button>
                <h3 className="mt-2 text-sm font-semibold text-white truncate" dir="auto" title={s.title}>
                  {s.title}
                </h3>
                <button
                  type="button"
                  onClick={() => openArtistPage({ artistId: s.artist_id, artistName: s.artist })}
                  className="text-xs text-zinc-400 hover:text-teal-300 hover:underline truncate block max-w-full text-left"
                  dir="auto"
                >
                  {s.artist}
                </button>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-500">
                  <span className="truncate">{[s.genre, s.source].filter(Boolean).join(' · ')}</span>
                  {match != null && <span className="text-teal-400 font-medium shrink-0 ml-2">{match}%</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Infinite scroll sentinel + accessible Load more fallback */}
      <div ref={sentinelRef} className="h-2" />
      {hasMore && !loading && (
        <div className="text-center">
          <Button variant="secondary" size="sm" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading…
              </>
            ) : (
              'Load more songs'
            )}
          </Button>
        </div>
      )}
      </>
      )}
    </div>
  );
};
