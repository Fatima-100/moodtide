export const SLEEP_PRESETS_MIN = [15, 30, 45, 60] as const;
export const FOCUS_PRESETS_MIN = [25, 50] as const;

export function formatCountdown(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}
