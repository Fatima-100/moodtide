/**
 * Pure synchronization and emoji constants for Synchronized Listening Rooms.
 */

export const ALLOWED_ROOM_EMOJIS = ['❤️', '🔥', '🌊', '✨', '🎵', '👏'] as const;
export type RoomEmoji = (typeof ALLOWED_ROOM_EMOJIS)[number];

/**
 * Estimates drift-corrected playback position in seconds using the backend server timestamp.
 */
export function estimateDriftCorrectedPos(
  positionSec: number,
  isPlaying: boolean,
  serverTs: number,
  nowMs: number = Date.now(),
  durationSec?: number | null
): number {
  const base = Math.max(0, Number(positionSec) || 0);
  const raw = isPlaying
    ? base + Math.max(0, (nowMs - (Number(serverTs) || nowMs)) / 1000)
    : base;

  if (durationSec != null && Number.isFinite(durationSec) && durationSec > 0) {
    return Math.min(raw, durationSec);
  }
  return raw;
}
