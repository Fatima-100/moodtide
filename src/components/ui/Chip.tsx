import React from 'react';

export interface ChipProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  selected?: boolean;
}

export const Chip: React.FC<ChipProps> = ({ selected = false, className = '', children, ...props }) => (
  <button
    type="button"
    aria-pressed={selected}
    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 ${
      selected
        ? 'border-teal-400/60 bg-teal-500/20 text-teal-200'
        : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500 hover:text-zinc-100'
    } ${className}`}
    {...props}
  >
    {children}
  </button>
);
