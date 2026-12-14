import React, { useState } from 'react';
import { Sparkles, SkipForward, ThumbsDown, HelpCircle, Lock, Play } from 'lucide-react';
import { NextBrainResponse } from '../lib/api';
import { contentTypeLockLabel } from '../lib/autoplay';
import { formatGoalReason, labelForGoal } from '../lib/goals';
import { Badge } from './ui';

interface UpNextCardProps {
  upNext: NextBrainResponse;
  compact?: boolean;
  onPlayNow: () => void;
  onSkip: () => void;
  onNotForMe: () => void;
}

export const UpNextCard: React.FC<UpNextCardProps> = ({
  upNext,
  compact = false,
  onPlayNow,
  onSkip,
  onNotForMe,
}) => {
  const [whyOpen, setWhyOpen] = useState(false);
  const song = upNext.next_song;
  if (!song) return null;

  const lockText = contentTypeLockLabel(upNext.content_type_locked);
  const artistName = song.artist_name || 'Artist';
  const goalLabel = labelForGoal(upNext.goal);
  const displayReason = formatGoalReason(upNext.reason_code, upNext.reason);

  if (compact) {
    return (
      <div className="max-w-7xl mx-auto mb-2 rounded-xl border border-zinc-800/80 bg-zinc-900/80 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onPlayNow}
            className="inline-flex items-center gap-1.5 font-semibold text-teal-300 hover:text-teal-200 truncate"
          >
            <Play className="w-3 h-3 shrink-0" />
            <span className="text-[11px] uppercase tracking-wider text-zinc-400">Up next:</span>
            <span className="truncate text-zinc-100" dir="auto">{song.title}</span>
            <span className="text-zinc-400 font-normal truncate hidden sm:inline" dir="auto">— {artistName}</span>
          </button>
          {goalLabel && (
            <span className="inline-flex items-center text-[10px] text-teal-200 bg-teal-500/15 border border-teal-400/30 rounded-full px-1.5 py-0.5">
              {goalLabel}
            </span>
          )}
          {upNext.is_exploration && (
            <span title="Discovery pick" className="inline-flex items-center gap-0.5 text-[10px] text-amber-300 bg-amber-500/10 border border-amber-400/30 rounded-full px-1.5 py-0.5">
              <Sparkles className="w-2.5 h-2.5" /> New
            </span>
          )}
          <span className="hidden md:inline-flex items-center gap-1 text-[10px] text-zinc-400 bg-zinc-800/80 rounded-full px-2 py-0.5">
            <Lock className="w-2.5 h-2.5" /> {lockText}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {displayReason && (
            <span className="hidden lg:inline text-[11px] text-zinc-400 truncate max-w-[240px]">
              {displayReason}
            </span>
          )}
          <button
            type="button"
            onClick={onSkip}
            className="px-2 py-0.5 rounded-md border border-zinc-700 text-[11px] text-zinc-300 hover:bg-zinc-800"
          >
            Skip
          </button>
          <button
            type="button"
            onClick={onNotForMe}
            className="px-2 py-0.5 rounded-md border border-zinc-700 text-[11px] text-zinc-300 hover:text-rose-300 hover:border-rose-500/40"
          >
            Not for me
          </button>
          <button
            type="button"
            onClick={() => setWhyOpen((o) => !o)}
            aria-expanded={whyOpen}
            className="px-2 py-0.5 rounded-md border border-zinc-700 text-[11px] text-teal-300 hover:bg-zinc-800"
          >
            Why?
          </button>
        </div>

        {whyOpen && (
          <div className="w-full pt-1.5 border-t border-zinc-800/70 text-[11px] text-zinc-300 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{displayReason}</span>
            <span className="text-zinc-500">
              Intent: {upNext.intent.replace('_', ' ')} · Confidence {Math.round((upNext.confidence || 0) * 100)}% · Explore {Math.round((upNext.explore_rate || 0) * 100)}% ({upNext.explore_mode})
            </span>
          </div>
        )}
      </div>
    );
  }

  return (
    <section
      aria-label="Up Next"
      className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
          <span>Up Next</span>
          {goalLabel && <Badge tone="teal">{goalLabel}</Badge>}
          {upNext.is_exploration && (
            <Badge tone="amber" className="inline-flex items-center gap-1">
              <Sparkles className="w-3 h-3" /> Exploration pick
            </Badge>
          )}
        </div>
        <Badge tone="neutral" className="inline-flex items-center gap-1">
          <Lock className="w-3 h-3" /> {lockText}
        </Badge>
      </div>

      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={onPlayNow} className="min-w-0 text-start group">
          <p className="text-sm font-semibold text-white group-hover:text-teal-300 truncate" dir="auto">
            {song.title}
          </p>
          <p className="text-xs text-zinc-400 truncate" dir="auto">
            {artistName}
          </p>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onSkip}
            className="inline-flex items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-950/70 px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
          >
            <SkipForward className="w-3.5 h-3.5" /> Skip
          </button>
          <button
            type="button"
            onClick={onNotForMe}
            className="inline-flex items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-950/70 px-2.5 py-1.5 text-xs text-zinc-300 hover:text-rose-300 hover:border-rose-500/40"
          >
            <ThumbsDown className="w-3.5 h-3.5" /> Not for me
          </button>
          <button
            type="button"
            onClick={() => setWhyOpen((o) => !o)}
            aria-expanded={whyOpen}
            className="inline-flex items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-950/70 px-2.5 py-1.5 text-xs text-teal-300 hover:bg-zinc-800"
          >
            <HelpCircle className="w-3.5 h-3.5" /> Why?
          </button>
        </div>
      </div>

      <p className="text-xs text-zinc-400">{displayReason}</p>

      {whyOpen && (
        <div className="rounded-xl bg-zinc-950/70 border border-zinc-800 px-3 py-2 text-[11px] text-zinc-300 space-y-0.5">
          <p>Intent: <span className="text-teal-300 font-medium">{upNext.intent.replace('_', ' ')}</span> · Model: <span className="font-mono">{upNext.model_version}</span></p>
          <p>Confidence: {Math.round((upNext.confidence || 0) * 100)}% · Explore mix: {Math.round((upNext.explore_rate || 0) * 100)}% ({upNext.explore_mode})</p>
        </div>
      )}
    </section>
  );
};
