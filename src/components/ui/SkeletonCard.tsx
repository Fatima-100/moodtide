import React from 'react';
import { Skeleton } from './Skeleton';

export interface SkeletonCardProps {
  lines?: number;
  className?: string;
}

export const SkeletonCard: React.FC<SkeletonCardProps> = ({ lines = 2, className = '' }) => (
  <div className={`rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-4 space-y-3 ${className}`}>
    <div className="flex items-center gap-3">
      <Skeleton className="w-12 h-12 rounded-xl shrink-0" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    </div>
    {lines > 2 && <Skeleton className="h-3 w-full" />}
  </div>
);
