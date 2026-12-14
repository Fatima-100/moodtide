import React from 'react';
import { LISTENING_GOALS, type ListeningGoal } from '../lib/goals';

interface GoalSelectorProps {
  value: ListeningGoal | null;
  onChange: (goal: ListeningGoal | null) => void;
  compact?: boolean;
  loading?: boolean;
  label?: string;
}

export const GoalSelector: React.FC<GoalSelectorProps> = ({
  value,
  onChange,
  compact = false,
  loading = false,
  label = 'Listening goal (optional)',
}) => {
  return (
    <div className="space-y-1.5" data-testid="goal-selector">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-mt-muted">{label}</span>
        <div className="flex items-center gap-2">
          {loading && (
            <span
              className="text-[11px] text-mt-teal animate-pulse"
              aria-live="polite"
            >
              Updating upcoming queue…
            </span>
          )}
          {value && (
            <button
              type="button"
              onClick={() => onChange(null)}
              className="text-[11px] text-mt-muted hover:text-mt-text underline underline-offset-2 focus:outline-none"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      <div
        role="radiogroup"
        aria-label={label}
        className={`flex flex-wrap ${compact ? 'gap-1.5' : 'gap-2'}`}
      >
        {LISTENING_GOALS.map((opt) => {
          const selected = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={selected}
              data-goal={opt.id}
              title={opt.description}
              onClick={() => onChange(selected ? null : opt.id)}
              className={`rounded-full font-medium transition-colors border focus:outline-none focus-visible:ring-2 focus-visible:ring-mt-teal ${
                compact ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-xs sm:text-sm'
              } ${
                selected
                  ? 'bg-mt-teal/20 border-mt-teal text-mt-teal shadow-sm'
                  : 'bg-mt-surface/60 border-mt-border text-mt-muted hover:text-mt-text hover:border-mt-teal/40'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
};
