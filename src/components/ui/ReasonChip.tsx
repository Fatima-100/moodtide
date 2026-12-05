import React from 'react';
import { Sparkles } from 'lucide-react';

export interface ReasonChipProps extends React.HTMLAttributes<HTMLSpanElement> {
  text: string;
  exploration?: boolean;
}

export const ReasonChip: React.FC<ReasonChipProps> = ({
  text,
  exploration = false,
  className = '',
  ...props
}) => (
  <span
    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium max-w-full truncate ${
      exploration
        ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
        : 'border-zinc-700/80 bg-zinc-800/85 text-zinc-200'
    } ${className}`}
    title={text}
    {...props}
  >
    {exploration && <Sparkles className="w-3 h-3 shrink-0" />}
    <span className="truncate">{text}</span>
  </span>
);
