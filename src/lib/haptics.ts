export const HAPTICS_STORAGE_KEY = 'moodtide_haptics';
export const MILESTONE_PREFIX = 'moodtide_milestone_';

export type FirstMilestone = 'first_like' | 'first_playlist' | 'first_journey';

export function isHapticsEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(HAPTICS_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setHapticsEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HAPTICS_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage failure
  }
}

export function tapHaptic(ms = 10): void {
  if (!isHapticsEnabled() || typeof navigator === 'undefined') return;
  try {
    navigator.vibrate?.(ms);
  } catch {
    // ignore unsupported device API
  }
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Claim a gentle first-time milestone badge once; returns true only on first unlock. */
export function claimFirstMilestone(
  key: FirstMilestone,
  storage: StorageLike | null = defaultStorage()
): boolean {
  if (!storage) return false;
  try {
    const fullKey = `${MILESTONE_PREFIX}${key}`;
    if (storage.getItem(fullKey) === '1') return false;
    storage.setItem(fullKey, '1');
    return true;
  } catch {
    return false;
  }
}
