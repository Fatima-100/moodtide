import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Music2,
  Pause,
  Play,
  Share2,
  UserCheck,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { catalogApi } from '../lib/api';
import { artistInitials, buildArtistShareUrl } from '../lib/creator';
import { Badge, Button, Card, Skeleton } from '../components/ui';
import { AddToPlaylistButton } from '../components/AddToPlaylistButton';
import { CoverArt } from '../components/CoverArt';
import { useI18n } from '../i18n';

interface ArtistPageProps {
  artistId?: string | null;
  artistName?: string | null;
  onBack: () => void;
}

interface ArtistMeta {
  artist_id: string;
  name: string;
  bio?: string | null;
  song_count?: number;
  cover_url?: string | null;
}

function formatDuration(sec?: number | null): string {
  if (!sec || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const ArtistPage: React.FC<ArtistPageProps> = ({ artistId, artistName, onBack }) => {
  const { currentSong, isPlaying, playSong, pauseSong, resumeSong, addToast } = useApp();
  const { t } = useI18n();

  const [artist, setArtist] = useState<ArtistMeta | null>(null);
  const [tracks, setTracks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadArtist = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const allArtists = await catalogApi.artists().catch(() => [] as ArtistMeta[]);
      const lowerName = (artistName || '').trim().toLowerCase();
      const matched =
        allArtists.find((a) => artistId && a.artist_id === artistId) ||
        allArtists.find((a) => lowerName && a.name?.trim().toLowerCase() === lowerName) ||
        null;

      const resolvedId = matched?.artist_id || artistId || null;
      let songs: any[] = [];
      if (resolvedId) {
        songs = await catalogApi.songs({ artist: resolvedId, limit: 100 });
      } else if (artistName) {
        const searched = await catalogApi.songs({ q: artistName, limit: 50 });
        songs = searched.filter((s) => (s.artist || '').trim().toLowerCase() === lowerName);
      }

      const fallbackName = matched?.name || songs[0]?.artist || artistName || 'Artist';
      setArtist({
        artist_id: resolvedId || '',
        name: fallbackName,
        bio: matched?.bio || null,
        song_count: matched?.song_count ?? songs.length,
        cover_url: matched?.cover_url || songs.find((s) => s.cover_url)?.cover_url || null,
      });
      setTracks(songs);
    } catch (err: any) {
      setError(err?.message || 'Failed to load artist profile.');
    } finally {
      setLoading(false);
    }
  }, [artistId, artistName]);

  useEffect(() => {
    loadArtist();
  }, [loadArtist]);

  const handleShare = async () => {
    const shareUrl = buildArtistShareUrl(window.location.origin, {
      artist_id: artist?.artist_id || artistId || null,
      name: artist?.name || artistName || 'Artist',
    });
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      addToast({
        type: 'success',
        title: 'Link copied',
        message: 'Artist profile link copied to clipboard.',
      });
      setTimeout(() => setCopied(false), 2500);
    } catch {
      addToast({
        type: 'info',
        title: 'Share link',
        message: shareUrl,
      });
    }
  };

  const displayName = artist?.name || artistName || 'Artist';
  const hasCreatorTracks = tracks.some((t) => t.source === 'creator');

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex items-center justify-between gap-3">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="w-4 h-4 me-1.5 rtl-flip" />
          {t('common.back')}
        </Button>

        <Button variant="secondary" size="sm" onClick={handleShare} disabled={loading}>
          {copied ? <Check className="w-4 h-4 me-1.5 text-teal-400" /> : <Share2 className="w-4 h-4 me-1.5" />}
          {copied ? t('common.linkCopied') : t('common.share')}
        </Button>
      </div>

      {error && (
        <Card className="p-4 border-rose-500/40 bg-rose-950/30 text-rose-200 text-sm flex items-center justify-between gap-3">
          <span>{error}</span>
          <Button size="sm" variant="secondary" onClick={loadArtist}>Retry</Button>
        </Card>
      )}

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-40 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      ) : (
        <>
          <Card className="p-5 sm:p-7 flex flex-col sm:flex-row sm:items-center gap-5">
            <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-2xl overflow-hidden border border-zinc-700/80 bg-gradient-to-br from-teal-500/20 to-amber-500/20 flex items-center justify-center shrink-0">
              {artist?.cover_url ? (
                <CoverArt src={artist.cover_url} alt={displayName} iconClassName="w-8 h-8 text-teal-300" />
              ) : (
                <span className="text-2xl sm:text-3xl font-bold text-teal-300 tracking-wide">
                  {artistInitials(displayName)}
                </span>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={hasCreatorTracks ? 'teal' : 'neutral'}>
                  {hasCreatorTracks ? (
                    <>
                      <UserCheck className="w-3 h-3 mr-1" />
                      MoodTide Creator
                    </>
                  ) : (
                    'Artist'
                  )}
                </Badge>
                <span className="text-xs font-mono text-zinc-400">
                  {tracks.length} {tracks.length === 1 ? 'track' : 'tracks'}
                </span>
              </div>

              <h1 className="text-2xl sm:text-3xl font-bold text-white truncate" dir="auto">
                {displayName}
              </h1>

              <p className="text-sm text-zinc-400 leading-relaxed" dir="auto">
                {artist?.bio || 'Listen to available tracks and share this artist page directly with friends.'}
              </p>

              {tracks.length > 0 && (
                <div className="pt-1">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => playSong(tracks[0], 'artist')}
                  >
                    <Play className="w-4 h-4 mr-1.5 fill-current" />
                    Play top track
                  </Button>
                </div>
              )}
            </div>
          </Card>

          <Card className="p-5 sm:p-6 space-y-4">
            <h2 className="text-lg font-semibold text-white">Tracks</h2>
            {tracks.length === 0 ? (
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/50 p-6 text-center text-sm text-zinc-400">
                No active tracks found for this artist yet.
              </div>
            ) : (
              <ul className="divide-y divide-zinc-800/80">
                {tracks.map((track, idx) => {
                  const isCurrent = currentSong?.song_id === track.song_id;
                  const playingNow = isCurrent && isPlaying;
                  return (
                    <li
                      key={track.song_id}
                      className="py-3 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <span className="w-5 text-xs font-mono text-zinc-500 text-right shrink-0">
                          {idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (isCurrent) {
                              if (isPlaying) pauseSong();
                              else resumeSong();
                            } else {
                              playSong(track, 'artist');
                            }
                          }}
                          aria-label={playingNow ? `Pause ${track.title}` : `Play ${track.title}`}
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition ${
                            playingNow
                              ? 'bg-teal-500 text-zinc-950'
                              : 'bg-zinc-800 text-zinc-200 hover:bg-teal-500/20 hover:text-teal-300'
                          }`}
                        >
                          {playingNow ? (
                            <Pause className="w-4 h-4 fill-current" />
                          ) : track.cover_url ? (
                            <Play className="w-4 h-4 fill-current ml-0.5" />
                          ) : (
                            <Music2 className="w-4 h-4" />
                          )}
                        </button>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-zinc-100 truncate" dir="auto">
                            {track.title}
                          </p>
                          <p className="text-xs text-zinc-400 truncate">
                            {[
                              track.genre,
                              track.source,
                              track.license,
                              formatDuration(track.duration_sec),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                      </div>

                      <div className="shrink-0">
                        <AddToPlaylistButton song={track} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
};
