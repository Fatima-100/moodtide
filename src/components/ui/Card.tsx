import React from 'react';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  padded?: boolean;
}

export const Card: React.FC<CardProps> = ({ padded = true, className = '', children, ...props }) => (
  <div
    className={`rounded-2xl border border-zinc-800 bg-zinc-900/80 shadow-[var(--shadow-card)] ${padded ? 'p-4 sm:p-6' : ''} ${className}`}
    {...props}
  >
    {children}
  </div>
);
