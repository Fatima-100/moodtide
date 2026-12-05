import React from 'react';
import { Waves } from 'lucide-react';
import { Button } from './Button';

export interface EmptyStateProps {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon: Icon = Waves,
  title,
  body,
  actionLabel,
  onAction,
  className = '',
}) => (
  <div
    className={`rounded-3xl border border-zinc-800/80 bg-zinc-900/40 p-6 sm:p-8 text-center space-y-3 ${className}`}
  >
    <div className="w-11 h-11 rounded-2xl bg-teal-500/10 border border-teal-500/25 flex items-center justify-center mx-auto text-teal-400">
      <Icon className="w-5 h-5" />
    </div>
    <h3 className="text-base font-semibold text-white">{title}</h3>
    <p className="text-xs sm:text-sm text-zinc-400 max-w-md mx-auto leading-relaxed">{body}</p>
    {actionLabel && onAction && (
      <div className="pt-1">
        <Button size="sm" variant="secondary" onClick={onAction}>
          {actionLabel}
        </Button>
      </div>
    )}
  </div>
);
