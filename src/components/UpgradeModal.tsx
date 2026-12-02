import React from 'react';
import { Crown } from 'lucide-react';
import { Modal, Button } from './ui';
import { useApp } from '../context/AppContext';

/** Modal shown automatically when any action hits HTTP 402 LIMIT_REACHED (task B22). */
export const UpgradeModal: React.FC<{ onSeePremium: () => void }> = ({ onSeePremium }) => {
  const { limitReached, dismissLimitModal } = useApp();

  if (!limitReached) return null;

  const summary =
    limitReached.metric && limitReached.limit != null
      ? `You have used ${limitReached.used ?? limitReached.limit} of ${limitReached.limit} ${limitReached.metric} today.`
      : limitReached.message;

  return (
    <Modal open={true} onClose={dismissLimitModal} title="Daily Free Limit Reached">
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5">
          <Crown className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-zinc-100">{summary}</p>
            <p className="text-xs text-zinc-400">
              Upgrade to Premium for unlimited skips, refreshes, mood journeys, and playlists. Your current song keeps playing.
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={dismissLimitModal}>
            Not now
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              dismissLimitModal();
              onSeePremium();
            }}
          >
            See Premium
          </Button>
        </div>
      </div>
    </Modal>
  );
};
