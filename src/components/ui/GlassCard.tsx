import React from 'react';

export interface GlassCardProps extends React.HTMLAttributes<HTMLDivElement> {
  glow?: boolean;
}

export const GlassCard: React.FC<GlassCardProps> = ({
  glow = false,
  className = '',
  children,
  ...props
}) => (
  <div
    className={`ct-glass rounded-3xl border p-5 sm:p-6 transition-all duration-300 ${
      glow ? 'shadow-[0_12px_40px_-14px_var(--mood-glow)]' : ''
    } ${className}`}
    {...props}
  >
    {children}
  </div>
);
