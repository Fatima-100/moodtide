import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { useViewMode } from '../lib/viewMode';
import { playlistsApi, reportsApi } from '../lib/api';
import { ytPlayer } from '../lib/youtubePlayer';
import { engineForSong } from '../lib/player';
import { openArtistPage } from '../lib/creator';
import { useI18n } from '../i18n';
import { UndoToast } from './ui/UndoToast';
import { tapHaptic } from '../lib/haptics';
import {
  Play, Pause, SkipForward, RotateCcw, Volume2, VolumeX, ListPlus, Music,
  Check, Plus, Video, VideoOff, ExternalLink, X, Loader2, Flag, Maximize2,
} from 'lucide-react';
import { NowPlayingSheet } from './NowPlayingSheet';
import { UpNextCard } from './UpNextCard';

const SOURCE_BADGE: Record<string, { label: string; cls: string }> = {
  youtube: { label: 'YouTube', cls: 'bg-red-500/15 text-red-300 border-red-500/30' },
  jamendo: { label: 'Jamendo', cls: 'bg-teal-500/15 text-teal-300 border-teal-500/30' },
  audius:  { label: 'Audius',  cls: 'bg-purple-500/15 text-purple-300 border-purple-500/30' },
  creator: { label: 'Creator', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  demo:    { label: 'Demo',    cls: 'bg-zinc-700/40 text-zinc-300 border-zinc-600/40' },
};

const REPORT_REASONS = [
  { id: 'cannot_play', label: 'Track cannot play / dead link' },
  { id: 'wrong_info', label: 'Wrong title, artist, or genre' },
  { id: 'copyright', label: 'Copyright or licensing issue' },
  { id: 'inappropriate', label: 'Inappropriate content' },
  { id: 'duplicate', label: 'Duplicate track' },
  { id: 'other', label: 'Other' },
];

export const PlayerBar: React.FC = () => {
  const {
    currentSong, isPlaying, isBuffering, progressSec, volume, isAuthenticated, planInfo,
    pauseSong, resumeSong, seekSong, skipSong, previousSong, stopSong, setVolume, addToast,
    upNext, playUpNextNow, dismissUpNext, stillListeningOpen, confirmStillListening, dismissStillListening,
  } = useApp();

  const [playlistMenuOpen, setPlaylistMenuOpen] = useState(false);
  const [playlists, setPlaylists] = useState<any[]>([]);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [showNewInput, setShowNewInput] = useState(false);
  const [videoVisible, setVideoVisible] = useState(ytPlayer.isVisible());
  const [hiddenByStop, setHiddenByStop] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('cannot_play');
  const [reportNote, setReportNote] = useState('');
  const [reporting, setReporting] = useState(false);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [skipUndoOpen, setSkipUndoOpen] = useState(false);
  const { simple } = useViewMode();
  const { t } = useI18n();

  const handleSkipWithUndo = () => {
    const skipBlocked = planInfo?.limits?.skips != null && planInfo.usage.skips >= planInfo.limits.skips;
    tapHaptic();
    void skipSong();
    if (!skipBlocked) setSkipUndoOpen(true);
  };

  // load the user's playlists from the backend each time the menu opens
  useEffect(() => {
    if (!playlistMenuOpen) return;
    playlistsApi.list().then(setPlaylists).catch(() => setPlaylists([]));
  }, [playlistMenuOpen]);

  // the cross hides the video box; bring it back when the next song starts
  useEffect(() => {
    if (currentSong && hiddenByStop) {
      ytPlayer.setVisible(true);
      setVideoVisible(true);
      setHiddenByStop(false);
    }
  }, [currentSong, hiddenByStop]);

  // B42: Keyboard-only playback controls (Space play/pause, Shift+Arrows next/prev, M mute)
  useEffect(() => {
    if (!currentSong) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (isPlaying) pauseSong();
        else resumeSong();
      } else if (e.shiftKey && e.key === 'ArrowRight') {
        e.preventDefault();
        skipSong();
      } else if (e.shiftKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        previousSong();
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        setVolume(volume > 0 ? 0 : 0.65);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentSong, isPlaying, pauseSong, resumeSong, skipSong, previousSong, volume, setVolume]);

  if (!currentSong) return null;

  const isYoutube = engineForSong(currentSong) === 'youtube';
  const sourceKey = String(currentSong.source || (isYoutube ? 'youtube' : 'demo')).toLowerCase();
  const badge = SOURCE_BADGE[sourceKey] ?? SOURCE_BADGE.demo;
  const creditUrl = currentSong.source_url || currentSong.external_url || null;

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      addToast({ type: 'info', title: 'Sign in required', message: 'Please sign in to report a track.' });
      return;
    }
    setReporting(true);
    try {
      await reportsApi.create(currentSong.song_id, reportReason, reportNote);
      addToast({ type: 'success', title: 'Report sent', message: 'Thanks — our moderation queue received your report.' });
      setReportOpen(false);
      setReportNote('');
    } catch (err: any) {
      addToast({ type: 'error', title: 'Could not send report', message: err.message });
    } finally {
      setReporting(false);
    }
  };

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  const toggleVideo = () => {
    const next = !videoVisible;
    setVideoVisible(next);
    ytPlayer.setVisible(next);
  };

  const replay = () => {
    seekSong(0);
    resumeSong();
  };

  // cross button: stop the music, close the bar and hide the video box
  const closePlayer = () => {
    setPlaylistMenuOpen(false);
    setHiddenByStop(true);
    stopSong();
    ytPlayer.setVisible(false);
  };

  const handleAddTrack = async (playlistId: string) => {
    try {
      await playlistsApi.addSong(playlistId, currentSong.song_id);
      addToast({ type: 'success', title: 'Added', message: 'Song added to the playlist' });
      setPlaylistMenuOpen(false);
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not add song', message: e.message });
    }
  };

  const handleCreateAndAdd = async () => {
    const name = newPlaylistName.trim();
    if (!name) return;
    try {
      const { playlist_id } = await playlistsApi.create(name, 'Created from player');
      await playlistsApi.addSong(playlist_id, currentSong.song_id);
      addToast({ type: 'success', title: 'Playlist created', message: `Added to "${name}"` });
      setNewPlaylistName('');
      setShowNewInput(false);
      setPlaylistMenuOpen(false);
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not create playlist', message: e.message });
    }
  };

  return (
    <div className="fixed bottom-0 left-0 right-0 z-40 bg-zinc-950/95 border-t border-zinc-800/80 backdrop-blur-xl shadow-2xl px-4 pt-3 safe-bottom">
      {upNext?.next_song && (
        <UpNextCard
          compact
          upNext={upNext}
          onPlayNow={playUpNextNow}
          onSkip={() => void dismissUpNext(false)}
          onNotForMe={() => void dismissUpNext(true)}
        />
      )}
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 sm:gap-4">
        {/* Track Info (tap artwork or title to open Now Playing screen, B29) */}
        <div className="flex items-center gap-3 w-full sm:w-1/3 min-w-0">
          <button
            type="button"
            onClick={() => setNowPlayingOpen(true)}
            aria-label="Open Now Playing screen"
            className="w-12 h-12 rounded-xl bg-gradient-to-br from-zinc-800 to-zinc-900 border border-zinc-700/60 flex items-center justify-center text-teal-400 shrink-0 shadow-inner relative overflow-hidden hover:border-teal-400/60 transition"
          >
            {currentSong.cover_url ? (
              <img src={currentSong.cover_url} alt="" className="w-full h-full object-cover" />
            ) : (
              <Music className="w-5 h-5" />
            )}
            {isPlaying && (
              <div className="absolute inset-x-0 bottom-0 flex items-end justify-center gap-0.5 h-3 px-1 pb-0.5 bg-black/40">
                <span className="w-1 bg-teal-400 animate-pulse h-2 rounded-t" />
                <span className="w-1 bg-teal-300 animate-pulse delay-75 h-3 rounded-t" />
                <span className="w-1 bg-teal-400 animate-pulse delay-150 h-1.5 rounded-t" />
              </div>
            )}
          </button>

          <div className="flex flex-col min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setNowPlayingOpen(true)}
                title={t('player.openNowPlaying')}
                className="text-sm font-semibold text-zinc-100 hover:text-teal-300 truncate text-start"
                dir="auto"
              >
                {currentSong.title}
              </button>
              <span className={`px-1.5 py-0.5 text-[10px] font-medium rounded-full border shrink-0 ${badge.cls}`}>
                {badge.label}
              </span>
              {creditUrl && (
                <a href={creditUrl} target="_blank" rel="noreferrer" title={`Open on ${badge.label}`} className="text-zinc-500 hover:text-teal-300 shrink-0">
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={() =>
                openArtistPage({
                  artistId: currentSong.artist_id,
                  artistName: currentSong.artist || t('player.unknownArtist'),
                })
              }
              className="text-xs text-zinc-400 hover:text-teal-300 truncate block max-w-full text-start"
              dir="auto"
            >
              {currentSong.artist || t('player.unknownArtist')}
            </button>
            {!isYoutube && (currentSong.license || currentSong.attribution_text) && (
              <div className="flex items-center gap-1.5 text-[10px] text-zinc-400 truncate mt-0.5">
                <span className="truncate">
                  {currentSong.attribution_text || `${currentSong.artist || 'Artist'}${currentSong.license ? ` · ${currentSong.license}` : ''}`}
                </span>
                {creditUrl && (
                  <a href={creditUrl} target="_blank" rel="noreferrer" className="text-teal-400 hover:underline shrink-0">
                    {currentSong.license || 'Source'}
                  </a>
                )}
              </div>
            )}
            {currentSong.energy != null && !simple && (
              <div className="flex items-center gap-2 text-[10px] text-zinc-500 font-mono mt-0.5">
                <span>{currentSong.tempo} BPM</span>
                <span>·</span>
                <span>Energy {(currentSong.energy * 100).toFixed(0)}%</span>
                <span>·</span>
                <span>Happiness {(currentSong.happiness * 100).toFixed(0)}%</span>
              </div>
            )}
          </div>
        </div>

        {/* Player Controls & Progress Bar */}
        <div className="flex flex-col items-center gap-1.5 w-full sm:w-1/2 max-w-xl">
          <div className="flex items-center gap-3 sm:gap-4">
            <button onClick={replay} title="Replay song" aria-label="Replay song" className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-zinc-800/80 transition-colors">
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              onClick={isPlaying ? pauseSong : resumeSong}
              aria-label={isBuffering ? 'Buffering' : isPlaying ? 'Pause' : 'Play'}
              className="w-11 h-11 sm:w-9 sm:h-9 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 flex items-center justify-center transition-all shadow-md active:scale-95"
            >
              {isBuffering ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>

            <button
              onClick={handleSkipWithUndo}
              title={simple ? 'Skip song' : 'Skip Song (counts as a skip in your listening history)'}
              aria-label="Skip song"
              className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-zinc-800/80 transition-colors"
            >
              <SkipForward className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-3 w-full text-xs font-mono text-zinc-400">
            <span className="w-10 text-end tabular-nums">{formatTime(progressSec)}</span>
            <input
              type="range"
              min={0}
              max={currentSong.duration_sec}
              value={Math.min(progressSec, currentSong.duration_sec)}
              onChange={(e) => seekSong(Number(e.target.value))}
              aria-label="Seek track position"
              className="flex-1 h-1 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-teal-400"
            />
            <span className="w-10 tabular-nums">{formatTime(currentSong.duration_sec)}</span>
          </div>
        </div>

        {/* Video (YouTube only), Report, Playlist, Volume & Close */}
        <div className="flex items-center justify-end gap-2 sm:gap-3 w-full sm:w-1/3">
          {isYoutube && (
            <button
              onClick={toggleVideo}
              title={videoVisible ? 'Hide video' : 'Show video'}
              aria-label={videoVisible ? 'Hide video' : 'Show video'}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-300 transition-colors"
            >
              {videoVisible ? <Video className="w-3.5 h-3.5 text-teal-400" /> : <VideoOff className="w-3.5 h-3.5 text-zinc-500" />}
              <span className="hidden md:inline">Video</span>
            </button>
          )}

          {/* Report track button (B12 / B20) */}
          <button
            onClick={() => setReportOpen(true)}
            title="Report this track"
            aria-label="Report this track"
            className="p-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-rose-500/40 text-zinc-400 hover:text-rose-300 transition-colors"
          >
            <Flag className="w-3.5 h-3.5" />
          </button>

          {/* Add to Playlist button */}
          <div className="relative">
            <button
              onClick={() => setPlaylistMenuOpen(!playlistMenuOpen)}
              aria-label="Add to playlist"
              aria-expanded={playlistMenuOpen}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-xs font-medium text-zinc-300 transition-colors"
              title="Add to playlist"
            >
              <ListPlus className="w-3.5 h-3.5 text-teal-400" />
              <span className="hidden md:inline">Add to Playlist</span>
            </button>

            {playlistMenuOpen && (
              <div className="absolute right-0 bottom-full mb-2 w-64 bg-zinc-900 border border-zinc-800 rounded-xl shadow-2xl p-2 z-50 animate-in fade-in slide-in-from-bottom-2">
                <div className="px-3 py-1.5 border-b border-zinc-800 text-xs font-semibold text-zinc-300">Select Playlist</div>
                <div className="max-h-48 overflow-y-auto py-1">
                  {playlists.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-zinc-500">No playlists created yet.</p>
                  ) : (
                    playlists.map((pl) => (
                      <button
                        key={pl.playlist_id}
                        onClick={() => handleAddTrack(pl.playlist_id)}
                        className="w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-xs text-left text-zinc-300 hover:bg-zinc-800 transition-colors"
                      >
                        <span className="truncate">{pl.name}</span>
                        <span className="text-[10px] text-zinc-500 font-mono">{pl.song_count ?? 0}</span>
                      </button>
                    ))
                  )}
                </div>

                {showNewInput ? (
                  <div className="mt-2 pt-2 border-t border-zinc-800 flex items-center gap-1.5">
                    <input
                      type="text"
                      placeholder="Playlist title..."
                      value={newPlaylistName}
                      onChange={(e) => setNewPlaylistName(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleCreateAndAdd()}
                      className="flex-1 bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-200 outline-none"
                    />
                    <button onClick={handleCreateAndAdd} aria-label="Create and add" className="p-1 rounded bg-teal-500 text-zinc-950 hover:bg-teal-400">
                      <Check className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => setShowNewInput(true)}
                    className="w-full mt-1 pt-1.5 border-t border-zinc-800 flex items-center justify-center gap-1 text-xs text-teal-400 hover:text-teal-300 font-medium py-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Playlist</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Volume Control */}
          <div className="hidden sm:flex items-center gap-2">
            <button onClick={() => setVolume(volume > 0 ? 0 : 0.65)} aria-label={volume === 0 ? 'Unmute' : 'Mute'} className="text-zinc-400 hover:text-white transition-colors">
              {volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              aria-label="Volume"
              className="w-16 h-1 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-teal-400"
            />
          </div>

          {/* Expand Now Playing button (B29) */}
          <button
            type="button"
            onClick={() => setNowPlayingOpen(true)}
            title="Open Now Playing"
            aria-label="Open Now Playing"
            className="p-1.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-teal-500/40 text-zinc-400 hover:text-teal-300 transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>

          {/* Cross: stop the music and close the player */}
          <button
            onClick={closePlayer}
            title="Stop and close player"
            aria-label="Close player"
            className="p-2 rounded-full text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <NowPlayingSheet
        open={nowPlayingOpen}
        onClose={() => setNowPlayingOpen(false)}
        onOpenReport={() => setReportOpen(true)}
        sourceLabel={badge.label}
        sourceBadgeClass={badge.cls}
      />

      <UndoToast
        open={skipUndoOpen}
        message="Skipped."
        onUndo={() => {
          tapHaptic();
          void previousSong();
        }}
        onDismiss={() => setSkipUndoOpen(false)}
      />

      {/* Still listening after 2h pause modal (B63) */}
      {stillListeningOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Still listening?"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={dismissStillListening}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-zinc-900 p-5 text-zinc-100 shadow-2xl space-y-3"
          >
            <h3 className="text-base font-semibold">Still listening?</h3>
            <p className="text-xs text-zinc-400">
              Autoplay paused softly after two hours without interaction so your room stays quiet if you stepped away.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={dismissStillListening}
                className="rounded-xl border border-zinc-700 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
              >
                Pause for now
              </button>
              <button
                type="button"
                onClick={confirmStillListening}
                className="rounded-xl bg-teal-400 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-teal-300"
              >
                Yes, keep playing
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Report this track modal (B12 / B20) */}
      {reportOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Report this track"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setReportOpen(false)}
        >
          <form
            onSubmit={handleReportSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-5 text-zinc-100 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Report this track</h3>
              <button type="button" onClick={() => setReportOpen(false)} aria-label="Close" className="text-zinc-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-400 truncate">
              {currentSong.title} — {currentSong.artist || 'Unknown Artist'}
            </p>
            <div className="space-y-1.5">
              <label htmlFor="report-reason" className="text-xs font-medium text-zinc-300">Reason</label>
              <select
                id="report-reason"
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:ring-2 focus:ring-teal-400"
              >
                {REPORT_REASONS.map((r) => (
                  <option key={r.id} value={r.id}>{r.label}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="report-note" className="text-xs font-medium text-zinc-300">Note (optional)</label>
              <textarea
                id="report-note"
                rows={2}
                maxLength={500}
                value={reportNote}
                onChange={(e) => setReportNote(e.target.value)}
                placeholder="Tell us what went wrong..."
                className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:ring-2 focus:ring-teal-400"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportOpen(false)}
                className="rounded-xl border border-zinc-700 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reporting}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {reporting ? 'Sending...' : 'Submit report'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};