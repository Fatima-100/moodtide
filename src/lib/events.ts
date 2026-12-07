/**
 * Batched event tracking client (task B15).
 * Queues events and flushes every 5s or at 20 events via POST /api/events.
 * Flushes remaining events on page hide using fetch(..., { keepalive: true }) with Bearer auth.
 */

export type EventType =
  | 'impression'
  | 'play_start'
  | 'play_end'
  | 'skip'
  | 'replay'
  | 'like'
  | 'add_to_playlist'
  | 'share'
  | 'checkin'
  | 'not_my_mood'
  | 'dwell'
  | 'tap'
  | 'scroll_past'
  | 'search'
  | 'view';

export interface TrackEventInput {
  song_id?: string | null;
  suggestion_id?: string | null;
  position?: number | null;
  value?: number | null;
  context?: Record<string, unknown>;
}

const API_BASE = import.meta.env.VITE_API_URL || '/api';
const FLUSH_INTERVAL_MS = 5000;
const FLUSH_BATCH_SIZE = 20;

const SESSION_ID = `ses_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

let queue: Array<Record<string, unknown>> = [];
const seenImpressions = new Set<string>();
let timer: ReturnType<typeof setInterval> | null = null;
let listenersBound = false;

export function getSessionId(): string {
  return SESSION_ID;
}

function getAuthToken(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem('moodtide_token') : null;
  } catch {
    return null;
  }
}

export async function flushEvents(keepalive = false): Promise<void> {
  if (queue.length === 0) return;
  const token = getAuthToken();
  if (!token) {
    queue = [];
    return;
  }

  const batch = queue.splice(0, 50);
  try {
    await fetch(`${API_BASE}/events`, {
      method: 'POST',
      keepalive,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ session_id: SESSION_ID, events: batch }),
    });
  } catch {
    // Drop on network failure so offline/unauthenticated sessions never leak memory
  }
}

function ensureRunning() {
  if (typeof window === 'undefined') return;
  if (!timer) {
    timer = setInterval(() => {
      void flushEvents(false);
    }, FLUSH_INTERVAL_MS);
  }
  if (!listenersBound) {
    listenersBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void flushEvents(true);
    });
    window.addEventListener('pagehide', () => {
      void flushEvents(true);
    });
  }
}

/** Queue one event to be batched and sent to POST /api/events. */
export function track(eventType: EventType, data: TrackEventInput = {}): void {
  if (!getAuthToken()) return;
  if (eventType !== 'checkin' && !data.song_id) return;

  ensureRunning();
  queue.push({
    event_type: eventType,
    session_id: SESSION_ID,
    song_id: data.song_id ?? undefined,
    suggestion_id: data.suggestion_id ?? undefined,
    position: data.position ?? undefined,
    value: data.value ?? undefined,
    context: data.context ?? {},
    at: new Date().toISOString(),
  });

  if (queue.length >= FLUSH_BATCH_SIZE) {
    void flushEvents(false);
  }
}

/** Record an impression at most once per (song_id, suggestion_id) in this tab session. */
export function trackImpressionOnce(songId: string, suggestionId?: string | null, position?: number): boolean {
  const key = `${songId}:${suggestionId ?? ''}`;
  if (seenImpressions.has(key)) return false;
  seenImpressions.add(key);
  track('impression', { song_id: songId, suggestion_id: suggestionId ?? null, position });
  return true;
}

/** Test helper: inspect queue length and reset state. */
export function _resetEventsForTest(): void {
  queue = [];
  seenImpressions.clear();
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

export function _getQueueLengthForTest(): number {
  return queue.length;
}
