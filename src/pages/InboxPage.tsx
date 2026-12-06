import React, { useCallback, useEffect, useState } from 'react';
import {
  Mail, Play, Copy, Check, X, Flag, Send, Music, ListMusic, UserPlus, Sparkles, Search, ShieldBan,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  inboxApi,
  socialApi,
  catalogApi,
  playlistsApi,
  publicPlaylistsApi,
  InboxItem,
  InboxTab,
  FriendItem,
  ReportReason,
} from '../lib/api';
import { GlassCard, Button, EmptyState } from '../components/ui';

const REQUEST_MOODS = ['calm', 'happy', 'sad', 'energetic', 'stressed'] as const;
const REPORT_REASONS: Array<{ value: ReportReason; label: string }> = [
  { value: 'spam', label: 'Spam' },
  { value: 'inappropriate', label: 'Inappropriate content' },
  { value: 'harassment', label: 'Harassment' },
  { value: 'impersonation', label: 'Impersonation' },
  { value: 'other', label: 'Other' },
];

interface InboxPageProps {
  onOpenAuth?: () => void;
  onNavigate?: (tab: string) => void;
}

export const InboxPage: React.FC<InboxPageProps> = ({ onOpenAuth, onNavigate }) => {
  const { isAuthenticated, playSong, addToast } = useApp();

  const [tab, setTab] = useState<InboxTab>('all');
  const [items, setItems] = useState<InboxItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);

  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [reqRecipient, setReqRecipient] = useState('');
  const [reqMood, setReqMood] = useState<(typeof REQUEST_MOODS)[number]>('calm');
  const [reqNote, setReqNote] = useState('');
  const [reqBusy, setReqBusy] = useState(false);

  // Reply picker state
  const [replyTarget, setReplyTarget] = useState<InboxItem | null>(null);
  const [replyType, setReplyType] = useState<'song' | 'playlist'>('song');
  const [replySongQ, setReplySongQ] = useState('');
  const [replySongResults, setReplySongResults] = useState<any[]>([]);
  const [replyPlaylists, setReplyPlaylists] = useState<any[]>([]);
  const [replyItemId, setReplyItemId] = useState('');
  const [replyNote, setReplyNote] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);

  // Report state
  const [reportTarget, setReportTarget] = useState<InboxItem | null>(null);
  const [reportReason, setReportReason] = useState<ReportReason>('inappropriate');
  const [reportNote, setReportNote] = useState('');

  const broadcastUnread = (count: number) => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('moodtide:inbox-updated', { detail: { unread_count: count } }));
    }
  };

  const loadInbox = useCallback(
    async (activeTab: InboxTab = tab) => {
      if (!isAuthenticated) return;
      setLoading(true);
      try {
        const res = await inboxApi.list(activeTab);
        setItems(res.items || []);
        setUnreadCount(res.unread_count || 0);
        broadcastUnread(res.unread_count || 0);
      } catch (e: any) {
        addToast({ type: 'error', title: 'Could not load inbox', message: e.message });
      } finally {
        setLoading(false);
      }
    },
    [isAuthenticated, tab, addToast]
  );

  useEffect(() => {
    loadInbox(tab);
  }, [tab, loadInbox]);

  useEffect(() => {
    if (!isAuthenticated) return;
    socialApi
      .listFriends()
      .then((res) => {
        const list = res.friends || [];
        setFriends(list);
        if (list.length > 0 && !reqRecipient) setReqRecipient(list[0].user_id);
      })
      .catch(() => {});
  }, [isAuthenticated]);

  const handleSendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqRecipient || !reqNote.trim()) return;
    setReqBusy(true);
    try {
      await inboxApi.createRequest({
        recipient_id: reqRecipient,
        mood: reqMood,
        note: reqNote.trim(),
      });
      addToast({ type: 'success', title: 'Song request sent', message: 'Your friend can reply with a song or playlist.' });
      setReqNote('');
    } catch (e: any) {
      addToast({ type: 'error', title: 'Request failed', message: e.message });
    } finally {
      setReqBusy(false);
    }
  };

  const handleFriendDecision = async (item: InboxItem, action: 'accept' | 'decline') => {
    const friendshipId = item.payload?.friendship_id;
    if (!friendshipId) return;
    try {
      await socialApi.respondFriendRequest(friendshipId, action);
      await inboxApi.updateStatus(item.item_id, 'dismissed');
      addToast({
        type: action === 'accept' ? 'success' : 'info',
        title: action === 'accept' ? 'Friend added' : 'Request declined',
        message: action === 'accept' ? `Connected with ${item.sender_name}.` : 'Request removed from inbox.',
      });
      await loadInbox(tab);
    } catch (e: any) {
      addToast({ type: 'error', title: 'Action failed', message: e.message });
    }
  };

  const handlePlaySharedSong = async (songId?: string | null) => {
    if (!songId) return;
    try {
      const song = await catalogApi.song(songId);
      if (song) {
        playSong(song, 'inbox');
      }
    } catch (e: any) {
      addToast({ type: 'error', title: 'Track unavailable', message: e.message });
    }
  };

  const handleSaveCopyPlaylist = async (playlistId?: string | null) => {
    if (!playlistId) return;
    try {
      const res = await publicPlaylistsApi.copy(playlistId);
      addToast({
        type: 'success',
        title: 'Playlist saved',
        message: `Copied playlist (${res.copied_songs} songs) into My Playlists.`,
      });
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not save copy', message: e.message });
    }
  };

  const handleStatusUpdate = async (itemId: string, status: 'read' | 'dismissed') => {
    try {
      await inboxApi.updateStatus(itemId, status);
      await loadInbox(tab);
    } catch (e: any) {
      addToast({ type: 'error', title: 'Update failed', message: e.message });
    }
  };

  const openReplyModal = async (item: InboxItem) => {
    setReplyTarget(item);
    setReplyType('song');
    setReplyItemId('');
    setReplyNote('');
    setReplySongQ('');
    try {
      const [songs, pls] = await Promise.all([
        catalogApi.songs({ limit: 8 }),
        playlistsApi.list(),
      ]);
      setReplySongResults(Array.isArray(songs) ? songs : []);
      setReplyPlaylists(Array.isArray(pls) ? pls : []);
      if (Array.isArray(songs) && songs[0]?.song_id) {
        setReplyItemId(songs[0].song_id);
      }
    } catch {
      // ignore initial preload errors
    }
  };

  useEffect(() => {
    if (!replyTarget || replyType !== 'song') return;
    const handle = window.setTimeout(async () => {
      try {
        const res = await catalogApi.songs({ q: replySongQ.trim() || undefined, limit: 8 });
        setReplySongResults(Array.isArray(res) ? res : []);
      } catch {
        // ignore search errors
      }
    }, 200);
    return () => clearTimeout(handle);
  }, [replySongQ, replyTarget, replyType]);

  const handleSubmitReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyTarget || !replyItemId) return;
    setReplyBusy(true);
    try {
      await inboxApi.replyRequest(replyTarget.item_id, {
        item_type: replyType,
        item_id: replyItemId,
        note: replyNote.trim() || undefined,
      });
      addToast({ type: 'success', title: 'Reply sent', message: `Sent ${replyType} to ${replyTarget.sender_name}.` });
      setReplyTarget(null);
      await loadInbox(tab);
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not send reply', message: e.message });
    } finally {
      setReplyBusy(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTarget) return;
    try {
      await inboxApi.report({
        target_type: 'inbox_item',
        target_id: reportTarget.item_id,
        reason: reportReason,
        note: reportNote.trim() || undefined,
      });
      addToast({ type: 'info', title: 'Report submitted', message: 'Thank you for helping keep MoodTide safe.' });
      setReportTarget(null);
      setReportNote('');
    } catch (e: any) {
      addToast({ type: 'error', title: 'Report failed', message: e.message });
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
        <GlassCard className="p-8 text-center space-y-4">
          <Mail className="w-10 h-10 text-teal-400 mx-auto" />
          <h1 className="text-2xl font-bold text-white">Sharing Inbox</h1>
          <p className="text-sm text-zinc-400">
            Sign in to view friend requests, shared tracks, Mood Buddy waves, and song requests.
          </p>
          <Button onClick={onOpenAuth}>Sign in</Button>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white flex items-center gap-2.5">
            <Mail className="w-7 h-7 text-teal-400" />
            Sharing Inbox
            {unreadCount > 0 && (
              <span className="px-2.5 py-0.5 text-xs font-mono rounded-full bg-teal-500 text-zinc-950 font-bold">
                {unreadCount} unread
              </span>
            )}
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Everything friends share with you — friend requests, songs, playlists, and gentle waves.
          </p>
        </div>
        {onNavigate && (
          <Button variant="secondary" onClick={() => onNavigate('friends')}>
            Manage Friends
          </Button>
        )}
      </div>

      {/* Ask a friend for a song */}
      <GlassCard className="p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-white">Ask a friend for a song</h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Let a trusted friend pick something comforting or energizing for how you feel right now.
          </p>
        </div>

        {friends.length === 0 ? (
          <p className="text-xs text-zinc-400">
            Connect with a friend first to send song requests.
          </p>
        ) : (
          <form onSubmit={handleSendRequest} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select
                value={reqRecipient}
                onChange={(e) => setReqRecipient(e.target.value)}
                aria-label="Choose friend for song request"
                className="px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-white focus:outline-none focus:border-teal-400"
              >
                {friends.map((f) => (
                  <option key={f.user_id} value={f.user_id}>
                    {f.display_name} {f.handle ? `(@${f.handle})` : ''}
                  </option>
                ))}
              </select>

              <div className="flex flex-wrap items-center gap-1.5">
                {REQUEST_MOODS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setReqMood(m)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize border transition ${
                      reqMood === m
                        ? 'bg-teal-500 text-zinc-950 border-teal-400'
                        : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-700'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                maxLength={140}
                value={reqNote}
                onChange={(e) => setReqNote(e.target.value)}
                placeholder="Feeling low — send me something calming"
                className="flex-1 px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-teal-400"
              />
              <Button type="submit" disabled={reqBusy || !reqNote.trim()}>
                <Send className="w-4 h-4 mr-1.5" />
                {reqBusy ? 'Sending...' : 'Ask friend'}
              </Button>
            </div>
          </form>
        )}
      </GlassCard>

      {/* Tabs */}
      <div className="flex items-center gap-2">
        {(['all', 'requests', 'shares'] as InboxTab[]).map((tKey) => (
          <button
            key={tKey}
            type="button"
            onClick={() => setTab(tKey)}
            className={`px-4 py-2 rounded-xl text-xs font-semibold capitalize border transition ${
              tab === tKey
                ? 'bg-teal-500 text-zinc-950 border-teal-400'
                : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-700'
            }`}
          >
            {tKey}
          </button>
        ))}
      </div>

      {/* Inbox list */}
      {loading ? (
        <GlassCard className="p-8 text-center text-sm text-zinc-400">Loading inbox...</GlassCard>
      ) : items.length === 0 ? (
        <EmptyState
          icon={Mail}
          title="Your inbox is calm and empty"
          body="Friend requests, shared playlists, Mood Buddy waves, and song requests appear here."
        />
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const payload = item.payload || {};
            const isBuddyWave = item.kind === 'share' && Boolean(payload.buddy_wave);
            const targetItemType = payload.item_type;
            const targetItemId = isBuddyWave ? payload.song_id : payload.item_id;

            return (
              <GlassCard
                key={item.item_id}
                className={`p-5 space-y-3 ${
                  item.status === 'unread' ? 'border-teal-400/40 bg-teal-500/[0.04]' : ''
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-white">{item.sender_name}</span>
                      {item.sender_handle && (
                        <span className="text-xs font-mono text-teal-300">@{item.sender_handle}</span>
                      )}
                      {item.status === 'unread' && (
                        <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 font-semibold">
                          New
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400">
                      {item.kind === 'friend_request' && 'Sent you a friend request'}
                      {item.kind === 'song_request' && `Asked for a ${payload.mood || 'mood'} recommendation`}
                      {item.kind === 'reply' && `Replied with a ${targetItemType || 'track'}`}
                      {item.kind === 'share' &&
                        (isBuddyWave ? 'Mood Buddy wave' : `Shared a ${targetItemType || 'item'} with you`)}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setReportTarget(item);
                      setReportReason('inappropriate');
                      setReportNote('');
                    }}
                    className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-rose-300"
                    title="Report item"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    Report
                  </button>
                </div>

                {item.note && (
                  <p className="text-sm text-zinc-200 bg-zinc-900/70 border border-zinc-800 rounded-xl px-3.5 py-2.5">
                    &ldquo;{item.note}&rdquo;
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {item.kind === 'friend_request' && (
                    <>
                      <Button onClick={() => handleFriendDecision(item, 'accept')}>
                        <UserPlus className="w-3.5 h-3.5 mr-1.5" />
                        Accept
                      </Button>
                      <Button variant="secondary" onClick={() => handleFriendDecision(item, 'decline')}>
                        <X className="w-3.5 h-3.5 mr-1.5" />
                        Decline
                      </Button>
                      <button
                        type="button"
                        onClick={async () => {
                          await socialApi.blockUser(item.sender_id);
                          await loadInbox(tab);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-red-300 hover:bg-red-500/10"
                      >
                        <ShieldBan className="w-3.5 h-3.5" />
                        Block
                      </button>
                    </>
                  )}

                  {item.kind === 'song_request' && (
                    <Button onClick={() => openReplyModal(item)}>
                      <Sparkles className="w-3.5 h-3.5 mr-1.5" />
                      {item.status === 'answered' ? 'Reply again' : 'Reply with song/playlist'}
                    </Button>
                  )}

                  {(item.kind === 'share' || item.kind === 'reply') && (
                    <>
                      {(targetItemType === 'song' || isBuddyWave) && targetItemId && (
                        <Button onClick={() => handlePlaySharedSong(targetItemId)}>
                          <Play className="w-3.5 h-3.5 mr-1.5" />
                          Play song
                        </Button>
                      )}
                      {targetItemType === 'playlist' && targetItemId && (
                        <Button onClick={() => handleSaveCopyPlaylist(targetItemId)}>
                          <Copy className="w-3.5 h-3.5 mr-1.5" />
                          Save Copy
                        </Button>
                      )}
                    </>
                  )}

                  {item.status === 'unread' && (
                    <Button variant="secondary" onClick={() => handleStatusUpdate(item.item_id, 'read')}>
                      <Check className="w-3.5 h-3.5 mr-1.5" />
                      Mark read
                    </Button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleStatusUpdate(item.item_id, 'dismissed')}
                    className="px-2.5 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white hover:bg-zinc-800"
                  >
                    Dismiss
                  </button>
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}

      {/* Reply with song or playlist modal */}
      {replyTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Reply with song or playlist"
        >
          <GlassCard className="w-full max-w-lg p-6 space-y-4 relative max-h-[85vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setReplyTarget(null)}
              aria-label="Close reply picker"
              className="absolute top-4 right-4 text-zinc-400 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
            <div>
              <h3 className="text-lg font-bold text-white">Reply to {replyTarget.sender_name}</h3>
              {replyTarget.note && <p className="text-xs text-zinc-400 mt-1">&ldquo;{replyTarget.note}&rdquo;</p>}
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setReplyType('song');
                  setReplyItemId(replySongResults[0]?.song_id || '');
                }}
                className={`flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border ${
                  replyType === 'song'
                    ? 'bg-teal-500 text-zinc-950 border-teal-400'
                    : 'bg-zinc-900 text-zinc-300 border-zinc-800'
                }`}
              >
                <Music className="w-3.5 h-3.5" />
                Pick a song
              </button>
              <button
                type="button"
                onClick={() => {
                  setReplyType('playlist');
                  setReplyItemId(replyPlaylists[0]?.playlist_id || '');
                }}
                className={`flex-1 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border ${
                  replyType === 'playlist'
                    ? 'bg-teal-500 text-zinc-950 border-teal-400'
                    : 'bg-zinc-900 text-zinc-300 border-zinc-800'
                }`}
              >
                <ListMusic className="w-3.5 h-3.5" />
                Pick a playlist
              </button>
            </div>

            <form onSubmit={handleSubmitReply} className="space-y-4">
              {replyType === 'song' ? (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={replySongQ}
                      onChange={(e) => setReplySongQ(e.target.value)}
                      placeholder="Search songs..."
                      className="w-full pl-9 pr-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-white"
                    />
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-1.5">
                    {replySongResults.map((s) => (
                      <button
                        key={s.song_id}
                        type="button"
                        onClick={() => setReplyItemId(s.song_id)}
                        className={`w-full text-left px-3 py-2 rounded-xl border text-xs transition ${
                          replyItemId === s.song_id
                            ? 'border-teal-400 bg-teal-500/15 text-white'
                            : 'border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:border-zinc-700'
                        }`}
                      >
                        <p className="font-semibold truncate">{s.title}</p>
                        <p className="text-zinc-400 truncate">{s.artist || s.artist_name || 'Artist'}</p>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="max-h-48 overflow-y-auto space-y-1.5">
                  {replyPlaylists.length === 0 ? (
                    <p className="text-xs text-zinc-500 py-2">No playlists created yet.</p>
                  ) : (
                    replyPlaylists.map((p) => (
                      <button
                        key={p.playlist_id}
                        type="button"
                        onClick={() => setReplyItemId(p.playlist_id)}
                        className={`w-full text-left px-3 py-2 rounded-xl border text-xs transition ${
                          replyItemId === p.playlist_id
                            ? 'border-teal-400 bg-teal-500/15 text-white'
                            : 'border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:border-zinc-700'
                        }`}
                      >
                        <p className="font-semibold truncate">{p.name}</p>
                        {p.description && <p className="text-zinc-400 truncate">{p.description}</p>}
                      </button>
                    ))
                  )}
                </div>
              )}

              <input
                type="text"
                maxLength={140}
                value={replyNote}
                onChange={(e) => setReplyNote(e.target.value)}
                placeholder="Optional comforting note (max 140 chars)"
                className="w-full px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-white"
              />

              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setReplyTarget(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={replyBusy || !replyItemId}>
                  <Send className="w-3.5 h-3.5 mr-1.5" />
                  {replyBusy ? 'Sending...' : 'Send reply'}
                </Button>
              </div>
            </form>
          </GlassCard>
        </div>
      )}

      {/* Report Modal */}
      {reportTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Report inbox item"
        >
          <GlassCard className="w-full max-w-md p-6 space-y-4 relative">
            <button
              type="button"
              onClick={() => setReportTarget(null)}
              aria-label="Close report dialog"
              className="absolute top-4 right-4 text-zinc-400 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <Flag className="w-4 h-4 text-rose-400" />
              Report message
            </h3>
            <form onSubmit={handleSubmitReport} className="space-y-3">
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
                placeholder="Optional context for moderators"
                className="w-full px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-white"
              />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setReportTarget(null)}>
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
