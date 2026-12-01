/**
 * Plan limit formatting and error detection helpers (B8, B21, B22).
 * Matches backend 402 { code: 'LIMIT_REACHED', metric, limit, used } responses (A25).
 */
export type LimitMetric = 'skips' | 'refreshes' | 'journeys' | 'playlists';

export interface PlanUsage {
  metric: LimitMetric;
  used: number;
  limit: number | null; // null means unlimited (Premium)
}

export function isLimitReachedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; code?: string };
  return e.status === 402 || e.code === 'LIMIT_REACHED';
}

export function isAtLimit(usage: PlanUsage): boolean {
  return usage.limit !== null && usage.used >= usage.limit;
}

export function remainingCount(usage: PlanUsage): number | null {
  if (usage.limit === null) return null;
  return Math.max(0, usage.limit - usage.used);
}

export function formatLimitMeter(usage: PlanUsage): string {
  if (usage.limit === null) return `Unlimited ${usage.metric}`;
  return `${usage.used} of ${usage.limit} ${usage.metric} today`;
}
