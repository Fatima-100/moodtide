import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Radio, Play, Pause, Plus, Search, Copy, Check, Users, Send, X, DoorOpen, Music, Volume2, RefreshCw,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  roomsApi,
  catalogApi,
  socialApi,
  inboxApi,
  ApiError,
  ListeningRoomState,
  FriendItem,
} from '../lib/api';
import { ALLOWED_ROOM_EMOJIS, estimateDriftCorrectedPos } from '../lib/roomSync';
import { GlassCard, Button } from '../components/ui';

interface ListeningRoomPageProps {
  onOpenAuth?: () => void;
}

function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const ListeningRoomPage: React.FC<ListeningRoomPageProps> = ({ onOpenAuth }) => {
  const {
    isAuthenticated,
    currentUser,
    currentSong,
    isPlaying,
    progressSec,
    playSong,
    pauseSong,
    resumeSong,
    seekSong,
    addToast,
  } = useApp();

  const [room, setRoom] = useState<ListeningRoomState | null>(null);
  const [roomName, setRoomName] = useState('');
  const [joinId, setJoinId] = useState('');
  const [busy, setBusy] = useState(false);

  const [trackMeta, setTrackMeta] = useState<Record<string, any>>({});
  const [livePos, setLivePos] = useState(0);
  const [copiedId, setCopiedId] = useState(false);

  // F09/F10: resilient polling status & audio sync toggle
  const [pollStatus, setPollStatus] = useState<'ok' | 'rate_limited' | 'reconnecting'>('ok');
  const [pollRefreshTick, setPollRefreshTick] = useState(0);
  const [syncAudioEnabled, setSyncAudioEnabled] = useState(false);

  const syncLastSongRef = useRef<string | null>(null);
  const syncLastPlayingRef = useRef<boolean | null>(null);
  const progressSecRef = useRef(progressSec);
  progressSecRef.current = progressSec;

  // Queue search
  const [songQuery, setSongQuery] = useState('');
  const [songResults, setSongResults] = useState<any[]>([]);

  // Share room invite to Inbox
  const [inviteOpen, setInviteOpen] = useState(false);
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [inviteFriendId, setInviteFriendId] = useState('');

  const ensureSongMeta = useCallback(async (songId: string) => {
    if (!songId) return;
    try {
      const s = await catalogApi.song(songId);
      if (s) setTrackMeta((prev) => ({ ...prev, [songId]: s }));
    } catch {
      // ignore unavailable metadata
    }
  }, []);

  // F09: resilient adaptive polling (backoff on 429 / transient errors; close only on 403/404)
  useEffect(() => {
    if (!room?.room_id || !isAuthenticated) {
      setPollStatus('ok');
      return;
    }
    const roomId = room.room_id;
    let cancelled = false;
    let timer: number | undefined;

    const schedule = (ms: number) => {
      if (cancelled) return;
      timer = window.setTimeout(pollOnce, ms);
    };

    const pollOnce = async () => {
      if (cancelled) return;
      try {
        const latest = await roomsApi.get(roomId);
        if (cancelled) return;
        setPollStatus('ok');
        setRoom(latest);
        if (pollRefreshTick > 0) {
      void pollOnce();
    } else {
      schedule(4000);
    }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {
          setRoom(null);
          setPollStatus('ok');
          addToast({ type: 'info', title: 'Room closed', message: 'The host ended this listening room.' });
          return;
        }
        if (err instanceof ApiError && err.status === 429) {
          setPollStatus('rate_limited');
          schedule(10000);
          return;
        }
        setPollStatus('reconnecting');
        schedule(8000);
      }
    };

    if (pollRefreshTick > 0) {
      void pollOnce();
    } else {
      schedule(4000);
    }
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [room?.room_id, isAuthenticated, pollRefreshTick, addToast]);

  // F10: follow host track, play/pause, and seek when "Sync audio with host" is active
  useEffect(() => {
    if (!syncAudioEnabled || !room || !room.current_song_id) {
      syncLastSongRef.current = null;
      syncLastPlayingRef.current = null;
      return;
    }
    const meta = trackMeta[room.current_song_id];
    if (!meta) return;

    const targetPos = Math.floor(
      estimateDriftCorrectedPos(
        room.position_sec,
        room.is_playing,
        room.server_ts,
        Date.now(),
        Number(meta.duration_sec || 180)
      )
    );

    if (syncLastSongRef.current !== room.current_song_id) {
      syncLastSongRef.current = room.current_song_id;
      syncLastPlayingRef.current = room.is_playing;
      if (currentSong?.id !== meta.id) {
        playSong(meta, 'listening_room');
      }
      if (!room.is_playing && isPlaying) {
        pauseSong();
      }
      if (targetPos > 2) seekSong(targetPos);
      return;
    }

    if (syncLastPlayingRef.current !== room.is_playing) {
      syncLastPlayingRef.current = room.is_playing;
      if (room.is_playing && !isPlaying && currentSong?.id === meta.id) {
        resumeSong();
      } else if (!room.is_playing && isPlaying) {
        pauseSong();
      }
    }

    if (currentSong?.id === meta.id && room.is_playing && Math.abs(progressSecRef.current - targetPos) > 4) {
      seekSong(targetPos);
    }
  }, [
    syncAudioEnabled,
    room,
    trackMeta,
    currentSong?.id,
    isPlaying,
    playSong,
    pauseSong,
    resumeSong,
    seekSong,
  ]);

  // Load metadata for current & queued tracks
  useEffect(() => {
    if (!room) return;
    const ids = new Set<string>();
    if (room.current_song_id && !trackMeta[room.current_song_id]) ids.add(room.current_song_id);
    for (const q of room.queue || []) {
      if (q.song_id && !trackMeta[q.song_id]) ids.add(q.song_id);
    }
    ids.forEach((id) => void ensureSongMeta(id));
  }, [room, trackMeta, ensureSongMeta]);

  // Smooth drift-corrected seek tick
  useEffect(() => {
    if (!room) {
      setLivePos(0);
      return;
    }
    const activeMeta = room.current_song_id ? trackMeta[room.current_song_id] : null;
    const dur = activeMeta?.duration_sec ?? 240;
    const update = () => {
      setLivePos(estimateDriftCorrectedPos(room.position_sec, room.is_playing, room.server_ts, Date.now(), dur));
    };
    update();
    if (!room.is_playing) return;
    const id = window.setInterval(update, 500);
    return () => clearInterval(id);
  }, [room, trackMeta]);

  // Search catalog to queue songs
  useEffect(() => {
    if (!room) return;
    const t = window.setTimeout(async () => {
      try {
        const res = await catalogApi.songs({ q: songQuery.trim() || undefined, limit: 6 });
        setSongResults(Array.isArray(res) ? res : []);
      } catch {
        setSongResults([]);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [songQuery, room]);

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = roomName.trim();
    if (!cleaned) return;
    setBusy(true);
    try {
      const created = await roomsApi.create({
        name: cleaned,
        song_id: currentSong?.song_id || undefined,
      });
      setRoom(created);
      setRoomName('');
      addToast({ type: 'success', title: 'Room started', message: `Share room ID ${created.room_id} with friends.` });
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not start room', message: e.message });
    } finally {
      setBusy(false);
    }
  };

  const handleJoinRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = joinId.trim();
    if (!id) return;
    setBusy(true);
    try {
      const joined = await roomsApi.join(id);
      setRoom(joined);
      setJoinId('');
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not join room', message: e.message });
    } finally {
      setBusy(false);
    }
  };

  const syncAction = async (
    payload: Parameters<typeof roomsApi.sync>[1]
  ) => {
    if (!room) return;
    try {
      const updated = await roomsApi.sync(room.room_id, payload);
      setRoom(updated);
    } catch (e: any) {
      addToast({ type: 'error', title: 'Sync error', message: e.message });
    }
  };

  const handleCloseRoom = async () => {
    if (!room) return;
    try {
      await roomsApi.close(room.room_id);
      setRoom(null);
      addToast({ type: 'info', title: 'Room ended', message: 'Listening room closed for all listeners.' });
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not close room', message: e.message });
    }
  };

  const openShareModal = async () => {
    setInviteOpen(true);
    try {
      const res = await socialApi.listFriends();
      const list = res.friends || [];
      setFriends(list);
      if (list.length > 0) setInviteFriendId(list[0].user_id);
    } catch {
      setFriends([]);
    }
  };

  const sendRoomInvite = async () => {
    if (!room || !inviteFriendId) return;
    try {
      await inboxApi.share({
        recipient_id: inviteFriendId,
        item_type: room.current_song_id ? 'song' : 'journey',
        item_id: room.current_song_id || room.room_id,
        note: `Join my Listening Room "${room.name}" — ID: ${room.room_id}`.slice(0, 140),
      });
      addToast({ type: 'success', title: 'Invite sent', message: 'Room invite sent to your friend’s Inbox.' });
      setInviteOpen(false);
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not send invite', message: e.message });
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
        <GlassCard className="p-8 text-center space-y-4">
          <Radio className="w-10 h-10 text-teal-400 mx-auto" />
          <h1 className="text-2xl font-bold text-white">Listening Rooms</h1>
          <p className="text-sm text-zinc-400">
            Listen together in sync with accepted friends and send quiet emoji reactions (no free text chat).
          </p>
          <Button onClick={onOpenAuth}>Sign in to join a room</Button>
        </GlassCard>
      </div>
    );
  }

  if (!room) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white flex items-center gap-2.5">
            <Radio className="w-7 h-7 text-teal-400" />
            Synchronized Listening Rooms
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Friends-only rooms with synchronized playback, shared queue, and calm emoji reactions.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <GlassCard className="p-6 space-y-4">
            <h2 className="text-lg font-bold text-white">Start a Listening Room</h2>
            <p className="text-xs text-zinc-400">
              Free accounts can host up to 6 friends; Premium supports up to 20 listeners.
            </p>
            <form onSubmit={handleCreateRoom} className="space-y-3">
              <input
                type="text"
                maxLength={80}
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder="Late night calm tea session"
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-white placeholder:text-zinc-500"
              />
              <Button type="submit" disabled={busy || !roomName.trim()}>
                <Radio className="w-4 h-4 mr-1.5" />
                {busy ? 'Starting...' : 'Start room'}
              </Button>
            </form>
          </GlassCard>

          <GlassCard className="p-6 space-y-4">
            <h2 className="text-lg font-bold text-white">Join a friend&apos;s room</h2>
            <p className="text-xs text-zinc-400">
              Paste the Room ID from your Sharing Inbox (accepted friends only).
            </p>
            <form onSubmit={handleJoinRoom} className="space-y-3">
              <input
                type="text"
                value={joinId}
                onChange={(e) => setJoinId(e.target.value)}
                placeholder="rom_..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-sm font-mono text-white placeholder:text-zinc-500"
              />
              <Button type="submit" variant="secondary" disabled={busy || !joinId.trim()}>
                <DoorOpen className="w-4 h-4 mr-1.5" />
                {busy ? 'Joining...' : 'Join room'}
              </Button>
            </form>
          </GlassCard>
        </div>
      </div>
    );
  }

  const isHost = currentUser?.user_id === room.host_user_id;
  const activeTrack = room.current_song_id ? trackMeta[room.current_song_id] : null;
  const durationSec = Number(activeTrack?.duration_sec || 180);
  const recentReactions = (room.reactions || []).slice(-8);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <GlassCard className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Radio className="w-5 h-5 text-teal-400 animate-pulse" />
            <h1 className="text-xl font-bold text-white">{room.name}</h1>
          </div>
          <p className="text-xs text-zinc-400 font-mono mt-1">
            ID: {room.room_id} · {(room.members || []).length}/{room.max_listeners} listeners
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(room.room_id).catch(() => {});
              setCopiedId(true);
              window.setTimeout(() => setCopiedId(false), 1800);
            }}
          >
            {copiedId ? <Check className="w-3.5 h-3.5 mr-1.5" /> : <Copy className="w-3.5 h-3.5 mr-1.5" />}
            {copiedId ? 'Copied' : 'Copy ID'}
          </Button>
          <Button variant="secondary" onClick={openShareModal}>
            <Send className="w-3.5 h-3.5 mr-1.5" />
            Invite via Inbox
          </Button>
          {isHost ? (
            <Button variant="secondary" onClick={handleCloseRoom}>
              Close room
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => setRoom(null)}>
              Leave
            </Button>
          )}
        </div>
      </GlassCard>

      {/* F09: non-destructive retry banner on 429 or transient poll failure */}
      {pollStatus !== 'ok' && (
        <div
          role="status"
          data-testid="room-poll-status"
          className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200"
        >
          <span>
            {pollStatus === 'rate_limited'
              ? 'Room sync hit a rate limit — retrying automatically every 10s.'
              : 'Temporary connection hiccup — reconnecting automatically…'}
          </span>
          <Button
            variant="secondary"
            onClick={() => setPollRefreshTick((t) => t + 1)}
            className="text-xs px-2.5 py-1"
          >
            <RefreshCw className="w-3.5 h-3.5 mr-1" />
            Retry now
          </Button>
        </div>
      )}

      {/* Active listeners strip */}
      <GlassCard className="p-4 flex flex-wrap items-center gap-2">
        <span className="text-xs text-zinc-400 inline-flex items-center gap-1.5 mr-2">
          <Users className="w-4 h-4 text-teal-400" />
          Listening now:
        </span>
        {(room.members || []).map((memberId) => (
          <span
            key={memberId}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-zinc-900 border border-zinc-800 text-xs text-zinc-200"
          >
            <span className="w-5 h-5 rounded-full bg-teal-500/20 text-teal-300 text-[10px] font-bold flex items-center justify-center">
              {memberId.slice(-2).toUpperCase()}
            </span>
            <span>{memberId === room.host_user_id ? 'Host' : 'Friend'}</span>
          </span>
        ))}
      </GlassCard>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Synced Playback Deck */}
        <GlassCard className="lg:col-span-2 p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-12 h-12 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center shrink-0">
                <Music className="w-6 h-6 text-teal-400" />
              </div>
              <div className="min-w-0">
                <p className="text-base font-bold text-white truncate">
                  {activeTrack?.title || (room.current_song_id ? `Track ${room.current_song_id}` : 'No track loaded yet')}
                </p>
                <p className="text-xs text-zinc-400 truncate">
                  {activeTrack?.artist || (isHost ? 'Pick or queue a track below' : 'Synced with host')}
                </p>
              </div>
            </div>
            {activeTrack && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button variant="secondary" onClick={() => playSong(activeTrack, 'listening_room')}>
                  Play audio locally
                </Button>
                <Button
                  variant={syncAudioEnabled ? 'primary' : 'secondary'}
                  aria-pressed={syncAudioEnabled}
                  onClick={() => {
                    const next = !syncAudioEnabled;
                    setSyncAudioEnabled(next);
                    if (next && activeTrack) {
                      playSong(activeTrack, 'listening_room');
                      if (livePos > 2) seekSong(Math.floor(livePos));
                    }
                  }}
                >
                  <Volume2 className="w-3.5 h-3.5 mr-1.5" />
                  {syncAudioEnabled ? 'Synced with host' : 'Sync audio with host'}
                </Button>
              </div>
            )}
          </div>
          {activeTrack && (
            <p className="text-[11px] text-zinc-400">
              Browser autoplay requires one tap — enable <strong>Sync audio with host</strong> to follow track, play/pause, and seek within ~2–4s (YouTube embeds sync timing within ~2s).
            </p>
          )}

          <div className="space-y-2">
            <input
              type="range"
              min={0}
              max={durationSec}
              value={Math.min(livePos, durationSec)}
              disabled={!isHost}
              onChange={(e) => syncAction({ action: 'seek', position_sec: Number(e.target.value) })}
              aria-label="Room synchronized playback position"
              className="w-full h-1.5 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-teal-400 disabled:opacity-70"
            />
            <div className="flex justify-between text-xs font-mono text-zinc-400">
              <span>{formatSec(livePos)}</span>
              <span>{formatSec(durationSec)}</span>
            </div>
          </div>

          {isHost ? (
            <div className="flex flex-wrap items-center gap-3">
              {room.is_playing ? (
                <Button onClick={() => syncAction({ action: 'pause', position_sec: livePos })}>
                  <Pause className="w-4 h-4 mr-1.5" />
                  Pause room
                </Button>
              ) : (
                <Button
                  onClick={() =>
                    syncAction({
                      action: 'play',
                      song_id: room.current_song_id || room.queue?.[0]?.song_id || currentSong?.song_id,
                      position_sec: livePos,
                    })
                  }
                >
                  <Play className="w-4 h-4 mr-1.5" />
                  Play room
                </Button>
              )}
              {room.queue?.length > 0 && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    syncAction({
                      action: 'play',
                      song_id: room.queue[0].song_id,
                      position_sec: 0,
                    })
                  }
                >
                  Play first queued track
                </Button>
              )}
            </div>
          ) : (
            <p className="text-xs text-zinc-400">Playback is synced automatically with the host.</p>
          )}

          {/* Emoji reaction bar (no free text chat) */}
          <div className="pt-4 border-t border-zinc-800/80 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-300">Send a silent mood reaction:</span>
              <div className="flex items-center gap-1.5">
                {ALLOWED_ROOM_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => syncAction({ action: 'react', emoji })}
                    aria-label={`React with ${emoji}`}
                    className="w-9 h-9 rounded-xl bg-zinc-900 border border-zinc-800 hover:border-teal-400/60 hover:scale-105 transition text-base flex items-center justify-center"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>

            {recentReactions.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 min-h-[28px]">
                {recentReactions.map((r, idx) => (
                  <span
                    key={`${r.at}-${idx}`}
                    className="px-2.5 py-0.5 rounded-full bg-teal-500/10 border border-teal-400/20 text-sm animate-bounce"
                  >
                    {r.emoji}
                  </span>
                ))}
              </div>
            )}
          </div>
        </GlassCard>

        {/* Shared queue + add song */}
        <GlassCard className="p-5 space-y-4">
          <h2 className="text-base font-bold text-white">Shared Queue ({room.queue?.length || 0})</h2>
          {(room.queue || []).length === 0 ? (
            <p className="text-xs text-zinc-500">Queue is empty. Add a track below.</p>
          ) : (
            <div className="space-y-2 max-h-40 overflow-y-auto">
              {(room.queue || []).map((q, idx) => {
                const meta = trackMeta[q.song_id];
                return (
                  <div key={`${q.song_id}-${idx}`} className="p-2.5 rounded-xl bg-zinc-900/70 border border-zinc-800 text-xs flex items-center justify-between gap-2">
                    <span className="text-zinc-200 truncate">{meta?.title || q.song_id}</span>
                    {isHost && (
                      <button
                        type="button"
                        onClick={() => syncAction({ action: 'play', song_id: q.song_id, position_sec: 0 })}
                        className="text-teal-300 hover:underline shrink-0"
                      >
                        Play
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="pt-3 border-t border-zinc-800 space-y-2">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={songQuery}
                onChange={(e) => setSongQuery(e.target.value)}
                placeholder="Search songs to queue..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white"
              />
            </div>
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {songResults.map((s) => (
                <div key={s.song_id} className="flex items-center justify-between gap-2 text-xs p-2 rounded-lg bg-zinc-900/50">
                  <div className="min-w-0">
                    <p className="text-zinc-200 truncate">{s.title}</p>
                    <p className="text-zinc-500 truncate">{s.artist}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => syncAction({ action: 'queue_add', song_id: s.song_id })}
                    aria-label={`Queue ${s.title}`}
                    className="p-1.5 rounded-lg bg-teal-500 text-zinc-950 hover:bg-teal-400 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </GlassCard>
      </div>

      {/* Share room invite to Inbox modal */}
      {inviteOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Invite friend to Listening Room"
        >
          <GlassCard className="w-full max-w-md p-6 space-y-4 relative">
            <button
              type="button"
              onClick={() => setInviteOpen(false)}
              aria-label="Close invite dialog"
              className="absolute top-4 right-4 text-zinc-400 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="text-lg font-bold text-white">Invite friend to room</h3>
            {friends.length === 0 ? (
              <p className="text-xs text-zinc-400">No accepted friends found yet.</p>
            ) : (
              <div className="space-y-4">
                <select
                  value={inviteFriendId}
                  onChange={(e) => setInviteFriendId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-white"
                >
                  {friends.map((f) => (
                    <option key={f.user_id} value={f.user_id}>
                      {f.display_name} {f.handle ? `(@${f.handle})` : ''}
                    </option>
                  ))}
                </select>
                <div className="flex justify-end gap-2">
                  <Button variant="secondary" onClick={() => setInviteOpen(false)}>
                    Cancel
                  </Button>
                  <Button onClick={sendRoomInvite}>
                    <Send className="w-3.5 h-3.5 mr-1.5" />
                    Send to Inbox
                  </Button>
                </div>
              </div>
            )}
          </GlassCard>
        </div>
      )}
    </div>
  );
};
