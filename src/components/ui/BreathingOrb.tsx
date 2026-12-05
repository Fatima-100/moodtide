import React from 'react';

export interface BreathingOrbProps {
  mood?: string;
  size?: 'sm' | 'md' | 'lg';
  label?: string;
  className?: string;
}

const SIZES: Record<NonNullable<BreathingOrbProps['size']>, string> = {
  sm: 'w-11 h-11',
  md: 'w-20 h-20',
  lg: 'w-40 h-40',
};

export const BreathingOrb: React.FC<BreathingOrbProps> = ({
  mood = 'calm',
  size = 'md',
  label,
  className = '',
}) => (
  <div
    data-mood={mood}
    className={`relative inline-flex items-center justify-center shrink-0 ${SIZES[size]} ${className}`}
    role={label ? 'img' : undefined}
    aria-label={label}
    aria-hidden={label ? undefined : true}
  >
    <span
      className="ct-orb-halo absolute inset-0 rounded-full blur-xl opacity-50 transition-colors duration-300"
      style={{ background: 'radial-gradient(circle, var(--mood-accent), transparent 70%)' }}
    />
    <span
      className="ct-orb-core relative w-[78%] h-[78%] rounded-full border border-white/20 shadow-lg transition-colors duration-300"
      style={{
        background: 'radial-gradient(circle at 30% 30%, var(--mood-accent), var(--mood-bg-to))',
      }}
    />
  </div>
);
