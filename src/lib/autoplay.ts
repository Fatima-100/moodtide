export const PRELOAD_PROGRESS_RATIO = 0.70;
export const IDLE_PAUSE_MS = 2 * 60 * 60 * 1000;
export const QUICK_SKIP_SEC = 10;

export function shouldPreloadNext(progressSec: number, durationSec: number): boolean {
  if (!Number.isFinite(progressSec) || !Number.isFinite(durationSec) || durationSec <= 0) {
    return false;
  }
  return progressSec / durationSec >= PRELOAD_PROGRESS_RATIO;
}

export function isIdleTimeoutReached(
  lastInteractionMs: number,
  nowMs = Date.now(),
  limitMs = IDLE_PAUSE_MS
): boolean {
  if (!Number.isFinite(lastInteractionMs) || lastInteractionMs <= 0) return false;
  return nowMs - lastInteractionMs >= limitMs;
}

export function contentTypeLockLabel(contentType?: string | null): string {
  return contentType === 'islamic' ? 'Staying in Devotional' : 'Staying in Music';
}
