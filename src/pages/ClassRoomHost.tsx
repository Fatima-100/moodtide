import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Loader2,
  Lock,
  Music2,
  Pause,
  Play,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Square,
  Unlock,
  UserMinus,
  Users,
  Volume2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  classRoomsApi,
  type ClassRoomSong,
  type ClassRoomState,
} from '../lib/api';
import { buildDeterministicQrMatrix } from '../lib/qrSvg';
import { MOOD_KEYS, MOOD_META, type MoodType } from '../lib/mood';
import { useFeatureFlags } from '../hooks/useFeatureFlags';
import { CoverArt } from '../components/CoverArt';

const HOST_ROOM_STORAGE_KEY = 'moodtide_host_class_room_v1';

interface StoredHostRoom {
  room_id: string;
  code: string;
}

const DEMO_CROWD_STATE = (code: string, roomId: string): ClassRoomState => ({
  room_id: roomId,
  code,
  status: 'open',
  max_guests: 60,
  expires_at: new Date(Date.now() + 90 * 60 * 1000).toISOString(),
  vote_count: 15,
  waiting_for_more: false,
  message: null,
  blend: {
    mood: 'happy',
    avg_energy: 68,
    class_satisfaction: 84,
    mood_counts: { happy: 6, calm: 4, energetic: 3, sad: 1, stressed: 1 },
  },
  recommended_songs: [],
  guests: [
    'Calm Otter', 'Bright Falcon', 'Gentle Cedar', 'Sunny Sparrow', 'Kind River',
    'Swift Robin', 'Warm Pine', 'Quiet Heron', 'Lively Finches', 'Clear Meadow',
    'Soft Willow', 'Bold Lynx', 'Steady Brook', 'Cheerful Lark', 'Mellow Breeze',
  ].map((name, i) => ({
    guest_id: `sim_guest_${i + 1}`,
    guest_name: `${name} (sim)`,
    voted_at: new Date(Date.now() - i * 15000).toISOString(),
  })),
});

interface ClassRoomHostProps {
  onOpenAuth?: () => void;
}

/**
 * CR12, CR15, CR16, CR21: Host big-screen Class Mood Room page.
 * - Designed for 1920x1080 and 1280x720 classroom projectors.
 * - High-contrast QR code (using existing qrSvg helper), live bubble cloud, mood split bar, satisfaction meter.
 * - Host-only gradual music playback: blend shifts queue the next track without cutting the current song.
 * - Refresh restores the same live room from sessionStorage.
 * - Includes clearly labelled "Demo crowd (15 simulated)" backup mode (CR21).
 */
export const ClassRoomHost: React.FC<ClassRoomHostProps> = ({ onOpenAuth }) => {
  const { isAuthenticated, currentSong, isPlaying, playSong, pauseSong, resumeSong, addToast } = useApp();
  const { flags: featureFlags, loading: flagsLoading } = useFeatureFlags();

  const [roomState, setRoomState] = useState<ClassRoomState | null>(null);
  const [creating, setCreating] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [copied, setCopied] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // CR16: Local host playback & blending controls
  const [blendingPaused, setBlendingPaused] = useState(false);
  const [mixFrozen, setMixFrozen] = useState(false);
  const [frozenState, setFrozenState] = useState<ClassRoomState | null>(null);
  const [musicStarted, setMusicStarted] = useState(false);
  const [pendingNextSong, setPendingNextSong] = useState<{ song: ClassRoomSong; mood: MoodType } | null>(null);
  const [demoCrowdActive, setDemoCrowdActive] = useState(false);

  const lastBlendedMoodRef = useRef<string | null>(null);
  const sseRef = useRef<EventSource | null>(null);
  const pollRef = useRef<number | null>(null);

  const clearStoredRoom = () => {
    try {
      sessionStorage.removeItem(HOST_ROOM_STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  const saveStoredRoom = (data: StoredHostRoom) => {
    try {
      sessionStorage.setItem(HOST_ROOM_STORAGE_KEY, JSON.stringify(data));
    } catch {
      // ignore
    }
  };

  const applyIncomingState = useCallback(
    (next: ClassRoomState) => {
      if (next.status === 'ended') {
        clearStoredRoom();
        setRoomState(next);
        return;
      }
      setRoomState(next);
      if (!blendingPaused && !mixFrozen) {
        setFrozenState(next);
      }
    },
    [blendingPaused, mixFrozen],
  );

  // CR16: Restore active room on page refresh
  useEffect(() => {
    if (!isAuthenticated || flagsLoading) {
      setRestoring(false);
      return;
    }
    if (!featureFlags.class_mood_room) {
      setRestoring(false);
      return;
    }
    let alive = true;
    try {
      const raw = sessionStorage.getItem(HOST_ROOM_STORAGE_KEY);
      if (!raw) {
        setRestoring(false);
        return;
      }
      const saved = JSON.parse(raw) as StoredHostRoom;
      if (!saved?.room_id) {
        setRestoring(false);
        return;
      }
      classRoomsApi
        .getState(saved.room_id)
        .then((st) => {
          if (!alive) return;
          if (st && st.status !== 'ended') {
            setRoomState(st);
            setFrozenState(st);
          } else {
            clearStoredRoom();
          }
        })
        .catch(() => {
          if (alive) clearStoredRoom();
        })
        .finally(() => {
          if (alive) setRestoring(false);
        });
    } catch {
      setRestoring(false);
    }
    return () => {
      alive = false;
    };
  }, [featureFlags.class_mood_room, flagsLoading, isAuthenticated]);

  // CR09: Live SSE updates with graceful 4s polling fallback
  useEffect(() => {
    const roomId = roomState?.room_id;
    const isEnded = roomState?.status === 'ended';
    if (!roomId || isEnded || demoCrowdActive || roomId.startsWith('sim_')) {
      sseRef.current?.close();
      sseRef.current = null;
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
      return;
    }

    const startPolling = () => {
      if (pollRef.current !== null) return;
      pollRef.current = window.setInterval(() => {
        classRoomsApi
          .getState(roomId)
          .then((st) => {
            if (st) applyIncomingState(st);
          })
          .catch(() => {});
      }, 4000);
    };

    // SEC-06: Authenticate EventSource with HttpOnly session cookie (no session token in URL or localStorage).
    if (typeof EventSource !== 'undefined') {
      try {
        const es = new EventSource(classRoomsApi.eventsUrl(roomId), { withCredentials: true });
        sseRef.current = es;
        es.addEventListener('state', (ev) => {
          try {
            const parsed = JSON.parse((ev as MessageEvent).data) as ClassRoomState;
            applyIncomingState(parsed);
          } catch {
            // ignore malformed event
          }
        });
        es.onerror = () => {
          es.close();
          sseRef.current = null;
          startPolling();
        };
      } catch {
        startPolling();
      }
    } else {
      startPolling();
    }

    return () => {
      sseRef.current?.close();
      sseRef.current = null;
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [applyIncomingState, demoCrowdActive, roomState?.room_id, roomState?.status]);

  // Displayed state respects Pause Blending / Freeze Mix and Demo Crowd
  const displayedState: ClassRoomState | null = useMemo(() => {
    if (demoCrowdActive) {
      return DEMO_CROWD_STATE(roomState?.code || 'DEMO15', roomState?.room_id || 'sim_demo_room');
    }
    if ((blendingPaused || mixFrozen) && frozenState) {
      return {
        ...frozenState,
        status: roomState?.status || frozenState.status,
        vote_count: roomState?.vote_count ?? frozenState.vote_count,
        guests: roomState?.guests ?? frozenState.guests,
      };
    }
    return roomState;
  }, [blendingPaused, demoCrowdActive, frozenState, mixFrozen, roomState]);

  // CR15: Queue next track on mood blend shift without cutting the currently playing song
  useEffect(() => {
    const blendMood = displayedState?.blend?.mood;
    const songs = displayedState?.recommended_songs || [];
    if (!blendMood || songs.length === 0 || blendingPaused || mixFrozen) return;
    if (lastBlendedMoodRef.current && lastBlendedMoodRef.current !== blendMood && musicStarted) {
      const candidate = songs.find((s) => s.song_id !== currentSong?.song_id) || songs[0];
      if (candidate) {
        setPendingNextSong({ song: candidate, mood: blendMood });
      }
    }
    lastBlendedMoodRef.current = blendMood;
  }, [blendingPaused, currentSong?.song_id, displayedState?.blend?.mood, displayedState?.recommended_songs, mixFrozen, musicStarted]);

  useEffect(() => {
    const onPlayEnded = () => {
      if (!musicStarted || mixFrozen) return;
      if (pendingNextSong) {
        playSong(pendingNextSong.song as any, 'class_room');
        setPendingNextSong(null);
        return;
      }
      const songs = displayedState?.recommended_songs || [];
      const next = songs.find((s) => s.song_id !== currentSong?.song_id) || songs[0];
      if (next) {
        playSong(next as any, 'class_room');
      }
    };
    window.addEventListener('moodtide:play-ended', onPlayEnded);
    return () => window.removeEventListener('moodtide:play-ended', onPlayEnded);
  }, [currentSong?.song_id, displayedState?.recommended_songs, mixFrozen, musicStarted, pendingNextSong, playSong]);

  const handleCreateRoom = async () => {
    if (creating) return;
    setCreating(true);
    setDemoCrowdActive(false);
    try {
      const created = await classRoomsApi.create(60);
      saveStoredRoom({ room_id: created.room_id, code: created.code });
      const initial: ClassRoomState = {
        room_id: created.room_id,
        code: created.code,
        status: created.status,
        max_guests: created.max_guests,
        expires_at: created.expires_at,
        vote_count: 0,
        waiting_for_more: true,
        message: 'Waiting for at least 3 votes before showing group mood totals.',
        blend: null,
        recommended_songs: [],
        guests: [],
      };
      setRoomState(initial);
      setFrozenState(initial);
      addToast({ type: 'success', title: 'Class Mood Room ready', message: `Code: ${created.code}` });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: err?.status === 402 ? 'Daily room limit reached' : 'Could not create room',
        message: err?.message || 'Free plan allows 1 Class Mood Room per day.',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleToggleLock = async () => {
    if (!roomState || demoCrowdActive || busyAction) return;
    const nextLocked = roomState.status !== 'locked';
    setBusyAction('lock');
    try {
      await classRoomsApi.lock(roomState.room_id, nextLocked);
      setRoomState((prev) => (prev ? { ...prev, status: nextLocked ? 'locked' : 'open' } : prev));
    } catch (err: any) {
      addToast({ type: 'error', title: 'Could not update lock', message: err?.message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveGuest = async (guestId: string, guestName: string) => {
    if (!roomState || demoCrowdActive || busyAction) return;
    setBusyAction(`rm_${guestId}`);
    try {
      await classRoomsApi.removeGuest(roomState.room_id, guestId);
      setRoomState((prev) =>
        prev ? { ...prev, guests: (prev.guests || []).filter((g) => g.guest_id !== guestId) } : prev,
      );
      addToast({ type: 'info', title: 'Guest removed', message: `${guestName} was removed from the room.` });
    } catch (err: any) {
      addToast({ type: 'error', title: 'Could not remove guest', message: err?.message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleEndRoom = async () => {
    if (demoCrowdActive && !roomState) {
      setDemoCrowdActive(false);
      return;
    }
    if (!roomState || busyAction) return;
    setBusyAction('end');
    try {
      if (!roomState.room_id.startsWith('sim_')) {
        await classRoomsApi.end(roomState.room_id);
      }
      clearStoredRoom();
      setDemoCrowdActive(false);
      setRoomState(null);
      setFrozenState(null);
      setMusicStarted(false);
      setPendingNextSong(null);
      pauseSong();
      addToast({ type: 'info', title: 'Class Mood Room ended', message: 'The join code is no longer active.' });
    } catch (err: any) {
      addToast({ type: 'error', title: 'Could not end room', message: err?.message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartHostMusic = () => {
    const songs = displayedState?.recommended_songs || [];
    if (songs.length === 0) {
      addToast({
        type: 'info',
        title: 'Waiting for tracks',
        message: 'Once at least 3 votes arrive, recommended tracks will appear here.',
      });
      return;
    }
    setMusicStarted(true);
    playSong(songs[0] as any, 'class_room');
  };

  const joinUrl = useMemo(() => {
    const code = displayedState?.code || '';
    if (!code) return '';
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://moodtide.app';
    return `${origin}/join/${encodeURIComponent(code)}`;
  }, [displayedState?.code]);

  const qrMatrix = useMemo(() => (joinUrl ? buildDeterministicQrMatrix(joinUrl, 25) : []), [joinUrl]);

  const handleCopyLink = async () => {
    if (!joinUrl) return;
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      addToast({ type: 'info', title: 'Join link', message: joinUrl });
    }
  };

  if (flagsLoading || restoring) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-16 flex items-center justify-center">
        <Loader2 className="w-7 h-7 text-teal-400 animate-spin" />
      </div>
    );
  }

  if (!featureFlags.class_mood_room) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <div className="lg-shell rounded-3xl p-8 space-y-3">
          <Users className="w-10 h-10 text-zinc-400 mx-auto" />
          <h1 className="text-xl font-extrabold text-white">Class Mood Room is turned off</h1>
          <p className="text-sm text-zinc-400">
            Enable <code className="text-teal-300">FEATURE_CLASS_MOOD_ROOM=true</code> on the server to open live classroom rooms.
          </p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <div className="lg-shell rounded-3xl p-8 space-y-4">
          <Users className="w-10 h-10 text-teal-400 mx-auto" />
          <h1 className="text-2xl font-extrabold text-white">Host a Class Mood Room</h1>
          <p className="text-sm text-zinc-300">
            Sign in as a host to project a QR code and blend everyone’s anonymous mood votes into one playlist. Guests never need an account.
          </p>
          {onOpenAuth && (
            <button
              type="button"
              onClick={onOpenAuth}
              className="rounded-full bg-teal-500 hover:bg-teal-400 text-zinc-950 font-extrabold px-6 py-3 text-sm"
            >
              Sign in to host
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!displayedState) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 space-y-6">
        <div className="lg-shell rounded-3xl p-8 sm:p-10 text-center space-y-5">
          <div className="inline-flex items-center gap-2 rounded-full bg-teal-500/15 border border-teal-400/35 px-3.5 py-1 text-xs font-bold text-teal-200">
            <Users className="w-4 h-4" />
            Live Classroom Mode · Anonymous &amp; Projector-Ready
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
            Class Mood Room
          </h1>
          <p className="text-sm sm:text-base text-zinc-300 max-w-xl mx-auto leading-relaxed">
            Share a 6-character code or QR code on the projector. Up to 60 guests join with zero sign-in and pick a mood on their phones. Totals stay hidden until at least 3 people vote, and music plays only on your host device.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={handleCreateRoom}
              disabled={creating}
              data-testid="create-class-room-btn"
              className="min-h-[48px] rounded-full bg-teal-500 hover:bg-teal-400 text-zinc-950 font-extrabold px-7 py-3 text-sm sm:text-base flex items-center gap-2 disabled:opacity-60"
            >
              {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />}
              Start Class Mood Room
            </button>
            <button
              type="button"
              onClick={() => setDemoCrowdActive(true)}
              data-testid="demo-crowd-btn"
              className="min-h-[48px] rounded-full border border-amber-400/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 font-bold px-5 py-3 text-sm flex items-center gap-2"
            >
              <Sparkles className="w-4 h-4" />
              Demo crowd (15 simulated)
            </button>
          </div>
          <p className="text-xs text-zinc-400">
            Free plan: 1 class room per day (90-minute lifetime) · Premium: unlimited · Zero guest text or PII stored.
          </p>
        </div>
      </div>
    );
  }

  const blend = displayedState.blend;
  const totalVotes = displayedState.vote_count || 0;
  const counts = blend?.mood_counts || {};
  const maxCount = Math.max(1, ...MOOD_KEYS.map((m) => Number(counts[m] || 0)));

  return (
    <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-5 space-y-5" data-testid="class-room-host">
      {/* Top banner & host controls (CR16) */}
      <div className="lg-shell rounded-3xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl sm:text-2xl font-extrabold text-white">Class Mood Room</h1>
          <span
            className={`rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider border ${
              displayedState.status === 'locked'
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                : 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
            }`}
          >
            {displayedState.status === 'locked' ? 'Locked' : 'Open'}
          </span>
          <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-white" data-testid="host-vote-count">
            {totalVotes} / {displayedState.max_guests} voted
          </span>
          {demoCrowdActive && (
            <span
              data-testid="demo-crowd-badge"
              className="rounded-full bg-amber-500/25 border border-amber-400/60 px-3 py-1 text-xs font-extrabold text-amber-100 uppercase tracking-wider"
            >
              Demo crowd · simulated (15)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setDemoCrowdActive((v) => !v)}
            className="min-h-[40px] rounded-full border border-amber-400/40 bg-amber-500/10 hover:bg-amber-500/20 px-3.5 text-xs font-bold text-amber-200 inline-flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {demoCrowdActive ? 'Exit demo crowd' : 'Demo crowd'}
          </button>
          <button
            type="button"
            onClick={handleToggleLock}
            disabled={demoCrowdActive || busyAction === 'lock'}
            data-testid="host-lock-btn"
            className="min-h-[40px] rounded-full border border-white/15 bg-white/5 hover:bg-white/10 px-3.5 text-xs font-bold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {displayedState.status === 'locked' ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            {displayedState.status === 'locked' ? 'Unlock' : 'Lock room'}
          </button>
          <button
            type="button"
            onClick={() => {
              setBlendingPaused((v) => {
                const next = !v;
                if (next && roomState) setFrozenState(roomState);
                return next;
              });
            }}
            data-testid="host-pause-blend-btn"
            aria-pressed={blendingPaused}
            className={`min-h-[40px] rounded-full border px-3.5 text-xs font-bold inline-flex items-center gap-1.5 ${
              blendingPaused
                ? 'border-sky-400 bg-sky-500/20 text-sky-100'
                : 'border-white/15 bg-white/5 hover:bg-white/10 text-white'
            }`}
          >
            <Pause className="w-3.5 h-3.5" />
            {blendingPaused ? 'Resume blend' : 'Pause blend'}
          </button>
          <button
            type="button"
            onClick={() => {
              setMixFrozen((v) => {
                const next = !v;
                if (next && roomState) setFrozenState(roomState);
                return next;
              });
            }}
            data-testid="host-freeze-mix-btn"
            aria-pressed={mixFrozen}
            className={`min-h-[40px] rounded-full border px-3.5 text-xs font-bold inline-flex items-center gap-1.5 ${
              mixFrozen
                ? 'border-indigo-400 bg-indigo-500/20 text-indigo-100'
                : 'border-white/15 bg-white/5 hover:bg-white/10 text-white'
            }`}
          >
            <Snowflake className="w-3.5 h-3.5" />
            {mixFrozen ? 'Unfreeze mix' : 'Freeze mix'}
          </button>
          <button
            type="button"
            onClick={handleEndRoom}
            disabled={busyAction === 'end'}
            data-testid="host-end-room-btn"
            className="min-h-[40px] rounded-full border border-rose-400/50 bg-rose-500/20 hover:bg-rose-500/30 px-4 text-xs font-extrabold text-rose-100 inline-flex items-center gap-1.5"
          >
            <Square className="w-3 h-3 fill-current" />
            End room
          </button>
        </div>
      </div>

      {/* Main Projector Grid: QR on left, Live Mood Cloud + Satisfaction in center/right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Large QR Code + Join Code */}
        <div className="lg:col-span-4 lg-shell rounded-3xl p-6 flex flex-col items-center justify-center text-center space-y-4">
          <p className="text-xs sm:text-sm font-bold uppercase tracking-widest text-teal-300">
            Scan to join · No sign-in
          </p>
          <div className="rounded-3xl bg-white p-4 shadow-xl" data-testid="class-room-qr">
            <svg
              viewBox={`0 0 ${qrMatrix.length} ${qrMatrix.length}`}
              className="w-52 h-52 sm:w-64 sm:h-64"
              role="img"
              aria-label={`QR code to join class room ${displayedState.code}`}
            >
              <rect width={qrMatrix.length} height={qrMatrix.length} fill="#ffffff" />
              {qrMatrix.map((row, r) =>
                row.map((cell, c) =>
                  cell ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#09090b" /> : null,
                ),
              )}
            </svg>
          </div>
          <div className="space-y-1">
            <p className="text-xs text-zinc-400 uppercase tracking-wider">Room code</p>
            <p
              data-testid="class-room-code"
              className="text-4xl sm:text-5xl font-mono font-black tracking-[0.22em] text-white"
            >
              {displayedState.code}
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 hover:bg-white/10 px-4 py-2 text-xs font-semibold text-zinc-200 max-w-full"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> : <Copy className="w-3.5 h-3.5 shrink-0" />}
            <span className="truncate">{joinUrl}</span>
          </button>
          <p className="text-xs text-zinc-400 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-teal-400 shrink-0" />
            Anonymous · Totals appear once 3+ people vote
          </p>
        </div>

        {/* Center/Right: Live Bubble Cloud, Split Bar, Satisfaction, Now Playing */}
        <div className="lg:col-span-8 space-y-5">
          {displayedState.waiting_for_more || !blend ? (
            <div
              data-testid="waiting-for-more-card"
              className="lg-shell rounded-3xl p-10 sm:p-14 text-center space-y-4 min-h-[340px] flex flex-col items-center justify-center"
            >
              <ShieldCheck className="w-12 h-12 text-teal-400" />
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white">
                Waiting for more votes ({totalVotes} / 3)
              </h2>
              <p className="text-sm sm:text-base text-zinc-300 max-w-md">
                {displayedState.message ||
                  'To protect privacy, group mood totals and the blended playlist appear once at least 3 people have voted.'}
              </p>
            </div>
          ) : (
            <div className="lg-shell rounded-3xl p-6 sm:p-7 space-y-6" data-testid="class-room-blend-view">
              {/* Top metric strip: Room Mood + Class Satisfaction */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                  <p className="text-xs uppercase tracking-wider text-zinc-400">Blended mood</p>
                  <p
                    className="text-3xl sm:text-4xl font-black mt-1"
                    style={{ color: MOOD_META[blend.mood]?.color || '#2dd4bf' }}
                    data-testid="host-blended-mood"
                  >
                    {MOOD_META[blend.mood]?.label || blend.mood}
                  </p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                  <p className="text-xs uppercase tracking-wider text-zinc-400">Class satisfaction</p>
                  <div className="flex items-baseline gap-2 mt-1">
                    <p className="text-3xl sm:text-4xl font-black text-emerald-300" data-testid="host-satisfaction">
                      {blend.class_satisfaction}%
                    </p>
                    <span className="text-xs text-zinc-400">match</span>
                  </div>
                  <div className="mt-2 h-2 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-400 transition-all duration-500"
                      style={{ width: `${Math.max(0, Math.min(100, blend.class_satisfaction))}%` }}
                    />
                  </div>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                  <p className="text-xs uppercase tracking-wider text-zinc-400">Room energy</p>
                  <p className="text-3xl sm:text-4xl font-black text-amber-300 mt-1">
                    {blend.avg_energy}%
                  </p>
                  <div className="mt-2 h-2 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-amber-400 transition-all duration-500"
                      style={{ width: `${Math.max(0, Math.min(100, blend.avg_energy))}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* Live Bubble Cloud (CR12) */}
              <div
                className="flex flex-wrap items-center justify-center gap-4 sm:gap-6 py-4"
                aria-label="Live mood bubble cloud"
              >
                {MOOD_KEYS.map((mood) => {
                  const cnt = Number(counts[mood] || 0);
                  const ratio = cnt / maxCount;
                  const sizePx = Math.round(76 + ratio * 72);
                  const meta = MOOD_META[mood];
                  return (
                    <div
                      key={mood}
                      className="rounded-full flex flex-col items-center justify-center text-center border-2 transition-all duration-500 shadow-lg"
                      style={{
                        width: `${sizePx}px`,
                        height: `${sizePx}px`,
                        borderColor: meta.color,
                        backgroundColor: `${meta.color}22`,
                        opacity: cnt === 0 ? 0.35 : 1,
                      }}
                    >
                      <span className="text-lg sm:text-2xl font-black text-white leading-none">{cnt}</span>
                      <span className="text-[11px] sm:text-xs font-bold text-zinc-100 mt-1">{meta.label}</span>
                    </div>
                  );
                })}
              </div>

              {/* Mood Split Bar (CR12) */}
              <div className="space-y-2">
                <div className="h-4 w-full rounded-full overflow-hidden flex bg-white/10">
                  {MOOD_KEYS.map((mood) => {
                    const cnt = Number(counts[mood] || 0);
                    if (cnt <= 0) return null;
                    const pct = (cnt / Math.max(1, totalVotes)) * 100;
                    return (
                      <div
                        key={mood}
                        style={{ width: `${pct}%`, backgroundColor: MOOD_META[mood].color }}
                        title={`${MOOD_META[mood].label}: ${Math.round(pct)}%`}
                        className="h-full transition-all duration-500"
                      />
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-300">
                  {MOOD_KEYS.map((mood) => {
                    const cnt = Number(counts[mood] || 0);
                    const pct = totalVotes > 0 ? Math.round((cnt / totalVotes) * 100) : 0;
                    return (
                      <span key={mood} className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: MOOD_META[mood].color }} />
                        {MOOD_META[mood].label}: <strong>{pct}%</strong>
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Host-only Music Panel (CR15) + Guest Moderation List (CR16) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="lg-shell rounded-3xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Volume2 className="w-4 h-4 text-teal-400" />
                  Host audio only
                </h3>
                {!musicStarted ? (
                  <button
                    type="button"
                    onClick={handleStartHostMusic}
                    data-testid="host-start-music-btn"
                    className="rounded-full bg-teal-500 hover:bg-teal-400 text-zinc-950 font-extrabold text-xs px-4 py-2 inline-flex items-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Start music
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => (isPlaying ? pauseSong() : resumeSong())}
                    className="rounded-full border border-white/15 bg-white/10 text-white font-bold text-xs px-3.5 py-1.5 inline-flex items-center gap-1.5"
                  >
                    {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {isPlaying ? 'Pause' : 'Resume'}
                  </button>
                )}
              </div>
              <p className="text-xs text-zinc-400">
                Guests’ phones stay silent. Blend changes shift smoothly to the next song without cutting playback.
              </p>
              {currentSong ? (
                <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3">
                  <CoverArt src={currentSong.cover_url} alt={currentSong.title} className="w-11 h-11 rounded-xl shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">{currentSong.title}</p>
                    <p className="text-[11px] text-zinc-400 truncate">{currentSong.artist}</p>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-2xl border border-dashed border-white/15 p-3 text-xs text-zinc-400">
                  <Music2 className="w-4 h-4" />
                  Press Start music once votes are in.
                </div>
              )}
              {pendingNextSong && (
                <div className="rounded-xl bg-teal-500/15 border border-teal-400/35 px-3 py-2 text-[11px] text-teal-100">
                  Up next (smooth shift to <strong>{MOOD_META[pendingNextSong.mood].label}</strong>):{' '}
                  {pendingNextSong.song.title}
                </div>
              )}
            </div>

            <div className="lg-shell rounded-3xl p-5 space-y-3">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-teal-400" />
                Anonymous guests ({displayedState.guests?.length || 0})
              </h3>
              <div className="max-h-44 overflow-y-auto space-y-1.5 pe-1">
                {!displayedState.guests || displayedState.guests.length === 0 ? (
                  <p className="text-xs text-zinc-400">No votes yet. Share the code or QR code to begin.</p>
                ) : (
                  displayedState.guests.map((g) => (
                    <div
                      key={g.guest_id}
                      className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.04] px-3 py-2 text-xs"
                    >
                      <span className="font-medium text-zinc-200 truncate">{g.guest_name}</span>
                      {!demoCrowdActive && (
                        <button
                          type="button"
                          onClick={() => handleRemoveGuest(g.guest_id, g.guest_name)}
                          disabled={busyAction === `rm_${g.guest_id}`}
                          aria-label={`Remove ${g.guest_name}`}
                          className="text-rose-300 hover:text-rose-200 p-1 rounded-lg hover:bg-rose-500/15"
                        >
                          <UserMinus className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
