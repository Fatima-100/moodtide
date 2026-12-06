import React, { useEffect, useState } from 'react';
import { Send, X, Users } from 'lucide-react';
import { socialApi, inboxApi, FriendItem } from '../lib/api';
import { useApp } from '../context/AppContext';
import { GlassCard, Button } from './ui';

interface ShareWithFriendModalProps {
  open: boolean;
  onClose: () => void;
  itemType: 'song' | 'playlist' | 'journey';
  itemId: string;
  itemTitle: string;
}

export const ShareWithFriendModal: React.FC<ShareWithFriendModalProps> = ({
  open,
  onClose,
  itemType,
  itemId,
  itemTitle,
}) => {
  const { isAuthenticated, addToast } = useApp();
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedFriendId, setSelectedFriendId] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open || !isAuthenticated) return;
    setLoading(true);
    socialApi
      .listFriends()
      .then((res) => {
        const list = res.friends || [];
        setFriends(list);
        if (list.length > 0 && !selectedFriendId) {
          setSelectedFriendId(list[0].user_id);
        }
      })
      .catch(() => setFriends([]))
      .finally(() => setLoading(false));
  }, [open, isAuthenticated]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFriendId) return;
    setSending(true);
    try {
      await inboxApi.share({
        recipient_id: selectedFriendId,
        item_type: itemType,
        item_id: itemId,
        note: note.trim() || undefined,
      });
      addToast({
        type: 'success',
        title: 'Shared with friend',
        message: `Sent "${itemTitle}" to their inbox.`,
      });
      setNote('');
      onClose();
    } catch (err: any) {
      addToast({ type: 'error', title: 'Could not share', message: err.message });
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Share with a friend"
    >
      <GlassCard className="w-full max-w-md p-6 space-y-4 relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close share sheet"
          className="absolute top-4 right-4 text-zinc-400 hover:text-white"
        >
          <X className="w-5 h-5" />
        </button>

        <div>
          <h3 className="text-lg font-bold text-white flex items-center gap-2">
            <Send className="w-4 h-4 text-teal-400" />
            Share with a friend
          </h3>
          <p className="text-xs text-zinc-400 mt-1 truncate">
            {itemType.toUpperCase()}: <span className="text-zinc-200">{itemTitle}</span>
          </p>
        </div>

        {!isAuthenticated ? (
          <p className="text-xs text-zinc-400">Sign in to share music privately with friends.</p>
        ) : loading ? (
          <p className="text-xs text-zinc-400 py-4">Loading your friends...</p>
        ) : friends.length === 0 ? (
          <div className="p-4 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-400 flex items-center gap-2.5">
            <Users className="w-4 h-4 text-teal-400 shrink-0" />
            <span>Add a friend first from your account menu &rarr; Friends &amp; Buddies.</span>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300" htmlFor="share-friend-select">
                Choose friend
              </label>
              <select
                id="share-friend-select"
                value={selectedFriendId}
                onChange={(e) => setSelectedFriendId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-white focus:outline-none focus:border-teal-400"
              >
                {friends.map((f) => (
                  <option key={f.user_id} value={f.user_id}>
                    {f.display_name} {f.handle ? `(@${f.handle})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <label className="font-medium text-zinc-300" htmlFor="share-note-input">
                  Add a gentle note (optional)
                </label>
                <span className="text-zinc-500 font-mono">{note.length}/140</span>
              </div>
              <textarea
                id="share-note-input"
                maxLength={140}
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Thought this calm track might help today..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-teal-400"
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={sending || !selectedFriendId}>
                <Send className="w-3.5 h-3.5 mr-1.5" />
                {sending ? 'Sending...' : 'Send'}
              </Button>
            </div>
          </form>
        )}
      </GlassCard>
    </div>
  );
};
