/**
 * Batched event tracking client (task B15, SEC-06/SEC-07).
 * Queues events and flushes every 5s or at 20 events via POST /api/events.
 * Flushes remaining events on page hide using fetch(..., { keepalive: true, credentials: 'include' })
 * with cookie authentication and X-CSRF-Token (no localStorage bearer tokens).
 */
import { ensureCsrfToken, getCsrfToken } from './api';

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
  | 'view'
  | 'playback_error';

export interface TrackEventInput {
  song_id?: string | null;
  suggestion_id?: string | null;
  decision_id?: string | null;
  client_event_id?: string | null;
  position?: number | null;
  value?: number | null;
  context?: Record<string, unknown>;
}

const API_BASE = import.meta.env.VITE_API_URL || '/api';
const FLUSH_INTERVAL_MS = 5000;
const FLUSH_BATCH_SIZE = 20;
const MAX_QUEUE_SIZE = 100;

const SESSION_ID = `ses_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;

let queue: Array<Record<string, unknown>> = [];
const seenImpressions = new Set<string>();
const retriedIds = new Set<string>();
let timer: ReturnType<typeof setInterval> | null = null;
let listenersBound = false;

export function makeClientEventId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `ce_${crypto.randomUUID()}`;
    }
  } catch {
    // fallback below
  }
  return `ce_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function getSessionId(): string {
  return SESSION_ID;
}

let eventsAuthenticated = false;

export function setEventsAuthenticated(enabled: boolean): void {
  eventsAuthenticated = enabled;
  if (!enabled) {
    queue = [];
    seenImpressions.clear();
  }
}

export async function flushEvents(keepalive = false): Promise<void> {
  if (queue.length === 0) return;
  if (!eventsAuthenticated) {
    queue = [];
    return;
  }

  const batch = queue.splice(0, 50);
  const requeueRetryable = () => {
    if (keepalive) return;
    const retryable: Array<Record<string, unknown>> = [];
    for (const item of batch) {
      const ceid = typeof item.client_event_id === 'string' ? item.client_event_id : '';
      if (ceid && !retriedIds.has(ceid)) {
        retriedIds.add(ceid);
        retryable.push(item);
      }
    }
    if (retryable.length > 0) {
      queue = [...retryable, ...queue].slice(0, MAX_QUEUE_SIZE);
    }
  };

  try {
    const csrf = getCsrfToken() || (keepalive ? null : await ensureCsrfToken(false));
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-MoodTide-Client': 'browser',
      ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
    };
    const res = await fetch(`${API_BASE}/events`, {
      method: 'POST',
      keepalive,
      credentials: 'include',
      headers,
      body: JSON.stringify({ session_id: SESSION_ID, events: batch }),
    });
    if (!res.ok && res.status >= 500) {
      requeueRetryable();
    }
  } catch {
    requeueRetryable();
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
  if (!eventsAuthenticated) return;
  if (eventType !== 'checkin' && eventType !== 'search' && eventType !== 'view' && !data.song_id) {
    return;
  }

  ensureRunning();
  const normalizedPos =
    typeof data.position === 'number' && Number.isFinite(data.position)
      ? Math.max(0, Math.round(data.position))
      : undefined;

  queue.push({
    client_event_id: data.client_event_id || makeClientEventId(),
    event_type: eventType,
    session_id: SESSION_ID,
    song_id: data.song_id ?? undefined,
    suggestion_id: data.suggestion_id ?? undefined,
    decision_id: data.decision_id ?? undefined,
    position: normalizedPos,
    value: data.value ?? undefined,
    context: data.context ?? {},
    at: new Date().toISOString(),
  });
  if (queue.length > MAX_QUEUE_SIZE) {
    queue = queue.slice(-MAX_QUEUE_SIZE);
  }

  if (queue.length >= FLUSH_BATCH_SIZE) {
    void flushEvents(false);
  }
}

/** Record an impression at most once per (song_id, suggestion_id, decision_id) in this tab session. */
export function trackImpressionOnce(
  songId: string,
  suggestionId?: string | null,
  position?: number,
  decisionId?: string | null,
): boolean {
  const key = `${songId}:${suggestionId ?? ''}:${decisionId ?? ''}`;
  if (seenImpressions.has(key)) return false;
  seenImpressions.add(key);
  track('impression', {
    song_id: songId,
    suggestion_id: suggestionId ?? null,
    decision_id: decisionId ?? null,
    position: typeof position === 'number' ? Math.max(0, Math.round(position)) : undefined,
  });
  return true;
}

/** Test helper: inspect queue length and reset state. */
export function _resetEventsForTest(): void {
  queue = [];
  seenImpressions.clear();
  retriedIds.clear();
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

export function _getQueueLengthForTest(): number {
  return queue.length;
}

export function _getQueueForTest(): Array<Record<string, unknown>> {
  return queue.map((item) => ({ ...item }));
}
