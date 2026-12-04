export const PWA_VISITS_KEY = 'moodtide_visits';
export const PWA_DISMISSED_KEY = 'moodtide_pwa_dismissed';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Increment visit counter and return true once the user reaches their 2nd visit and hasn't dismissed install. */
export function recordVisitAndCheckEligible(storage: StorageLike | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    const prev = Number(storage.getItem(PWA_VISITS_KEY) || '0');
    const next = Number.isFinite(prev) && prev >= 0 ? Math.floor(prev) + 1 : 1;
    storage.setItem(PWA_VISITS_KEY, String(next));
    const dismissed = storage.getItem(PWA_DISMISSED_KEY) === '1';
    return next >= 2 && !dismissed;
  } catch {
    return false;
  }
}

export function dismissInstallPrompt(storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(PWA_DISMISSED_KEY, '1');
  } catch {
    // ignore storage restriction
  }
}

export function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    Boolean(window.matchMedia?.('(display-mode: standalone)').matches) ||
    Boolean((navigator as unknown as { standalone?: boolean }).standalone)
  );
}
