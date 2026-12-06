import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Users, Search, QrCode, UserPlus, UserMinus, ShieldBan, Check, Copy, HeartHandshake, Sparkles, X, RefreshCw,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  socialApi,
  UserHandleMatch,
  FriendItem,
  BlockedUserItem,
  MoodBuddyItem,
} from '../lib/api';
import { buildDeterministicQrMatrix, buildInviteUrl } from '../lib/qrSvg';
import { GlassCard, Button, EmptyState } from '../components/ui';

interface FriendsPageProps {
  inviteToken?: string | null;
  onClearInviteToken?: () => void;
  onOpenAuth?: () => void;
  onNavigate?: (tab: string) => void;
}

export const FriendsPage: React.FC<FriendsPageProps> = ({
  inviteToken,
  onClearInviteToken,
  onOpenAuth,
  onNavigate,
}) => {
  const { isAuthenticated, currentUser, currentSong, addToast } = useApp();

  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [blocked, setBlocked] = useState<BlockedUserItem[]>([]);
  const [buddies, setBuddies] = useState<MoodBuddyItem[]>([]);
  const [loading, setLoading] = useState(false);

  const [handleInput, setHandleInput] = useState('');
  const [lookupResult, setLookupResult] = useState<UserHandleMatch | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [requestBusyId, setRequestBusyId] = useState<string | null>(null);

  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [inviteData, setInviteData] = useState<{ token: string; url: string; expires_in_days: number } | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [includeCurrentSong, setIncludeCurrentSong] = useState(true);
  const [acceptingInvite, setAcceptingInvite] = useState(false);

  const loadAll = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    try {
      const [fr, bl, bd] = await Promise.all([
        socialApi.listFriends(),
        socialApi.listBlocks(),
        socialApi.listBuddies(),
      ]);
      setFriends(fr.friends || []);
      setBlocked(bl.blocked || []);
      setBuddies(bd.buddies || []);
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not load friends', message: e.message });
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, addToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleAcceptInvite = async () => {
    if (!inviteToken) return;
    setAcceptingInvite(true);
    try {
      await socialApi.acceptInviteLink(inviteToken);
      addToast({ type: 'success', title: 'Connected!', message: 'You are now friends on MoodTide.' });
      onClearInviteToken?.();
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', '/');
      }
      await loadAll();
    } catch (e: any) {
      addToast({ type: 'error', title: 'Invite unavailable', message: e.message });
    } finally {
      setAcceptingInvite(false);
    }
  };

  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = handleInput.trim().replace(/^@/, '');
    if (!cleaned) return;
    setLookupBusy(true);
    setLookupError(null);
    setLookupResult(null);
    try {
      const res = await socialApi.lookupHandle(cleaned);
      setLookupResult(res);
    } catch {
      setLookupError('No account found for that exact @handle.');
    } finally {
      setLookupBusy(false);
    }
  };

  const handleSendFriendRequest = async (recipientId: string) => {
    setRequestBusyId(recipientId);
    try {
      await socialApi.sendFriendRequest(recipientId);
      addToast({ type: 'success', title: 'Request sent', message: 'Your friend request is waiting in their inbox.' });
    } catch (e: any) {
      addToast({ type: 'error', title: 'Request not sent', message: e.message });
    } finally {
      setRequestBusyId(null);
    }
  };

  const handleRemoveFriend = async (friend: FriendItem) => {
    try {
      await socialApi.removeFriend(friend.user_id);
      addToast({ type: 'info', title: 'Friend removed', message: `@${friend.handle || friend.display_name} was removed.` });
      await loadAll();
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not remove friend', message: e.message });
    }
  };

  const handleBlockUser = async (userId: string, label: string) => {
    try {
      await socialApi.blockUser(userId);
      addToast({ type: 'info', title: 'User blocked', message: `${label} can no longer find or message you.` });
      if (lookupResult?.user_id === userId) setLookupResult(null);
      await loadAll();
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not block user', message: e.message });
    }
  };

  const handleUnblockUser = async (userId: string) => {
    try {
      await socialApi.unblockUser(userId);
      addToast({ type: 'success', title: 'Unblocked', message: 'User removed from your block list.' });
      await loadAll();
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not unblock user', message: e.message });
    }
  };

  const openQrModal = async () => {
    setQrModalOpen(true);
    setQrLoading(true);
    setCopiedUrl(false);
    try {
      const res = await socialApi.createInviteLink();
      setInviteData({
        token: res.token,
        url: buildInviteUrl(res.token),
        expires_in_days: res.expires_in_days,
      });
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not create invite', message: e.message });
      setQrModalOpen(false);
    } finally {
      setQrLoading(false);
    }
  };

  const copyInviteUrl = async () => {
    if (!inviteData) return;
    try {
      await navigator.clipboard.writeText(inviteData.url);
      setCopiedUrl(true);
      addToast({ type: 'success', title: 'Copied', message: 'Invite link copied to clipboard.' });
    } catch {
      addToast({ type: 'info', title: 'Copy link', message: inviteData.url });
    }
  };

  const handleRequestBuddy = async (friendId: string) => {
    try {
      const res = await socialApi.requestBuddy(friendId);
      addToast({
        type: 'success',
        title: res.status === 'active' ? 'Mood Buddy active' : 'Buddy invite sent',
        message:
          res.status === 'active'
            ? 'You can now send gentle listening waves to each other.'
            : 'Once they opt in too, you will be paired as Mood Buddies.',
      });
      await loadAll();
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not invite buddy', message: e.message });
    }
  };

  const handleNudgeBuddy = async (buddy: MoodBuddyItem) => {
    try {
      const songId = includeCurrentSong && currentSong ? currentSong.song_id : undefined;
      await socialApi.nudgeBuddy(buddy.buddy_id, songId);
      addToast({
        type: 'success',
        title: 'Gentle wave sent',
        message: `Sent a warm hello${songId ? ` with "${currentSong?.title}"` : ''} to ${buddy.display_name}.`,
      });
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not send wave', message: e.message });
    }
  };

  const qrMatrix = useMemo(
    () => (inviteData ? buildDeterministicQrMatrix(inviteData.url) : []),
    [inviteData]
  );

  const buddyByUserId = useMemo(() => {
    const map = new Map<string, MoodBuddyItem>();
    for (const b of buddies) map.set(b.buddy_id, b);
    return map;
  }, [buddies]);

  if (!isAuthenticated) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
        <GlassCard className="p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-teal-500/15 border border-teal-400/30 flex items-center justify-center mx-auto">
            <Users className="w-6 h-6 text-teal-400" />
          </div>
          <h1 className="text-2xl font-bold text-white">Friends on MoodTide</h1>
          <p className="text-sm text-zinc-400 max-w-md mx-auto">
            {inviteToken
              ? 'Sign in or create an account to accept your friend invite and share calming music privately.'
              : 'Connect only with people you already know via exact @handle or invite link. Sign in to view your circle.'}
          </p>
          <div className="pt-2">
            <Button onClick={onOpenAuth}>Sign in to continue</Button>
          </div>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white flex items-center gap-2.5">
            <Users className="w-7 h-7 text-teal-400" />
            Friends &amp; Mood Buddies
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Private, opt-in connections only — strangers can never browse your profile or history.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={openQrModal}>
            <QrCode className="w-4 h-4 mr-1.5" />
            Share invite link / QR
          </Button>
          {onNavigate && (
            <Button variant="secondary" onClick={() => onNavigate('inbox')}>
              Open Inbox
            </Button>
          )}
        </div>
      </div>

      {inviteToken && (
        <GlassCard className="p-5 border-teal-400/40 bg-teal-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-teal-200">Friend Invite Link Ready</p>
            <p className="text-xs text-zinc-300 mt-0.5">
              Accept this invite to add your friend and exchange playlists or gentle waves.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button onClick={handleAcceptInvite} disabled={acceptingInvite}>
              <Check className="w-4 h-4 mr-1" />
              {acceptingInvite ? 'Connecting...' : 'Accept friend invite'}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                onClearInviteToken?.();
                if (typeof window !== 'undefined') window.history.replaceState(null, '', '/');
              }}
            >
              Dismiss
            </Button>
          </div>
        </GlassCard>
      )}

      {/* Exact @handle lookup */}
      <GlassCard className="p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-white">Find someone you know</h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Enter a friend&apos;s exact <code className="text-teal-300">@handle</code> — MoodTide never shows directories of strangers.
          </p>
        </div>

        <form onSubmit={handleLookupSubmit} className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500 text-sm font-mono">@</span>
            <input
              type="text"
              value={handleInput}
              onChange={(e) => setHandleInput(e.target.value)}
              placeholder="friend_handle"
              aria-label="Friend exact handle"
              className="w-full pl-8 pr-4 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-teal-400/70"
            />
          </div>
          <Button type="submit" disabled={lookupBusy || !handleInput.trim()}>
            <Search className="w-4 h-4 mr-1.5" />
            {lookupBusy ? 'Searching...' : 'Find exact @handle'}
          </Button>
        </form>

        {lookupError && (
          <p className="text-xs text-zinc-400 bg-zinc-900/70 border border-zinc-800 rounded-xl px-3.5 py-2.5">
            {lookupError}
          </p>
        )}

        {lookupResult && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-zinc-900/80 border border-zinc-800">
            <div>
              <p className="text-sm font-semibold text-white">{lookupResult.display_name}</p>
              <p className="text-xs text-teal-300 font-mono">@{lookupResult.handle}</p>
            </div>
            <div className="flex items-center gap-2">
              {lookupResult.is_self ? (
                <span className="text-xs text-zinc-400 px-2.5 py-1 rounded-full bg-zinc-800">That&apos;s you</span>
              ) : lookupResult.is_friend ? (
                <span className="text-xs text-teal-300 px-2.5 py-1 rounded-full bg-teal-500/15 border border-teal-400/30">
                  Already friends
                </span>
              ) : (
                <Button
                  onClick={() => handleSendFriendRequest(lookupResult.user_id)}
                  disabled={requestBusyId === lookupResult.user_id}
                >
                  <UserPlus className="w-4 h-4 mr-1.5" />
                  {requestBusyId === lookupResult.user_id ? 'Sending...' : 'Send request'}
                </Button>
              )}
              {!lookupResult.is_self && (
                <Button
                  variant="secondary"
                  onClick={() => handleBlockUser(lookupResult.user_id, `@${lookupResult.handle}`)}
                >
                  <ShieldBan className="w-4 h-4 mr-1" />
                  Block
                </Button>
              )}
            </div>
          </div>
        )}
      </GlassCard>

      {/* Friends list */}
      <GlassCard className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">Your Friends ({friends.length})</h2>
          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="text-xs text-zinc-400 hover:text-teal-300 inline-flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {friends.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No friends yet"
            body="Share your invite link or search an exact @handle above to connect with friends."
            actionLabel="Share invite link"
            onAction={openQrModal}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {friends.map((friend) => {
              const buddy = buddyByUserId.get(friend.user_id);
              const myUserId = currentUser?.user_id || '';
              const incomingBuddyInvite =
                buddy?.status === 'pending' && buddy.requested_by !== myUserId;

              return (
                <div
                  key={friend.user_id}
                  className="p-4 rounded-xl bg-zinc-900/70 border border-zinc-800 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-full bg-gradient-to-br from-teal-500/30 to-indigo-500/30 border border-teal-400/30 flex items-center justify-center text-sm font-bold text-teal-200 shrink-0">
                        {(friend.display_name || friend.handle || '?').slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{friend.display_name}</p>
                        <p className="text-xs text-zinc-400 font-mono truncate">
                          {friend.handle ? `@${friend.handle}` : 'MoodTide friend'}
                        </p>
                      </div>
                    </div>
                    {buddy?.status === 'active' && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/30 shrink-0">
                        Mood Buddy
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!buddy && (
                      <Button variant="secondary" onClick={() => handleRequestBuddy(friend.user_id)}>
                        <HeartHandshake className="w-3.5 h-3.5 mr-1" />
                        Mood Buddy
                      </Button>
                    )}
                    {incomingBuddyInvite && (
                      <Button onClick={() => handleRequestBuddy(friend.user_id)}>
                        <Check className="w-3.5 h-3.5 mr-1" />
                        Accept Buddy
                      </Button>
                    )}
                    {buddy?.status === 'pending' && !incomingBuddyInvite && (
                      <span className="text-xs text-zinc-500 px-2 py-1">Buddy invite sent</span>
                    )}
                    <button
                      type="button"
                      onClick={() => handleRemoveFriend(friend)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"
                    >
                      <UserMinus className="w-3.5 h-3.5" />
                      Remove
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBlockUser(friend.user_id, friend.display_name)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-red-300/80 hover:text-red-200 hover:bg-red-500/10"
                    >
                      <ShieldBan className="w-3.5 h-3.5" />
                      Block
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </GlassCard>

      {/* B90: Quiet Mood Buddies section */}
      <GlassCard className="p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-300" />
              Mood Buddies
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Opt in with 1–2 close friends to send a quiet &ldquo;Thinking of you&rdquo; listening wave — no streaks or pressure.
            </p>
          </div>
          {currentSong && (
            <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeCurrentSong}
                onChange={(e) => setIncludeCurrentSong(e.target.checked)}
                className="rounded border-zinc-700 bg-zinc-900 text-teal-400 focus:ring-teal-400"
              />
              Attach &ldquo;{currentSong.title}&rdquo;
            </label>
          )}
        </div>

        {buddies.length === 0 ? (
          <p className="text-xs text-zinc-500">
            Tap &ldquo;Mood Buddy&rdquo; on any friend card above to send a mutual opt-in invite.
          </p>
        ) : (
          <div className="space-y-2.5">
            {buddies.map((b) => {
              const myUserId = currentUser?.user_id || '';
              const isIncomingPending = b.status === 'pending' && b.requested_by !== myUserId;
              return (
                <div
                  key={b.buddy_id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800"
                >
                  <div>
                    <p className="text-sm font-medium text-white">{b.display_name}</p>
                    <p className="text-xs text-zinc-400 font-mono">
                      {b.handle ? `@${b.handle}` : ''} · {b.status === 'active' ? 'Active Mood Buddy' : 'Pending opt-in'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {b.status === 'active' ? (
                      <Button onClick={() => handleNudgeBuddy(b)}>
                        <HeartHandshake className="w-4 h-4 mr-1.5" />
                        Send gentle wave
                      </Button>
                    ) : isIncomingPending ? (
                      <Button onClick={() => handleRequestBuddy(b.buddy_id)}>
                        <Check className="w-4 h-4 mr-1.5" />
                        Accept opt-in
                      </Button>
                    ) : (
                      <span className="text-xs text-zinc-400">Waiting for confirmation</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </GlassCard>

      {/* Blocked Users */}
      {blocked.length > 0 && (
        <GlassCard className="p-5 space-y-3">
          <h2 className="text-sm font-semibold text-zinc-200">Blocked Users ({blocked.length})</h2>
          <div className="space-y-2">
            {blocked.map((b) => (
              <div
                key={b.user_id}
                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 text-xs"
              >
                <div>
                  <span className="font-medium text-zinc-200">{b.display_name}</span>
                  {b.handle && <span className="ml-2 font-mono text-zinc-500">@{b.handle}</span>}
                </div>
                <Button variant="secondary" onClick={() => handleUnblockUser(b.user_id)}>
                  Unblock
                </Button>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* QR Invite Modal */}
      {qrModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Share friend invite link and QR code"
        >
          <GlassCard className="w-full max-w-md p-6 space-y-5 relative">
            <button
              type="button"
              onClick={() => setQrModalOpen(false)}
              aria-label="Close invite modal"
              className="absolute top-4 right-4 text-zinc-400 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="space-y-1">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <QrCode className="w-5 h-5 text-teal-400" />
                Invite a Friend
              </h3>
              <p className="text-xs text-zinc-400">
                Single-use or 7-day private link — only share with people you trust.
              </p>
            </div>

            {qrLoading || !inviteData ? (
              <div className="py-12 text-center text-sm text-zinc-400">Creating private invite...</div>
            ) : (
              <div className="space-y-4">
                <div className="bg-white p-4 rounded-2xl w-48 h-48 mx-auto flex items-center justify-center shadow-inner">
                  <svg
                    viewBox={`0 0 ${qrMatrix.length} ${qrMatrix.length}`}
                    className="w-full h-full"
                    role="img"
                    aria-label="Friend invite QR code"
                  >
                    {qrMatrix.map((row, r) =>
                      row.map((filled, c) =>
                        filled ? (
                          <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#09090b" />
                        ) : null
                      )
                    )}
                  </svg>
                </div>

                <div className="p-3 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-300 break-all">
                  {inviteData.url}
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-zinc-500">Expires in {inviteData.expires_in_days} days</span>
                  <Button onClick={copyInviteUrl}>
                    {copiedUrl ? <Check className="w-4 h-4 mr-1.5" /> : <Copy className="w-4 h-4 mr-1.5" />}
                    {copiedUrl ? 'Copied' : 'Copy invite link'}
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
