import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown, Play, Pause, SkipBack, SkipForward, RotateCcw,
  Volume2, VolumeX, ExternalLink, Music, Loader2, Flag, Sparkles, AlignLeft,
  Heart, ThumbsUp, ThumbsDown, Moon, Timer, PenLine, Send,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useViewMode } from '../lib/viewMode';
import { MOOD_COORDINATES, MOOD_META } from '../lib/mood';
import { engineForSong } from '../lib/player';
import { audioEngine } from '../lib/audioEngine';
import { feedbackApi } from '../lib/api';
import { COPY } from '../copy';
import { FOCUS_PRESETS_MIN, SLEEP_PRESETS_MIN, formatCountdown } from '../lib/timers';
import { claimFirstMilestone, tapHaptic } from '../lib/haptics';
import { SimilarTracks } from './SimilarTracks';
import { AddToPlaylistButton } from './AddToPlaylistButton';
import { openArtistPage } from '../lib/creator';
import { useI18n } from '../i18n';
import { LyricsPanel } from './LyricsPanel';
import { UpNextCard } from './UpNextCard';
import { SongNoteModal } from './SongNoteModal';
import { ShareWithFriendModal } from './ShareWithFriendModal';
import { CoverArt } from './CoverArt';
import { GoalSelector } from './GoalSelector';

interface NowPlayingSheetProps {
  open: boolean;
  onClose: () => void;
  onOpenReport: () => void;
  sourceLabel: string;
  sourceBadgeClass: string;
}

const BAR_COUNT = 32;
const analyserCache = new WeakMap<HTMLAudioElement, AnalyserNode>();

function tryGetAnalyser(el: HTMLAudioElement | null): AnalyserNode | null {
  if (!el || typeof window === 'undefined') return null;
  // Only attach Web Audio AnalyserNode when same-origin or explicit anonymous CORS,
  // because createMediaElementSource silences cross-origin streams lacking CORS headers.
  const src = el.currentSrc || el.src || '';
  const isSameOrigin = src.startsWith('/') || src.startsWith(window.location.origin);
  if (!isSameOrigin && el.crossOrigin !== 'anonymous') return null;
  if (analyserCache.has(el)) return analyserCache.get(el)!;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    const ctx = new AudioCtx();
    const source = ctx.createMediaElementSource(el);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 64;
    source.connect(analyser);
    analyser.connect(ctx.destination);
    analyserCache.set(el, analyser);
    return analyser;
  } catch {
    return null;
  }
}

export const NowPlayingSheet: React.FC<NowPlayingSheetProps> = ({
  open,
  onClose,
  onOpenReport,
  sourceLabel,
  sourceBadgeClass,
}) => {
  const {
    currentSong, isPlaying, isBuffering, progressSec, volume, currentMood, suggestions,
    pauseSong, resumeSong, seekSong, skipSong, previousSong, setVolume, rateSong, addToast,
    upNext, playUpNextNow, dismissUpNext, listeningGoal, goalRefreshing, setListeningGoal,
  } = useApp();
  const { simple } = useViewMode();
  const { t } = useI18n();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const [lyricsOpen, setLyricsOpen] = useState(false);

  // B57: Like, taste steering, Sleep Timer & Focus Timer
  const [likedIds, setLikedIds] = useState<Set<string>>(() => new Set());
  const [tasteBusy, setTasteBusy] = useState<'more' | 'less' | null>(null);
  const [sleepSecLeft, setSleepSecLeft] = useState<number | null>(null);
  const [sleepEndOfTrack, setSleepEndOfTrack] = useState(false);
  const [sleepMenuOpen, setSleepMenuOpen] = useState(false);
  const sleepBaseVolRef = useRef<number>(volume);
  const [focusSecLeft, setFocusSecLeft] = useState<number | null>(null);
  const [focusMenuOpen, setFocusMenuOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  // Capture base volume before Sleep Timer begins a 5s fade-out
  useEffect(() => {
    if (sleepSecLeft === null || sleepSecLeft > 5) {
      sleepBaseVolRef.current = volume;
    }
  }, [volume, sleepSecLeft]);

  // Sleep timer countdown + gentle 5-second fade-out
  useEffect(() => {
    if (sleepSecLeft === null) return;
    if (sleepSecLeft <= 0) {
      pauseSong();
      setVolume(sleepBaseVolRef.current || 0.65);
      setSleepSecLeft(null);
      addToast({ type: 'info', title: 'Sleep timer', message: COPY.player.sleepEnded });
      return;
    }
    if (sleepSecLeft <= 5) {
      const target = Math.max(0.02, (sleepBaseVolRef.current || 0.65) * (sleepSecLeft / 5));
      setVolume(Number(target.toFixed(2)));
    }
    const id = window.setTimeout(() => setSleepSecLeft((s) => (s != null ? s - 1 : null)), 1000);
    return () => clearTimeout(id);
  }, [sleepSecLeft, pauseSong, setVolume, addToast]);

  // End-of-track sleep mode
  useEffect(() => {
    if (!sleepEndOfTrack || !currentSong) return;
    const dur = Number(currentSong.duration_sec || 0);
    if (dur > 2 && progressSec >= dur - 1 && isPlaying) {
      pauseSong();
      setSleepEndOfTrack(false);
      addToast({ type: 'info', title: 'Sleep timer', message: COPY.player.sleepEnded });
    }
  }, [sleepEndOfTrack, currentSong, progressSec, isPlaying, pauseSong, addToast]);

  // Focus timer countdown
  useEffect(() => {
    if (focusSecLeft === null) return;
    if (focusSecLeft <= 0) {
      setFocusSecLeft(null);
      addToast({ type: 'success', title: 'Focus timer', message: COPY.player.focusEnded });
      return;
    }
    const id = window.setTimeout(() => setFocusSecLeft((s) => (s != null ? s - 1 : null)), 1000);
    return () => clearTimeout(id);
  }, [focusSecLeft, addToast]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const reasons = useMemo(() => {
    if (!currentSong) return [];
    if (Array.isArray(currentSong.reasons) && currentSong.reasons.length > 0) {
      return currentSong.reasons;
    }
    const matched = suggestions.find((s) => s.song_id === currentSong.song_id);
    return Array.isArray(matched?.reasons) ? matched.reasons : [];
  }, [currentSong, suggestions]);

  // 32-bar waveform canvas: uses AnalyserNode when CORS-safe, otherwise smooth energy-driven bars
  useEffect(() => {
    if (!open || !currentSong) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const moodHex = MOOD_META[currentMood]?.color || '#2dd4bf';
    const engine = engineForSong(currentSong);
    const analyser = engine === 'html5' ? tryGetAnalyser(audioEngine.getElement()) : null;
    const freqData = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;

    const energy = Math.min(1, Math.max(0.15, Number(currentSong.energy ?? 0.55)));
    const tempo = Math.min(180, Math.max(60, Number(currentSong.tempo ?? 100)));
    const speed = (tempo / 95) * (0.7 + energy * 0.8);

    let raf = 0;
    const draw = (now: number) => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      if (analyser && freqData && isPlaying) {
        analyser.getByteFrequencyData(freqData);
      }

      const gap = 4;
      const barW = Math.max(3, (w - gap * (BAR_COUNT - 1)) / BAR_COUNT);
      const t = now * 0.003 * speed;

      for (let i = 0; i < BAR_COUNT; i++) {
        let ratio = 0.16;
        if (isPlaying && !reducedMotion) {
          if (analyser && freqData && freqData.length > 0) {
            const bin = Math.min(freqData.length - 1, Math.floor((i / BAR_COUNT) * freqData.length));
            ratio = Math.max(0.14, freqData[bin] / 255);
          } else {
            const waveA = Math.sin(t + i * 0.45);
            const waveB = Math.cos(t * 0.7 - i * 0.28);
            ratio = 0.2 + (0.35 + energy * 0.45) * (0.5 + 0.28 * waveA + 0.22 * waveB);
          }
        } else if (isPlaying && reducedMotion) {
          ratio = 0.35 + energy * 0.3;
        }
        const barH = Math.max(4, Math.min(h - 2, ratio * (h - 2)));
        const x = i * (barW + gap);
        const y = (h - barH) / 2;
        ctx.fillStyle = moodHex;
        ctx.globalAlpha = isPlaying ? 0.85 : 0.35;
        ctx.beginPath();
        ctx.roundRect(x, y, barW, barH, barW / 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (isPlaying && !reducedMotion) {
        raf = window.requestAnimationFrame(draw);
      }
    };

    draw(performance.now());
    if (isPlaying && !reducedMotion) {
      raf = window.requestAnimationFrame(draw);
    }
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [open, currentSong, isPlaying, currentMood]);

  if (!open || !currentSong) return null;

  const isYoutube = engineForSong(currentSong) === 'youtube';
  const creditUrl = currentSong.source_url || currentSong.external_url || null;
  const duration = Math.max(1, Number(currentSong.duration_sec || 180));
  const moodGlow = MOOD_COORDINATES[currentMood]?.bgGlow || MOOD_COORDINATES.calm.bgGlow;

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    if (t) touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    const t = e.changedTouches[0];
    touchStartRef.current = null;
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (dy > 75 && Math.abs(dy) > Math.abs(dx)) {
      onClose();
    } else if (dx < -65 && Math.abs(dx) > Math.abs(dy)) {
      skipSong();
    } else if (dx > 65 && Math.abs(dx) > Math.abs(dy)) {
      previousSong();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Now Playing"
      className="fixed inset-0 z-50 bg-zinc-950 text-zinc-100 overflow-y-auto"
    >
      {/* Mood backdrop glow */}
      <div
        className={`pointer-events-none fixed inset-0 bg-gradient-to-b ${moodGlow} opacity-40 transition-all duration-300`}
      />

      <div
        className="relative z-10 max-w-3xl mx-auto px-4 sm:px-6 pt-5 pb-14 safe-top safe-bottom space-y-6"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            aria-label={t('player.back')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/80 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            <ChevronDown className="w-4 h-4" />
            <span>{t('player.back')}</span>
          </button>

          <span className={`px-2.5 py-1 text-xs font-medium rounded-full border ${sourceBadgeClass}`}>
            {sourceLabel}
          </span>

          <div className="flex items-center gap-2">
            <AddToPlaylistButton song={currentSong} />
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              aria-label="Share with friend"
              title="Share with friend"
              className="p-2 rounded-xl border border-zinc-800 bg-zinc-900/80 text-zinc-300 hover:text-teal-300 hover:border-teal-400/50"
            >
              <Send className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onOpenReport}
              aria-label="Report this track"
              title="Report this track"
              className="p-2 rounded-xl border border-zinc-800 bg-zinc-900/80 text-zinc-400 hover:text-rose-300 hover:border-rose-500/40"
            >
              <Flag className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Artwork + Title + Waveform */}
        <div className="flex flex-col items-center text-center space-y-4 pt-1">
          <div className="w-56 h-56 sm:w-72 sm:h-72 rounded-3xl overflow-hidden border border-zinc-800 bg-zinc-900 shadow-2xl flex items-center justify-center relative">
            <CoverArt src={currentSong.cover_url} iconClassName="w-16 h-16 text-zinc-600" />
          </div>

          <div className="w-full max-w-md space-y-1">
            <h2 className="text-xl sm:text-2xl font-bold text-white truncate" dir="auto">
              {currentSong.title}
            </h2>
            <p className="text-sm text-zinc-400 truncate" dir="auto">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  openArtistPage({
                    artistId: currentSong.artist_id,
                    artistName: currentSong.artist || t('player.unknownArtist'),
                  });
                }}
                className="hover:text-teal-300 hover:underline focus:outline-none focus:text-teal-300"
              >
                {currentSong.artist || t('player.unknownArtist')}
              </button>
              {currentSong.genre ? ` · ${currentSong.genre}` : ''}
            </p>
          </div>

          {/* 32-bar Waveform */}
          <div className="w-full max-w-md px-2">
            <canvas
              ref={canvasRef}
              width={320}
              height={48}
              aria-label="Audio waveform"
              className="w-full h-12"
            />
          </div>

          {/* Seek bar */}
          <div className="w-full max-w-md space-y-1.5">
            <input
              type="range"
              min={0}
              max={duration}
              value={Math.min(progressSec, duration)}
              onChange={(e) => seekSong(Number(e.target.value))}
              aria-label="Seek position"
              className="w-full h-1.5 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-teal-400"
            />
            <div className="flex justify-between text-xs font-mono text-zinc-400 tabular-nums">
              <span>{formatTime(progressSec)}</span>
              <span>{formatTime(duration)}</span>
            </div>
          </div>

          {/* Primary controls */}
          <div className="flex items-center justify-center gap-5">
            <button
              type="button"
              onClick={() => { seekSong(0); resumeSong(); }}
              aria-label="Replay song"
              title="Replay"
              className="p-2.5 rounded-full text-zinc-400 hover:text-white hover:bg-zinc-800/80 transition"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={previousSong}
              aria-label="Previous song"
              title="Previous"
              className="p-3 rounded-full text-zinc-200 hover:bg-zinc-800/80 transition"
            >
              <SkipBack className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={isPlaying ? pauseSong : resumeSong}
              aria-label={isBuffering ? 'Buffering' : isPlaying ? 'Pause' : 'Play'}
              className="w-14 h-14 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 flex items-center justify-center shadow-lg active:scale-95 transition"
            >
              {isBuffering ? (
                <Loader2 className="w-6 h-6 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-6 h-6 fill-current" />
              ) : (
                <Play className="w-6 h-6 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={skipSong}
              aria-label="Skip song"
              title="Next"
              className="p-3 rounded-full text-zinc-200 hover:bg-zinc-800/80 transition"
            >
              <SkipForward className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => setVolume(volume > 0 ? 0 : 0.65)}
              aria-label={volume === 0 ? 'Unmute' : 'Mute'}
              className="p-2.5 rounded-full text-zinc-400 hover:text-white hover:bg-zinc-800/80 transition"
            >
              {volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>

          <p className="text-[11px] text-zinc-500">
            {t('player.swipeHint')}
          </p>

          {/* B57: Action row (Like, More/Less like this, Sleep Timer, Focus Timer) */}
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              aria-pressed={likedIds.has(currentSong.song_id)}
              onClick={() => {
                const already = likedIds.has(currentSong.song_id);
                setLikedIds((prev) => {
                  const next = new Set(prev);
                  if (already) next.delete(currentSong.song_id);
                  else next.add(currentSong.song_id);
                  return next;
                });
                if (!already) {
                  tapHaptic();
                  void rateSong(currentSong.song_id, 5, currentSong.suggestion_id || null);
                  if (claimFirstMilestone('first_like')) {
                    addToast({ type: 'success', title: 'First like saved', message: COPY.milestones.firstLike });
                  }
                }
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                likedIds.has(currentSong.song_id)
                  ? 'border-rose-400/50 bg-rose-500/15 text-rose-300 shadow-[0_0_16px_-4px_rgba(251,113,133,0.5)]'
                  : 'border-zinc-800 bg-zinc-900/70 text-zinc-200 hover:border-rose-400/40'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${likedIds.has(currentSong.song_id) ? 'fill-current' : ''}`} />
              <span>{likedIds.has(currentSong.song_id) ? 'Liked' : 'Like'}</span>
            </button>

            <button
              type="button"
              disabled={tasteBusy !== null}
              onClick={async () => {
                setTasteBusy('more');
                try {
                  await feedbackApi.taste({ songId: currentSong.song_id, direction: 'more' });
                  addToast({ type: 'success', title: 'Taste tuned', message: COPY.player.moreLikeThis });
                } catch {
                  addToast({ type: 'info', title: 'Taste tuned', message: COPY.player.moreLikeThis });
                } finally {
                  setTasteBusy(null);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/70 hover:border-teal-500/40 px-3 py-1.5 text-xs font-medium text-zinc-200 disabled:opacity-50 transition"
            >
              <ThumbsUp className="w-3.5 h-3.5 text-teal-400" />
              <span>More like this</span>
            </button>

            <button
              type="button"
              disabled={tasteBusy !== null}
              onClick={async () => {
                setTasteBusy('less');
                try {
                  await feedbackApi.taste({ songId: currentSong.song_id, direction: 'less' });
                  addToast({ type: 'info', title: 'Taste tuned', message: COPY.player.lessLikeThis });
                } catch {
                  addToast({ type: 'info', title: 'Taste tuned', message: COPY.player.lessLikeThis });
                } finally {
                  setTasteBusy(null);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/70 hover:border-amber-500/40 px-3 py-1.5 text-xs font-medium text-zinc-200 disabled:opacity-50 transition"
            >
              <ThumbsDown className="w-3.5 h-3.5 text-amber-400" />
              <span>Less like this</span>
            </button>

            {/* Sleep Timer */}
            <div className="relative">
              <button
                type="button"
                aria-expanded={sleepMenuOpen}
                onClick={() => {
                  setSleepMenuOpen((o) => !o);
                  setFocusMenuOpen(false);
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  sleepSecLeft !== null || sleepEndOfTrack
                    ? 'border-indigo-400/50 bg-indigo-500/15 text-indigo-200'
                    : 'border-zinc-800 bg-zinc-900/70 text-zinc-200 hover:border-zinc-600'
                }`}
              >
                <Moon className="w-3.5 h-3.5 text-indigo-300" />
                <span>
                  {sleepEndOfTrack
                    ? 'End of track'
                    : sleepSecLeft !== null
                      ? `Sleep ${formatCountdown(sleepSecLeft)}`
                      : 'Sleep timer'}
                </span>
              </button>
              {sleepMenuOpen && (
                <div className="absolute bottom-full mb-2 start-0 w-44 rounded-xl border border-zinc-800 bg-zinc-900 p-1.5 shadow-2xl z-20 text-start">
                  {SLEEP_PRESETS_MIN.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setSleepEndOfTrack(false);
                        setSleepSecLeft(m * 60);
                        setSleepMenuOpen(false);
                        addToast({ type: 'info', title: `Sleep timer: ${m} min`, message: COPY.player.sleepSet });
                      }}
                      className="w-full px-3 py-1.5 rounded-lg text-xs text-zinc-200 hover:bg-zinc-800 text-start"
                    >
                      {m} minutes
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setSleepSecLeft(null);
                      setSleepEndOfTrack(true);
                      setSleepMenuOpen(false);
                    }}
                    className="w-full px-3 py-1.5 rounded-lg text-xs text-zinc-200 hover:bg-zinc-800 text-start"
                  >
                    End of track
                  </button>
                  {(sleepSecLeft !== null || sleepEndOfTrack) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSleepSecLeft(null);
                        setSleepEndOfTrack(false);
                        setVolume(sleepBaseVolRef.current || 0.65);
                        setSleepMenuOpen(false);
                      }}
                      className="w-full px-3 py-1.5 rounded-lg text-xs text-rose-300 hover:bg-zinc-800 text-start border-t border-zinc-800 mt-1"
                    >
                      Turn off
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Focus Pomodoro Timer */}
            <div className="relative">
              <button
                type="button"
                aria-expanded={focusMenuOpen}
                onClick={() => {
                  setFocusMenuOpen((o) => !o);
                  setSleepMenuOpen(false);
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  focusSecLeft !== null
                    ? 'border-teal-400/50 bg-teal-500/15 text-teal-200'
                    : 'border-zinc-800 bg-zinc-900/70 text-zinc-200 hover:border-zinc-600'
                }`}
              >
                <Timer className="w-3.5 h-3.5 text-teal-300" />
                <span>{focusSecLeft !== null ? `Focus ${formatCountdown(focusSecLeft)}` : 'Focus timer'}</span>
              </button>
              {focusMenuOpen && (
                <div className="absolute bottom-full mb-2 end-0 w-40 rounded-xl border border-zinc-800 bg-zinc-900 p-1.5 shadow-2xl z-20 text-start">
                  {FOCUS_PRESETS_MIN.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setFocusSecLeft(m * 60);
                        setFocusMenuOpen(false);
                        addToast({ type: 'info', title: `Focus timer: ${m} min`, message: COPY.player.focusSet });
                      }}
                      className="w-full px-3 py-1.5 rounded-lg text-xs text-zinc-200 hover:bg-zinc-800 text-start"
                    >
                      {m} min focus
                    </button>
                  ))}
                  {focusSecLeft !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        setFocusSecLeft(null);
                        setFocusMenuOpen(false);
                      }}
                      className="w-full px-3 py-1.5 rounded-lg text-xs text-rose-300 hover:bg-zinc-800 text-start border-t border-zinc-800 mt-1"
                    >
                      Turn off
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Song Journal Note */}
            <button
              type="button"
              onClick={() => setNoteOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/70 hover:border-teal-500/40 px-3 py-1.5 text-xs font-medium text-zinc-200 transition"
            >
              <PenLine className="w-3.5 h-3.5 text-teal-400" />
              <span>Add a note</span>
            </button>
          </div>

          {/* Source & Licence attribution */}
          {(!isYoutube || creditUrl) && (
            <div className="text-xs text-zinc-400 flex flex-wrap items-center justify-center gap-1.5">
              <span>
                {currentSong.attribution_text ||
                  `${currentSong.artist || 'Artist'}${currentSong.license ? ` · ${currentSong.license}` : ''}`}
              </span>
              {creditUrl && (
                <a
                  href={creditUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-teal-400 hover:underline"
                >
                  {currentSong.license || `Open on ${sourceLabel}`}
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          {!simple && currentSong.energy != null && (
            <p className="text-[11px] font-mono text-zinc-500">
              {currentSong.tempo} BPM · Energy {(currentSong.energy * 100).toFixed(0)}% · Happiness {(currentSong.happiness * 100).toFixed(0)}%
            </p>
          )}
        </div>

        {/* Lyrics toggle & LRCLIB panel */}
        <div className="space-y-3">
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => setLyricsOpen((o) => !o)}
              aria-expanded={lyricsOpen}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/70 hover:border-teal-500/40 px-3.5 py-2 text-xs font-semibold text-zinc-200 transition"
            >
              <AlignLeft className="w-3.5 h-3.5 text-teal-400" />
              <span>{lyricsOpen ? t('player.hideLyrics') : t('player.showLyrics')}</span>
            </button>
          </div>
          {lyricsOpen && (
            <LyricsPanel
              title={currentSong.title}
              artist={currentSong.artist}
              durationSec={currentSong.duration_sec}
              progressSec={progressSec}
              onSeek={seekSong}
            />
          )}
        </div>

        {/* Why this song */}
        {reasons.length > 0 && (
          <section className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
              <Sparkles className="w-4 h-4 text-teal-400" />
              <span>{t('player.whyThisSong')}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {reasons.map((r: any, idx: number) => (
                <span
                  key={r.reason_id || idx}
                  className="px-2.5 py-1 rounded-full text-xs bg-zinc-800 text-zinc-200 border border-zinc-700/70"
                >
                  {r.reason_text}
                </span>
              ))}
            </div>
          </section>
        )}

        {/* Mid-play Listening Goal switcher (B4) */}
        <section className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4">
          <GoalSelector
            value={listeningGoal}
            onChange={setListeningGoal}
            loading={goalRefreshing}
            compact
            label="Listening goal (switches upcoming queue without stopping track)"
          />
        </section>

        {/* Up Next Brain pick (B63) */}
        {upNext?.next_song && (
          <UpNextCard
            upNext={upNext}
            onPlayNow={playUpNextNow}
            onSkip={() => void dismissUpNext(false)}
            onNotForMe={() => void dismissUpNext(true)}
          />
        )}

        {/* Similar tracks */}
        <SimilarTracks />
      </div>

      <SongNoteModal
        open={noteOpen}
        song={currentSong ? { song_id: currentSong.song_id, title: currentSong.title, artist: currentSong.artist } : null}
        defaultMood={currentMood}
        onClose={() => setNoteOpen(false)}
      />

      <ShareWithFriendModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        itemType="song"
        itemId={currentSong.song_id}
        itemTitle={currentSong.title}
      />
    </div>
  );
};
