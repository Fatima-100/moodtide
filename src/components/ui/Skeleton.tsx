import React from 'react';

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  rounded?: 'md' | 'xl' | 'full';
}

const RADIUS = { md: 'rounded-md', xl: 'rounded-xl', full: 'rounded-full' };

export const Skeleton: React.FC<SkeletonProps> = ({ rounded = 'xl', className = '', ...props }) => (
  <div
    aria-hidden="true"
    className={`animate-pulse bg-zinc-800/80 ${RADIUS[rounded]} ${className}`}
    {...props}
  />
);
