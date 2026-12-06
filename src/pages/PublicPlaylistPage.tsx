import React, { useCallback, useEffect, useState } from 'react';
import {
  Heart, Copy, Flag, Play, Music, ArrowLeft, Share2, Check, X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  publicPlaylistsApi,
  inboxApi,
  catalogApi,
  PublicPlaylistDetail,
  ReportReason,
} from '../lib/api';
import { buildPublicPlaylistUrl } from '../lib/publicLinks';
import { GlassCard, Button, EmptyState } from '../components/ui';

interface PublicPlaylistPageProps {
  slug: string;
  onBack: () => void;
  onOpenAuth: () => void;
  onOpenPlaylists: () => void;
}

const REPORT_REASONS: Array<{ value: ReportReason; label: string }> = [
  { value: 'inappropriate', label: 'Inappropriate content' },
  { value: 'spam', label: 'Spam or misleading' },
  { value: 'harassment', label: 'Harassment' },
  { value: 'other', label: 'Other' },
];

export const PublicPlaylistPage: React.FC<PublicPlaylistPageProps> = ({
  slug,
  onBack,
  onOpenAuth,
  onOpenPlaylists,
}) => {
  const { isAuthenticated, playSong, addToast } = useApp();
  const [playlist, setPlaylist] = useState<PublicPlaylistDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [liked, setLiked] = useState(false);
  const [likeCount, setLikeCount] = useState(0);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copyingPlaylist, setCopyingPlaylist] = useState(false);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<ReportReason>('inappropriate');
  const [reportNote, setReportNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setNotFound(false);
    try {
      const data = await publicPlaylistsApi.bySlug(slug);
      setPlaylist(data);
      setLikeCount(Number(data.like_count || 0));
    } catch {
      setNotFound(true);
      setPlaylist(null);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    load();
  }, [load]);

  const handleToggleLike = async () => {
    if (!playlist) return;
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    try {
      const res = await publicPlaylistsApi.toggleLike(playlist.playlist_id);
      setLiked(res.liked);
      setLikeCount(res.like_count);
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not update like', message: e.message });
    }
  };

  const handleSaveCopy = async () => {
    if (!playlist) return;
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    setCopyingPlaylist(true);
    try {
      const res = await publicPlaylistsApi.copy(playlist.playlist_id);
      addToast({
        type: 'success',
        title: 'Saved to your library',
        message: `Cloned "${playlist.name}" (${res.copied_songs} songs).`,
      });
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not copy playlist', message: e.message });
    } finally {
      setCopyingPlaylist(false);
    }
  };

  const handleCopyUrl = async () => {
    const url = buildPublicPlaylistUrl(slug);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
      addToast({ type: 'success', title: 'Link copied', message: 'Public playlist link copied.' });
    } catch {
      addToast({ type: 'info', title: 'Share link', message: url });
    }
  };

  const handlePlayPreview = async (song: PublicPlaylistDetail['songs'][number]) => {
    try {
      const full = await catalogApi.song(song.song_id);
      playSong(full || { ...song, artist: song.artist_name }, 'public_playlist');
    } catch {
      playSong({ ...song, artist: song.artist_name }, 'public_playlist');
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!playlist) return;
    if (!isAuthenticated) {
      setReportOpen(false);
      onOpenAuth();
      return;
    }
    try {
      await inboxApi.report({
        target_type: 'playlist',
        target_id: playlist.playlist_id,
        reason: reportReason,
        note: reportNote.trim() || undefined,
      });
      addToast({ type: 'info', title: 'Report received', message: 'Moderators will review this playlist.' });
      setReportOpen(false);
      setReportNote('');
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not submit report', message: e.message });
    }
  };

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
        <GlassCard className="p-8 text-center text-sm text-zinc-400">Loading shared playlist...</GlassCard>
      </div>
    );
  }

  if (notFound || !playlist) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-4">
        <EmptyState
          icon={Music}
          title="Playlist not found"
          body="This public playlist may have been made private or removed."
          actionLabel="Explore community playlists"
          onAction={onBack}
        />
      </div>
    );
  }

  const covers = playlist.songs.map((s) => s.cover_url).filter(Boolean).slice(0, 4) as string[];

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-400 hover:text-teal-300"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Discover
      </button>

      <GlassCard className="p-6 flex flex-col sm:flex-row gap-6">
        {/* 4-cover mosaic */}
        <div className="w-36 h-36 sm:w-44 sm:h-44 rounded-2xl overflow-hidden border border-zinc-800 bg-zinc-900 grid grid-cols-2 grid-rows-2 shrink-0 mx-auto sm:mx-0">
          {[0, 1, 2, 3].map((idx) =>
            covers[idx] ? (
              <img key={idx} src={covers[idx]} alt="" className="w-full h-full object-cover" />
            ) : (
              <div
                key={idx}
                className="w-full h-full bg-gradient-to-br from-teal-500/20 via-zinc-900 to-indigo-500/20 flex items-center justify-center"
              >
                <Music className="w-4 h-4 text-zinc-600" />
              </div>
            )
          )}
        </div>

        <div className="flex-1 min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-teal-500/15 text-teal-300 border border-teal-400/30 font-semibold">
              Public Playlist
            </span>
            {playlist.target_mood && (
              <span className="text-[11px] capitalize px-2.5 py-0.5 rounded-full bg-zinc-800 text-zinc-300">
                {playlist.target_mood}
              </span>
            )}
          </div>

          <h1 className="text-2xl sm:text-3xl font-bold text-white break-words">{playlist.name}</h1>
          {playlist.description && <p className="text-sm text-zinc-300">{playlist.description}</p>}

          <p className="text-xs text-zinc-400">
            Curated by <span className="text-zinc-200 font-medium">{playlist.author_name}</span>
            {playlist.author_handle && (
              <span className="ml-1.5 font-mono text-teal-300">@{playlist.author_handle}</span>
            )}{' '}
            · {playlist.songs.length} tracks
          </p>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Button onClick={handleToggleLike} variant={liked ? 'primary' : 'secondary'}>
              <Heart className={`w-4 h-4 mr-1.5 ${liked ? 'fill-current' : ''}`} />
              {liked ? 'Liked' : 'Like'} ({likeCount})
            </Button>

            <Button onClick={handleSaveCopy} disabled={copyingPlaylist}>
              <Copy className="w-4 h-4 mr-1.5" />
              {copyingPlaylist ? 'Saving...' : 'Save a copy'}
            </Button>

            <Button variant="secondary" onClick={handleCopyUrl}>
              {copiedLink ? <Check className="w-4 h-4 mr-1.5" /> : <Share2 className="w-4 h-4 mr-1.5" />}
              {copiedLink ? 'Copied' : 'Copy link'}
            </Button>

            {isAuthenticated && (
              <Button variant="secondary" onClick={onOpenPlaylists}>
                My Playlists
              </Button>
            )}

            <button
              type="button"
              onClick={() => (isAuthenticated ? setReportOpen(true) : onOpenAuth())}
              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs text-zinc-400 hover:text-rose-300"
            >
              <Flag className="w-3.5 h-3.5" />
              Report
            </button>
          </div>
        </div>
      </GlassCard>

      {/* Song list */}
      <GlassCard className="divide-y divide-zinc-800/80">
        {playlist.songs.length === 0 ? (
          <p className="p-6 text-sm text-zinc-400">No songs in this playlist yet.</p>
        ) : (
          playlist.songs.map((song, idx) => (
            <div key={`${song.song_id}-${idx}`} className="px-4 py-3 flex items-center gap-3">
              <span className="w-6 text-xs font-mono text-zinc-500 text-center">{idx + 1}</span>
              <button
                type="button"
                onClick={() => handlePlayPreview(song)}
                aria-label={`Play ${song.title}`}
                className="w-9 h-9 rounded-full bg-teal-500/15 border border-teal-400/30 text-teal-300 hover:bg-teal-500 hover:text-zinc-950 flex items-center justify-center shrink-0 transition"
              >
                <Play className="w-4 h-4 ml-0.5" />
              </button>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-white truncate">{song.title}</p>
                <p className="text-xs text-zinc-400 truncate">
                  {song.artist_name || 'Artist'}
                  {song.region ? ` · ${song.region}` : ''}
                </p>
              </div>
              {song.duration_sec && (
                <span className="text-xs font-mono text-zinc-500 shrink-0">
                  {Math.floor(song.duration_sec / 60)}:
                  {String(Math.floor(song.duration_sec % 60)).padStart(2, '0')}
                </span>
              )}
            </div>
          ))
        )}
      </GlassCard>

      {reportOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Report public playlist"
        >
          <GlassCard className="w-full max-w-md p-6 space-y-4 relative">
            <button
              type="button"
              onClick={() => setReportOpen(false)}
              aria-label="Close report modal"
              className="absolute top-4 right-4 text-zinc-400 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <Flag className="w-4 h-4 text-rose-400" />
              Report playlist
            </h3>
            <form onSubmit={handleReportSubmit} className="space-y-3">
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value as ReportReason)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-white"
              >
                {REPORT_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
              <textarea
                rows={3}
                maxLength={300}
                value={reportNote}
                onChange={(e) => setReportNote(e.target.value)}
                placeholder="Optional details"
                className="w-full px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-white"
              />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setReportOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit">Submit report</Button>
              </div>
            </form>
          </GlassCard>
        </div>
      )}
    </div>
  );
};
