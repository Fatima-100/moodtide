import type { ListeningGoal } from './goals';

const API_BASE = import.meta.env.VITE_API_URL || '/api';

export class ApiError extends Error {
  status: number;
  code?: string;
  metric?: string;
  limit?: number;
  used?: number;
  constructor(message: string, status: number, code?: string, extra?: { metric?: string; limit?: number; used?: number }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.metric = extra?.metric;
    this.limit = extra?.limit;
    this.used = extra?.used;
  }
}
const browserTz = (): string | undefined => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; }
};
const LEGACY_TOKEN_KEY = 'moodtide_token';
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// SEC-06/SEC-07: In-memory CSRF token only — browser auth token is an HttpOnly cookie (never in localStorage).
let csrfToken: string | null = null;
let csrfInflight: Promise<string | null> | null = null;

export function purgeLegacyToken(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(LEGACY_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export function clearCsrfToken(): void {
  csrfToken = null;
  csrfInflight = null;
}

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export function getCsrfToken(): string | null {
  return csrfToken;
}

export function setToken(token: string | null) {
  // Legacy compatibility shim: always purge localStorage auth token so secrets never live in JS storage.
  void token;
  purgeLegacyToken();
}

export async function ensureCsrfToken(forceRefresh = false): Promise<string | null> {
  if (csrfToken && !forceRefresh) return csrfToken;
  if (csrfInflight && !forceRefresh) return csrfInflight;

  csrfInflight = fetch(`${API_BASE}/auth/csrf`, {
    method: 'GET',
    credentials: 'include',
    headers: { 'X-MoodTide-Client': 'browser' },
    cache: 'no-store',
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const body = await res.json().catch(() => ({}));
      const next = typeof body?.csrf_token === 'string' && body.csrf_token ? body.csrf_token : null;
      csrfToken = next;
      return next;
    })
    .catch(() => null)
    .finally(() => {
      csrfInflight = null;
    });

  return csrfInflight;
}

async function request<T>(path: string, options: RequestInit = {}, retriedCsrf = false): Promise<T> {
  const method = String(options.method || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-MoodTide-Client': 'browser',
    ...(options.headers as Record<string, string>),
  };

  if (MUTATING_METHODS.has(method)) {
    const token = await ensureCsrfToken(false);
    if (token) headers['X-CSRF-Token'] = token;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    method,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    // Retry once with a fresh rotated CSRF token (e.g. after server restart or multi-tab rotation)
    if (
      res.status === 403 &&
      !retriedCsrf &&
      MUTATING_METHODS.has(method) &&
      (body.code === 'CSRF_INVALID' || body.code === 'CSRF_MISSING')
    ) {
      await ensureCsrfToken(true);
      return request<T>(path, options, true);
    }
    if (res.status === 401 && !path.startsWith('/auth/')) {
      clearCsrfToken();
      purgeLegacyToken();
      window.dispatchEvent(new Event('moodtide:unauthorized'));
    }
    if (res.status === 402 && body.code === 'LIMIT_REACHED') {
      window.dispatchEvent(new CustomEvent('moodtide:limit_reached', {
        detail: {
          metric: body.metric,
          limit: body.limit,
          used: body.used,
          message: body.error || body.message || 'Daily plan limit reached',
        },
      }));
    }
    throw new ApiError(body.error || body.message || `HTTP ${res.status}`, res.status, body.code, {
      metric: body.metric,
      limit: body.limit,
      used: body.used,
    });
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json();
  if (data && typeof data === 'object' && typeof (data as { csrf_token?: unknown }).csrf_token === 'string') {
    csrfToken = (data as { csrf_token: string }).csrf_token;
  }
  return data;
}

export function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  return request<T>(path, {
    method: opts.method ?? 'GET',
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}

export interface AuthSessionSummary {
  session_id: string;
  auth_type: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  user_agent: string | null;
  current: boolean;
}

export const authApi = {
  csrf: () => ensureCsrfToken(true),
  login: (email: string, password: string, staySignedIn = true, mfaCode?: string) =>
    request<{ token?: string; user: any; csrf_token?: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email,
        password,
        stay_signed_in: staySignedIn,
        tz: browserTz(),
        ...(mfaCode ? { mfa_code: mfaCode } : {}),
      }),
    }),
  register: (username: string, email: string, password: string, inviteCode?: string) =>
    request<{ token?: string; user: any; csrf_token?: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(
        inviteCode?.trim()
          ? { username, email, password, invite_code: inviteCode.trim(), tz: browserTz() }
          : { username, email, password, tz: browserTz() },
      ),
    }),
  forgotPassword: (email: string) =>
    request<{ ok: boolean; message: string }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  resetPassword: (token: string, newPassword: string) =>
    request<{ ok: boolean; message: string }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, new_password: newPassword }),
    }),
  me: () => request<any>('/auth/me'),
  sessions: () => request<AuthSessionSummary[]>('/auth/sessions'),
  revokeSession: (sessionId: string) =>
    request<{ ok: boolean; session_id: string }>(`/auth/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }),
  logout: () =>
    request('/auth/logout', { method: 'POST' }).finally(() => {
      clearCsrfToken();
      purgeLegacyToken();
    }),
  logoutAll: () =>
    request('/auth/logout-all', { method: 'POST' }).finally(() => {
      clearCsrfToken();
      purgeLegacyToken();
    }),
};

export const catalogApi = {
  genres: (type?: 'music' | 'islamic') =>
    request<any[]>(type === 'islamic' ? '/genres?type=islamic' : '/genres'),
  artists: () => request<any[]>('/artists'),
  song: (songId: string) =>
    request<any>(`/songs/${encodeURIComponent(songId)}`),
  songs: (params?: {
    q?: string;
    genre?: string | null;
    artist?: string | null;
    type?: 'music' | 'islamic';
    source?: string | null;
    length?: string | null;
    sort?: string;
    limit?: number;
    offset?: number;
    region?: string | null;
  }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.genre) qs.set('genre', params.genre);
    if (params?.artist) qs.set('artist', params.artist);
    if (params?.type && params.type !== 'music') qs.set('type', params.type);
    if (params?.source && params.source !== 'all') qs.set('source', params.source);
    if (params?.length && params.length !== 'all') qs.set('length', params.length);
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.offset) qs.set('offset', String(params.offset));
    if (params?.region && params.region !== 'all') qs.set('region', params.region);
    return request<any[]>(`/songs?${qs}`);
  },
  stream: (songId: string) =>
    request<{ stream_url: string; expires_in: number | null }>(`/songs/${encodeURIComponent(songId)}/stream`),
  similar: (songId: string, limit = 5) =>
    request<{ songs?: any[]; similar?: any[] } | any[]>(`/songs/${encodeURIComponent(songId)}/similar?limit=${limit}`),
  smartSearch: (q: string, limit = 30) =>
    request<{
      query: string;
      recognized: { title: string; artist: string } | null;
      auto_imported: number;
      songs: any[];
    }>(`/songs/smart-search?q=${encodeURIComponent(q)}&limit=${limit}`),
};

export interface ChartTrack {
  position: number;
  title: string;
  artist: string;
  lastfm_url: string;
  song_id: string | null;
}

export const chartsApi = {
  pakistan: (limit = 20) =>
    request<{ country: string; source: string; fetched_at: string | null; tracks: ChartTrack[] }>(
      `/charts/pakistan?limit=${limit}`,
    ),
};

export const reportsApi = {
  create: (songId: string, reason: string, note?: string) =>
    request<{ report_id: string }>('/reports', {
      method: 'POST',
      body: JSON.stringify({ songId, reason, note: note?.trim() || undefined }),
    }),
};

export const feedbackApi = {
  create: (page: string, rating: number, text?: string) =>
    request<{ feedback_id: string }>('/feedback', {
      method: 'POST',
      body: JSON.stringify({ page, rating, text: text?.trim() || undefined }),
    }),
  taste: (payload: { songId: string; direction: 'more' | 'less'; shelfId?: string }) =>
    request<{
      ok: boolean;
      song_id: string;
      direction: 'more' | 'less';
      genre_affinity: number | null;
      artist_affinity: number | null;
      replacement_songs: any[];
    }>('/feedback/taste', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export interface BrowseShelfItem {
  song_id: string;
  title: string;
  duration_sec?: number | null;
  audio_url?: string | null;
  source?: string | null;
  external_id?: string | null;
  region?: string | null;
  content_type?: string | null;
  artist_id?: string | null;
  artist_name?: string;
  cover_url?: string | null;
  suggestion_id?: string | null;
  is_exploration?: boolean;
  reason?: string;
}

export interface BrowseShelf {
  id: string;
  title: string;
  items: BrowseShelfItem[];
}

export interface BrowseShelvesResponse {
  generated_at: string;
  shelves: BrowseShelf[];
}

export const browseApi = {
  shelves: () => request<BrowseShelvesResponse>('/browse/shelves'),
};
export const prefsApi = {
  get: () => request<{ region: string }>('/preferences'),
  setRegion: (region: string) => request<{ region: string }>('/preferences', { method: 'PUT', body: JSON.stringify({ region }) }),
};
export const moodApi = {
  current: () => request<any | null>('/mood/current'),
  detect: () => request<any>('/mood/detect', { method: 'POST' }),
  checkins: () => request<any[]>('/mood/checkins'),
  createCheckin: (
    mood: string,
    energy: number,
    goal?: ListeningGoal | null,
    source?: 'manual' | 'voice' | 'camera',
  ) => {
    const payload: Record<string, unknown> = { mood, energy };
    if (goal) payload.goal = goal;
    if (source && source !== 'manual') payload.source = source;
    return request<any>('/checkins', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  correct: (mood: string) =>
    request<{ mood: string; batch: any; suggestions: any[] }>('/mood/correct', {
      method: 'POST',
      body: JSON.stringify({ mood }),
    }),
};

export const suggestionsApi = {
  list: () => request<{ batch: any; suggestions: any[] }>('/suggestions'),
  generate: () =>
    request<{ batch_id: string }>('/suggestions/generate', { method: 'POST' }),
};

export const activityApi = {
  recordPlay: (payload: {
    songId: string;
    listenedSec?: number;
    completed?: boolean;
    source?: string;
    suggestionId?: string | null;
    decisionId?: string | null;
  }) =>
    request('/plays', { method: 'POST', body: JSON.stringify(payload) }),
  rate: (songId: string, stars: number, suggestionId?: string | null) =>
    request('/ratings', {
      method: 'POST',
      body: JSON.stringify({ songId, stars, suggestionId }),
    }),
  ratings: () => request<any[]>('/ratings'),
  history: () => request<any[]>('/history'),
};

export const playlistsApi = {
  list: () => request<any[]>('/playlists'),
  get: (id: string) => request<any>(`/playlists/${id}`),
  create: (name: string, description?: string) =>
    request<{ playlist_id: string }>('/playlists', {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    }),
    createJourney: (from: string, to: string, region?: string) =>
    request<{ playlist_id: string }>('/playlists/journey', {
      method: 'POST',
      body: JSON.stringify({ from, to, region }),
    }),
  addSong: (playlistId: string, songId: string) =>
    request(`/playlists/${playlistId}/songs`, {
      method: 'POST',
      body: JSON.stringify({ songId }),
    }),
  removeSong: (playlistId: string, songId: string) =>
    request(`/playlists/${playlistId}/songs/${songId}`, { method: 'DELETE' }),
  remove: (id: string) => request(`/playlists/${id}`, { method: 'DELETE' }),
};

export interface PlanStateResponse {
  plan: { plan_id: string; name: string; price_pkr_mock: number };
  subscription: {
    status: string;
    started_at: string;
    ends_at: string | null;
    cancel_at_period_end: boolean;
  } | null;
  limits: { refreshes: number | null; skips: number | null; journeys: number | null; playlists: number | null };
  usage: { refreshes: number; skips: number; journeys: number; playlists: number };
  day: string;
}

export const billingApi = {
  myPlan: () => request<PlanStateResponse>('/me/plan'),
  checkout: (payload: { plan_id: string; card_number: string; expiry: string; cvc: string }) =>
    request<{ invoice: any; subscription: any }>('/billing/checkout', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  cancel: () =>
    request<{ status: string; cancel_at_period_end: boolean; ends_at: string }>('/billing/cancel', {
      method: 'POST',
    }),
  invoices: () =>
    request<Array<{ invoice_id: string; amount_mock: number; status: string; created_at: string }>>('/billing/invoices'),
};

export const onboardingApi = {
  get: () =>
    request<{ completed: boolean; languages?: string[]; genres?: string[]; listening_times?: string[] }>('/onboarding'),
  submit: (payload: { languages: string[]; genres: string[]; listening_times: string[] }) =>
    request<{ batch_id: string; region: string; genres: string[]; taste_rows_seeded: number }>('/onboarding', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  saveTaste: (payload: {
    languages: string[];
    genres: string[];
    artist_ids?: string[];
    purposes?: string[];
    listen_times?: string[];
    adventurousness?: number;
  }) =>
    request<{
      onboarding_step: number;
      region: string;
      explore_rate: number;
      taste_rows_seeded: number;
      seed_artists_saved: number;
    }>('/onboarding/taste', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  mix: () => request<{ count: number; songs: any[] }>('/onboarding/mix'),
  complete: (lovedSongIds: string[]) =>
    request<{
      onboarding_step: number;
      batch_id: string;
      loved_songs_seeded: number;
      explore_rate: number;
      region: string;
    }>('/onboarding/complete', {
      method: 'POST',
      body: JSON.stringify({ loved_song_ids: lovedSongIds }),
    }),
};

export interface UserProfileV2 {
  user_id: string;
  username: string;
  email: string;
  tz: string;
  region_pref: string;
  explore_rate: number;
  handle: string | null;
  display_name: string;
  age_band: 'under_18' | '18_24' | '25_34' | '35_44' | '45_plus' | null;
  profession: string | null;
  relationship_status: string;
  personalise_with_status: boolean;
  city: string | null;
  languages: string[];
  purposes: string[];
  listen_times: string[];
  adventurousness: number;
  profile_visibility: 'friends_only' | 'public';
  history_paused: boolean;
  autoplay_enabled: boolean;
  autoplay_library_only: boolean;
  prayer_aware: boolean;
  onboarding_step: number;
  is_under_18: boolean;
  seed_artists: Array<{ artist_id: string; name: string; country?: string | null }>;
}

export const profileApi = {
  get: () => request<UserProfileV2>('/profile'),
  update: (patch: Partial<UserProfileV2> & { tz?: string }) =>
    request<UserProfileV2>('/profile', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  checkHandle: (handle: string) =>
    request<{ handle: string; available: boolean }>(
      `/profile/handle-available?handle=${encodeURIComponent(handle)}`
    ),
};

export interface HomeResponse {
  greeting: { title: string; subtitle: string; time_of_day: string; weekday: string };
  current_mood: {
    mood: string;
    confidence: number;
    should_talk_it_through: boolean;
    accent: string;
    calculated_at?: string;
  };
  mood_weather: { label: string; icon: string; mood: string };
  onboarding_step: number;
  shelves: Array<{ id: string; title: string; items: any[] }>;
  active_program: any | null;
}

export const homeApi = {
  get: () => request<HomeResponse>('/home'),
};

export interface HistoryEntry {
  history_id: string;
  played_at: string;
  listened_sec: number | null;
  completed: boolean;
  source: string;
  source_context: string;
  mood_at_play: string | null;
  song_id: string;
  title: string;
  duration_sec: number | null;
  audio_url?: string | null;
  external_id?: string | null;
  artist_id?: string | null;
  artist: string;
  cover_url?: string | null;
  genre_id?: string | null;
  genre_name?: string | null;
}

export interface HistoryPageResponse {
  items: HistoryEntry[];
  next_cursor: string | null;
  has_more: boolean;
  history_paused: boolean;
}

export const historyApi = {
  list: (params?: {
    cursor?: string | null;
    limit?: number;
    mood?: string;
    genre?: string;
    source?: string;
    from?: string;
    to?: string;
    q?: string;
  }) => {
    const qs = new URLSearchParams({ paged: 'true' });
    if (params?.cursor) qs.set('cursor', params.cursor);
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.mood && params.mood !== 'all') qs.set('mood', params.mood);
    if (params?.genre && params.genre !== 'all') qs.set('genre', params.genre);
    if (params?.source && params.source !== 'all') qs.set('source', params.source);
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    return request<HistoryPageResponse>(`/history?${qs.toString()}`);
  },
  remove: (historyId: string) =>
    request<{ ok: boolean; deleted_id: string }>(`/history/${encodeURIComponent(historyId)}`, {
      method: 'DELETE',
    }),
  clearAll: () => request<{ ok: boolean; deleted: number }>('/history', { method: 'DELETE' }),
};

export interface NextBrainSong {
  song_id: string;
  title: string;
  artist_id?: string;
  artist_name?: string;
  cover_url?: string | null;
  duration_sec?: number | null;
  audio_url?: string | null;
  source?: string;
  external_id?: string | null;
  content_type?: string;
  region?: string;
  genre_id?: string;
  genre_name?: string;
  score?: number;
}

export interface NextBrainResponse {
  decision_id: string | null;
  next_song: NextBrainSong;
  alternates: NextBrainSong[];
  reason: string;
  reason_code?: string | null;
  goal?: ListeningGoal | null;
  confidence: number;
  is_exploration: boolean;
  explore_rate: number;
  explore_mode: string;
  intent: string;
  content_type_locked: string;
  model_version: string;
}

export const nextBrainApi = {
  predict: (payload: {
    current_song_id?: string | null;
    session_id?: string | null;
    exclude_song_ids?: string[];
    goal?: ListeningGoal | null;
    support_handoff?: boolean;
  }) =>
    request<NextBrainResponse>('/next', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  outcome: (decisionId: string, payload: { completed?: boolean; listened_sec?: number; liked?: boolean }) =>
    request<{ ok: boolean; decision_id?: string; outcome?: string }>(
      `/next/${encodeURIComponent(decisionId)}/outcome`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
};

export interface ContextCurrentResponse {
  context: 'focus' | 'workout' | 'commute' | 'wind_down' | 'social' | null;
  confidence: number;
  should_ask_confirm: boolean;
  reason: string | null;
  prompt: string | null;
}

export interface PrayerCardResponse {
  enabled: boolean;
  city: string | null;
  card: {
    kind: 'jummah' | 'fajr' | 'maghrib';
    title: string;
    subtitle: string;
    recommended_content_type: 'islamic';
    recommended_mood: string;
  } | null;
}

export const contextApi = {
  current: () => request<ContextCurrentResponse>('/context/current'),
  feedback: (context: string, confirmed: boolean) =>
    request<{ ok: boolean }>('/context/feedback', {
      method: 'POST',
      body: JSON.stringify({ context, confirmed }),
    }),
  prayerCard: () => request<PrayerCardResponse>('/context/prayer-card'),
};

export interface ExploreSettingsResponse {
  mode: string;
  cohort?: string;
  rate: number;
  manual_override: number | null;
  adapts_automatically: boolean;
  min?: number;
  max?: number;
}

export const exploreApi = {
  getSettings: () => request<ExploreSettingsResponse>('/explore/settings'),
  updateSettings: (manualOverride: number | null) =>
    request<ExploreSettingsResponse>('/explore/settings', {
      method: 'PUT',
      body: JSON.stringify({ manual_override: manualOverride }),
    }),
};

export interface ProfileStatsSummary {
  plays: number;
  minutes: number;
  active_days: number;
  distinct_artists: number;
  distinct_genres: number;
  skip_rate: number;
  completion_rate: number;
  replay_rate: number;
  exploration_score: number;
  avg_energy: number | null;
  avg_tempo: number | null;
  focus_sessions: number;
}

export interface ProfileTopGenre {
  genre_id: string;
  genre_name: string;
  plays: number;
  minutes: number | string;
}

export interface ProfileTopArtist {
  artist_id: string;
  artist_name: string;
  plays: number;
  minutes: number | string;
}

export interface ProfileMoodMapEntry {
  day: string;
  mood: string;
  mood_score?: number;
}

export interface ProfileHourPoint {
  hour: number;
  plays: number;
  avg_energy: number | null;
}

export interface ProfileStatsResponse {
  window_days: number;
  summary: ProfileStatsSummary;
  top_genres: ProfileTopGenre[];
  top_artists: ProfileTopArtist[];
  mood_map: ProfileMoodMapEntry[];
  time_of_day_curve: ProfileHourPoint[];
}

export interface ListeningStyleCard {
  style_key: string;
  title: string;
  description: string;
  score: number;
  evidence?: Record<string, any>;
  evidence_text: string;
}

export interface ProfileStylesResponse {
  styles: ListeningStyleCard[];
  hidden_count: number;
}

export interface WeeklyInsightResponse {
  plays: number;
  minutes: number;
  distinct_artists: number;
  top_weekday: string | null;
  headline: string;
}

export const profileStatsApi = {
  stats: () => request<ProfileStatsResponse>('/profile/stats'),
  styles: () => request<ProfileStylesResponse>('/profile/styles'),
  setStyleHidden: (styleKey: string, hidden: boolean) =>
    request<{ ok: boolean; style_key: string; hidden: boolean }>(
      `/profile/styles/${encodeURIComponent(styleKey)}/hide`,
      {
        method: 'PUT',
        body: JSON.stringify({ hidden }),
      }
    ),
  weeklyInsight: () => request<WeeklyInsightResponse>('/profile/weekly-insight'),
};

export interface JournalNote {
  note_id: string;
  song_id: string;
  note: string;
  mood: string | null;
  created_at: string;
  song_title?: string;
  artist_name?: string;
  cover_url?: string | null;
}

export interface JournalListResponse {
  count: number;
  notes: JournalNote[];
}

export const journalApi = {
  list: (params?: { limit?: number; song_id?: string }) => {
    const qs = new URLSearchParams();
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.song_id) qs.set('song_id', params.song_id);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<JournalListResponse>(`/journal${suffix}`);
  },
  create: (payload: { song_id: string; note: string; mood?: string | null }) =>
    request<JournalNote>('/journal', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  remove: (noteId: string) =>
    request<{ ok: boolean; deleted_id: string }>(`/journal/${encodeURIComponent(noteId)}`, {
      method: 'DELETE',
    }),
};

export interface ConversationOption {
  value: string | number;
  label: string;
  label_ur?: string;
  delta?: Record<string, number>;
}

export interface ConversationQuestion {
  question_id: string;
  grp: string;
  text_en: string;
  text_ur?: string;
  answer_type: 'cards' | 'slider' | 'icons' | 'yesno' | 'text';
  options: ConversationOption[];
  dimensions?: string[];
  time_window?: string;
  sensitive?: boolean;
}

export interface ConversationStartResponse {
  session_id: string;
  step: number;
  max_steps: number;
  time_window: string;
  question: ConversationQuestion;
}

export interface ConversationResult {
  session_id?: string;
  mood: string;
  confidence: number;
  reasons: string[];
  ai_assisted: boolean;
  vector?: Record<string, number>;
}

export interface ConversationAnswerResponse {
  done: boolean;
  safety_triggered: boolean;
  step?: number;
  max_steps?: number;
  confidence?: number;
  question?: ConversationQuestion;
  result?: ConversationResult;
}

export interface ConversationConfirmResponse {
  checkin_id: string;
  mood: string;
  batch_id: string;
  detected: any;
  weights: Record<string, number>;
}

export const moodConversationApi = {
  start: () =>
    request<ConversationStartResponse>('/mood/conversation/start', {
      method: 'POST',
    }),
  answer: (
    sessionId: string,
    payload: { question_id: string; answer_value?: string | number | null; skipped?: boolean }
  ) =>
    request<ConversationAnswerResponse>(
      `/mood/conversation/${encodeURIComponent(sessionId)}/answer`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  confirm: (
    sessionId: string,
    payload: { confirmed: boolean; corrected_mood?: string }
  ) =>
    request<ConversationConfirmResponse>(
      `/mood/conversation/${encodeURIComponent(sessionId)}/confirm`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
};

export interface PromptPlaylistResponse {
  title?: string;
  parsed_intent?: Record<string, any>;
  ai_assisted?: boolean;
  playlist_id?: string | null;
  usage?: any;
  songs?: any[];
  safety_triggered?: boolean;
  route?: string;
  reason_code?: string;
  message?: string;
  disclaimer?: string;
  country?: string;
  emergency_number?: string;
  helplines?: Array<{ name: string; phone?: string | null; hours?: string; source_url?: string }>;
}

export const promptPlaylistApi = {
  generate: (payload: { prompt: string; limit?: number; save_as_playlist?: boolean }) =>
    request<PromptPlaylistResponse>('/playlists/from-prompt', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export interface VoiceCheckinResponse {
  safety_triggered: boolean;
  proposed_mood: string | null;
  confidence?: number;
  ai_assisted?: boolean;
  reasons?: string[];
  vector?: Record<string, number>;
}

export const voiceCheckinApi = {
  submit: (transcript: string) =>
    request<VoiceCheckinResponse>('/mood/voice-checkin', {
      method: 'POST',
      body: JSON.stringify({ transcript }),
    }),
};

export interface WellbeingConsent {
  consented: boolean;
  age_18_confirmed: boolean;
  keep_raw_answers: boolean;
  use_for_calmer_music: boolean;
  external_processing?: boolean;
  consent_version?: number;
  disclaimer?: string;
}

export type SupportRoute =
  | 'URGENT_SUPPORT'
  | 'CLARIFY_SAFETY'
  | 'SELF_CARE'
  | 'TALK_TO_FRIEND'
  | 'PROFESSIONAL_SUPPORT';

export type SupportActionCode =
  | 'EMERGENCY'
  | 'TRUSTED_PERSON'
  | 'RESOURCES'
  | 'ANSWER_SAFETY'
  | 'DIRECTORY'
  | 'PAUSE'
  | 'GROUNDING'
  | 'OFFER_MUSIC';

export interface WellbeingAssessRequest {
  safety?: 'safe' | 'unsure' | 'unsafe';
  country?: string;
  text?: string;
  preference?: 'professional' | 'friend' | 'self';
  daily_life_affected?: boolean;
  isolated?: boolean;
}

export interface WellbeingAssessResponse {
  route: SupportRoute;
  reason_code: string;
  safety_triggered: boolean;
  actions: SupportActionCode[];
  proposed_goal?: 'match' | 'settle' | 'lift' | 'focus';
  country?: string;
  resource_version?: string;
  country_name?: string;
  emergency_number?: string;
  helplines?: any[];
  message?: string;
  disclaimer?: string;
}

export interface GentleCheckResult {
  check_id: string;
  level: 'gentle';
  score: number;
  band: 'doing_okay' | 'bit_stretched' | 'carrying_a_lot';
  label: string;
  summary: string;
  offer_level_2: boolean;
  disclaimer: string;
}

export interface QuestionnaireResult {
  safety_triggered: boolean;
  check_id?: string;
  level?: 'phq2' | 'phq9' | 'gad2' | 'gad7';
  score?: number | null;
  band?: string | null;
  needs_full_check?: boolean;
  next_level?: 'phq9' | 'gad7' | null;
  summary?: string;
  disclaimer?: string;
}

export interface WellbeingCheckSummary {
  check_id: string;
  level: string;
  score: number | null;
  band: string | null;
  created_at: string;
}

export interface KindnessSuggestion {
  key: string;
  title: string;
  body: string;
  action_type: string;
}

export interface DirectoryEntry {
  id: string;
  name: string;
  role: string;
  city: string;
  languages: string[];
  mode: string[];
  booking_url?: string;
  contact_email?: string;
  is_sample?: boolean;
}

export interface DirectoryResponse {
  notice: string;
  entries: DirectoryEntry[];
}

export const wellbeingApi = {
  safetyResources: (country = 'PK') =>
    request<any>(`/wellbeing/safety-resources?country=${encodeURIComponent(country)}`),
  getConsent: () => request<WellbeingConsent>('/wellbeing/consent'),
  saveConsent: (payload: {
    age_18_confirmed: boolean;
    keep_raw_answers: boolean;
    use_for_calmer_music: boolean;
    external_processing?: boolean;
  }) =>
    request<WellbeingConsent>('/wellbeing/consent', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  assess: (payload: WellbeingAssessRequest) =>
    request<WellbeingAssessResponse>('/wellbeing/assess', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  submitGentle: (payload: { sleep: number; energy: number; connection: number; overwhelmed: number }) =>
    request<GentleCheckResult>('/wellbeing/gentle', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  submitQuestionnaire: (payload: {
    level: 'phq2' | 'phq9' | 'gad2' | 'gad7';
    answers: number[];
    country?: string;
  }) =>
    request<QuestionnaireResult>('/wellbeing/questionnaire', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  history: () =>
    request<{ count: number; checks: WellbeingCheckSummary[]; disclaimer: string }>('/wellbeing/history'),
  suggestions: () =>
    request<{ count: number; suggestions: KindnessSuggestion[] }>('/wellbeing/suggestions'),
  dismissSuggestion: (key: string, mode: 'snooze' | 'never') =>
    request<{ ok: boolean; suggestion_key: string; mode: string }>(
      `/wellbeing/suggestions/${encodeURIComponent(key)}/dismiss`,
      {
        method: 'POST',
        body: JSON.stringify({ mode }),
      }
    ),
  directory: (params?: { city?: string; language?: string }) => {
    const qs = new URLSearchParams();
    if (params?.city && params.city !== 'All') qs.set('city', params.city);
    if (params?.language && params.language !== 'All') qs.set('language', params.language);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<DirectoryResponse>(`/wellbeing/directory${suffix}`);
  },
  exportData: () => request<any>('/wellbeing/export'),
  deleteData: () => request<{ ok: boolean; deleted_checks: number }>('/wellbeing/data', { method: 'DELETE' }),
};

export interface SupportChatRequest {
  message: string;
  previous?: string[];
  country?: string;
  safety?: 'safe' | 'unsure' | 'unsafe';
  preference?: 'self' | 'friend' | 'professional';
}

export interface SupportChatResponse extends WellbeingAssessResponse {
  reply?: string;
  activity_id?: 'PAUSE' | 'GROUNDING' | 'TRUSTED_PERSON' | 'DIRECTORY';
  ai_assisted?: boolean;
  prompt_version?: string;
  usage?: { requests: number; reserved_tokens: number };
}

export const supportChatApi = {
  send: (payload: SupportChatRequest) =>
    request<SupportChatResponse>('/support/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export interface GoalProgramDay {
  day: number;
  title: string;
  mood: string;
  activity: string;
}

export interface GoalProgram {
  program_id: string;
  slug: string;
  title: string;
  description: string;
  days_count: number;
  is_premium: boolean;
  free_preview_days: number;
  schedule: GoalProgramDay[];
  enrolled: boolean;
  current_day: number;
  completed_days: number[];
  completed_at: string | null;
}

export interface ProgramsListResponse {
  has_premium: boolean;
  programs: GoalProgram[];
}

export const programsApi = {
  list: () => request<ProgramsListResponse>('/programs'),
  enroll: (programId: string) =>
    request<{ ok: boolean; program_id: string; progress: any }>(
      `/programs/${encodeURIComponent(programId)}/enroll`,
      { method: 'POST' }
    ),
  completeDay: (programId: string, day: number) =>
    request<{ ok: boolean; finished: boolean; progress: any }>(
      `/programs/${encodeURIComponent(programId)}/complete-day`,
      {
        method: 'POST',
        body: JSON.stringify({ day }),
      }
    ),
};

export interface PrivacyOverviewResponse {
  is_under_18: boolean;
  settings: {
    history_paused: boolean;
    personalise_with_status: boolean;
    prayer_aware: boolean;
    profile_visibility: 'friends_only' | 'public';
    autoplay_enabled: boolean;
    autoplay_library_only: boolean;
    keep_raw_answers: boolean;
    use_for_calmer_music: boolean;
  };
  counts: {
    history_count: number;
    conversation_count: number;
    journal_count: number;
    wellbeing_count: number;
  };
  inferred: {
    styles: Array<{ style_key: string; score: number; hidden: boolean }>;
    context_rules: Array<{ context_name: string; weight: number; confirmed_count: number; rejected_count: number }>;
    traits: Array<{ trait_key: string; value: any }>;
  };
}

export const privacyApi = {
  overview: () => request<PrivacyOverviewResponse>('/privacy/overview'),
  updateSettings: (payload: {
    history_paused?: boolean;
    personalise_with_status?: boolean;
    prayer_aware?: boolean;
    profile_visibility?: 'friends_only' | 'public';
    keep_raw_answers?: boolean;
    use_for_calmer_music?: boolean;
  }) =>
    request<{ ok: boolean; under_18_enforced: boolean; settings: Record<string, any> }>('/privacy/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  exportAll: () => request<any>('/privacy/export'),
  deleteAccount: (password: string) =>
    request<{ ok: boolean; deleted: boolean }>('/privacy/account', {
      method: 'DELETE',
      body: JSON.stringify({ password }),
    }),
};

export const feedApi = {
  clips: (params?: { limit?: number; cursor?: string | null; mood?: string | null }) => {
    const qs = new URLSearchParams();
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.cursor) qs.set('cursor', params.cursor);
    if (params?.mood) qs.set('mood', params.mood);
    return request<{ clips: any[]; target_mood: string; limit: number; next_cursor: string | null }>(`/feed/clips?${qs}`);
  },
  getPage: (
    opts: {
      cursor?: string | null;
      limit?: number;
      refresh?: boolean;
      mood?: string;
      goal?: ListeningGoal | null;
      artistId?: string | null;
      genreId?: string | null;
      era?: 'all' | 'new' | 'old';
    } = {}
  ) => {
    const sp = new URLSearchParams();
    if (opts.cursor) sp.set('cursor', opts.cursor);
    if (opts.limit) sp.set('limit', String(opts.limit));
    if (opts.refresh) sp.set('refresh', 'true');
    if (opts.mood) sp.set('mood', opts.mood);
    if (opts.goal) sp.set('goal', opts.goal);
    if (opts.artistId) sp.set('artistId', opts.artistId);
    if (opts.genreId) sp.set('genreId', opts.genreId);
    if (opts.era && opts.era !== 'all') sp.set('era', opts.era);
    const qs = sp.toString();
    return request<FeedPageResponse>(`/feed${qs ? `?${qs}` : ''}`);
  },
};

export interface CreatorProfile {
  creator_id: string;
  display_name: string;
  bio: string | null;
  created_at: string;
}

export interface CreatorUpload {
  upload_id: string;
  creator_id: string;
  title: string;
  genre_id: string;
  genre?: string;
  license: string;
  consent_text?: string;
  consent_at?: string;
  status: 'uploading' | 'pending' | 'approved' | 'rejected';
  rejection_reason: string | null;
  file_key?: string;
  content_type: string;
  size_bytes: number | null;
  created_at: string;
}

export interface SignedUploadSpec {
  url: string;
  method: string;
  headers: Record<string, string>;
  expires_in: number;
  max_bytes?: number;
}

export const creatorApi = {
  register: (payload: { display_name: string; bio?: string }) =>
    request<{ creator: CreatorProfile }>('/creator/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  consent: () => request<{ consent_text: string; licenses: string[] }>('/creator/consent'),
  myUploads: () => request<CreatorUpload[]>('/creator/uploads'),
  requestUpload: (payload: {
    title: string;
    genre_id: string;
    license: string;
    consent: true;
    content_type: string;
    size_bytes?: number;
  }) =>
    request<{ upload: CreatorUpload; signed_upload: SignedUploadSpec }>('/creator/uploads', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  completeUpload: (uploadId: string) =>
    request<{ upload: CreatorUpload }>(`/creator/uploads/${encodeURIComponent(uploadId)}/complete`, {
      method: 'POST',
    }),
};

export interface UserHandleMatch {
  user_id: string;
  handle: string;
  display_name: string;
  is_friend: boolean;
  is_self?: boolean;
}

export interface FriendItem {
  friendship_id: string;
  friends_since: string;
  user_id: string;
  handle: string | null;
  display_name: string;
}

export interface BlockedUserItem {
  user_id: string;
  created_at: string;
  handle: string | null;
  display_name: string;
}

export interface MoodBuddyItem {
  status: 'pending' | 'active';
  requested_by: string;
  created_at: string;
  buddy_id: string;
  handle: string | null;
  display_name: string;
}

export const socialApi = {
  lookupHandle: (handle: string) =>
    request<UserHandleMatch>(
      `/users/by-handle/${encodeURIComponent(handle.trim().replace(/^@/, ''))}`
    ),
  sendFriendRequest: (recipient_id: string) =>
    request<{ friendship_id: string; status: string }>('/friends/requests', {
      method: 'POST',
      body: JSON.stringify({ recipient_id }),
    }),
  respondFriendRequest: (friendshipId: string, action: 'accept' | 'decline') =>
    request<{ friendship_id: string; status: string }>(
      `/friends/requests/${encodeURIComponent(friendshipId)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ action }),
      }
    ),
  listFriends: () => request<{ count: number; friends: FriendItem[] }>('/friends'),
  removeFriend: (id: string) =>
    request<{ ok: boolean; removed: boolean }>(`/friends/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  createInviteLink: () =>
    request<{ token: string; invite_path: string; expires_in_days: number }>(
      '/friends/invite-link',
      { method: 'POST' }
    ),
  acceptInviteLink: (token: string) =>
    request<{ ok: boolean; friend_user_id: string }>(
      `/friends/invite/${encodeURIComponent(token)}/accept`,
      { method: 'POST' }
    ),
  listBlocks: () => request<{ count: number; blocked: BlockedUserItem[] }>('/blocks'),
  blockUser: (user_id: string) =>
    request<{ ok: boolean; blocked_user_id: string }>('/blocks', {
      method: 'POST',
      body: JSON.stringify({ user_id }),
    }),
  unblockUser: (userId: string) =>
    request<{ ok: boolean }>(`/blocks/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    }),
  listBuddies: () => request<{ count: number; buddies: MoodBuddyItem[] }>('/buddies'),
  requestBuddy: (friend_id: string) =>
    request<{ ok: boolean; status: 'pending' | 'active' }>('/buddies/request', {
      method: 'POST',
      body: JSON.stringify({ friend_id }),
    }),
  nudgeBuddy: (buddy_id: string, song_id?: string) =>
    request<{ ok: boolean; inbox_item_id: string }>('/buddies/nudge', {
      method: 'POST',
      body: JSON.stringify({ buddy_id, ...(song_id ? { song_id } : {}) }),
    }),
};

export type InboxTab = 'all' | 'requests' | 'shares';
export type InboxKind = 'friend_request' | 'share' | 'song_request' | 'reply';
export type ReportReason = 'spam' | 'harassment' | 'inappropriate' | 'impersonation' | 'other';

export interface InboxItem {
  item_id: string;
  kind: InboxKind;
  payload: Record<string, any> | null;
  note: string | null;
  status: 'unread' | 'read' | 'dismissed' | 'answered';
  created_at: string;
  sender_id: string;
  sender_handle: string | null;
  sender_name: string;
}

export const inboxApi = {
  list: (tab: InboxTab = 'all') =>
    request<{ tab: InboxTab; unread_count: number; items: InboxItem[] }>(
      `/inbox?tab=${encodeURIComponent(tab)}`
    ),
  updateStatus: (itemId: string, status: 'read' | 'dismissed') =>
    request<{ ok: boolean; item_id: string; status: string }>(
      `/inbox/${encodeURIComponent(itemId)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ status }),
      }
    ),
  share: (payload: {
    recipient_id: string;
    item_type: 'song' | 'playlist' | 'journey';
    item_id: string;
    note?: string;
  }) =>
    request<{ item_id: string; kind: 'share' }>('/shares', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createRequest: (payload: {
    recipient_id: string;
    mood: 'happy' | 'calm' | 'sad' | 'energetic' | 'stressed';
    note: string;
  }) =>
    request<{ item_id: string; kind: 'song_request'; mood: string }>('/requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  replyRequest: (
    requestId: string,
    payload: { item_type: 'song' | 'playlist'; item_id: string; note?: string }
  ) =>
    request<{ reply_item_id: string; original_request_id: string }>(
      `/requests/${encodeURIComponent(requestId)}/reply`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  report: (payload: {
    target_type: 'playlist' | 'user' | 'inbox_item';
    target_id: string;
    reason: ReportReason;
    note?: string;
  }) =>
    request<{ report_id: string; auto_hidden?: boolean }>('/social/reports', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export interface PublicPlaylistSummary {
  playlist_id: string;
  slug: string;
  name: string;
  description: string | null;
  target_mood: string | null;
  created_at: string;
  author_handle: string | null;
  author_name: string;
  song_count: number;
  like_count: number;
  discover_score?: number;
}

export interface PublicPlaylistDetail extends PublicPlaylistSummary {
  songs: Array<{
    position: number;
    song_id: string;
    title: string;
    duration_sec: number | null;
    source: string | null;
    region: string | null;
    artist_name: string | null;
    cover_url: string | null;
  }>;
}

export const publicPlaylistsApi = {
  setVisibility: (playlistId: string, visibility: 'private' | 'friends' | 'public') =>
    request<{ ok: boolean; playlist_id: string; visibility: string; slug: string | null }>(
      `/playlists/${encodeURIComponent(playlistId)}/visibility`,
      {
        method: 'PUT',
        body: JSON.stringify({ visibility }),
      }
    ),
  toggleLike: (playlistId: string) =>
    request<{ ok: boolean; playlist_id: string; liked: boolean; like_count: number }>(
      `/playlists/${encodeURIComponent(playlistId)}/like`,
      { method: 'POST' }
    ),
  copy: (playlistId: string) =>
    request<{ ok: boolean; playlist_id: string; copied_songs: number }>(
      `/playlists/${encodeURIComponent(playlistId)}/copy`,
      { method: 'POST' }
    ),
  discover: (params?: { mood?: string; region?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.mood && params.mood !== 'All') qs.set('mood', params.mood);
    if (params?.region && params.region !== 'All') qs.set('region', params.region);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ count: number; playlists: PublicPlaylistSummary[] }>(
      `/public/playlists${suffix}`
    );
  },
  bySlug: (slug: string) =>
    request<PublicPlaylistDetail>(`/public/playlists/${encodeURIComponent(slug)}`),
  addCollaborator: (playlistId: string, user_id: string) =>
    request<{ ok: boolean; playlist_id: string; collaborator_id: string }>(
      `/playlists/${encodeURIComponent(playlistId)}/collaborators`,
      {
        method: 'POST',
        body: JSON.stringify({ user_id }),
      }
    ),
  removeCollaborator: (playlistId: string, userId: string) =>
    request<{ ok: boolean }>(
      `/playlists/${encodeURIComponent(playlistId)}/collaborators/${encodeURIComponent(userId)}`,
      { method: 'DELETE' }
    ),
  addCollabSong: (playlistId: string, song_id: string) =>
    request<{ ok: boolean; playlist_id: string; song_id: string; position: number }>(
      `/playlists/${encodeURIComponent(playlistId)}/collab-songs`,
      {
        method: 'POST',
        body: JSON.stringify({ song_id }),
      }
    ),
};

export interface ListeningRoomState {
  room_id: string;
  host_user_id: string;
  name: string;
  current_song_id: string | null;
  position_sec: number;
  is_playing: boolean;
  members: string[];
  queue: Array<{ song_id: string; added_by: string; at: number }>;
  reactions: Array<{ user_id: string; emoji: string; at: number }>;
  max_listeners: number;
  is_active?: boolean;
  server_ts: number;
}

export const roomsApi = {
  create: (payload: { name: string; song_id?: string | null }) =>
    request<ListeningRoomState>('/rooms', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  get: (roomId: string) =>
    request<ListeningRoomState>(`/rooms/${encodeURIComponent(roomId)}`),
  join: (roomId: string) =>
    request<ListeningRoomState>(`/rooms/${encodeURIComponent(roomId)}/join`, {
      method: 'POST',
    }),
  sync: (
    roomId: string,
    payload: {
      action: 'play' | 'pause' | 'seek' | 'queue_add' | 'react';
      song_id?: string;
      position_sec?: number;
      emoji?: string;
    }
  ) =>
    request<ListeningRoomState>(`/rooms/${encodeURIComponent(roomId)}/sync`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  close: (roomId: string) =>
    request<{ ok: boolean; closed_room_id: string }>(`/rooms/${encodeURIComponent(roomId)}`, {
      method: 'DELETE',
    }),
};

// ---------------- Phase 3 APIs (A102 - A109, A114) ----------------

export interface FeedItem {
  song_id: string;
  title: string;
  artist_id: string;
  artist: string;
  duration_sec?: number;
  release_year?: number | null;
  mix_bucket?: 'related' | 'different' | null;
  audio_url?: string | null;
  external_id?: string | null;
  source?: string;
  region?: string;
  language?: string;
  cover_url?: string | null;
  genre?: string | null;
  tempo?: number;
  energy?: number;
  happiness?: number;
  reason?: string;
}

export interface FeedPageResponse {
  session_id: string;
  mood: string;
  items: FeedItem[];
  next_cursor: string | null;
  has_more: boolean;
  page_size: number;
  shown_count: number;
  show_everything?: boolean;
  local_share?: number;
}

export interface LanguageProfileResponse {
  user_id: string;
  show_everything: boolean;
  total_recent_plays: number;
  local_share: number;
  languages: Array<{ language: string; weight: number; play_count: number }>;
  open_exploration_rings?: string[];
}

export const languageProfileApi = {
  get: () => request<LanguageProfileResponse>('/me/language-profile'),
  setShowEverything: (show_everything: boolean) =>
    request<LanguageProfileResponse>('/me/language-profile', {
      method: 'PUT',
      body: JSON.stringify({ show_everything }),
    }),
};

export interface HabitsResponse {
  habit_learning_enabled: boolean;
  label: string;
  findings: string[];
  top_languages: Array<{ language: string; weight: number; play_count: number }>;
  top_genres: Array<{ name: string; affinity_score: number }>;
  peak_hours: number[];
  behaviour_events_count: number;
  dislikes_count: number;
}

export const habitsApi = {
  get: () => request<HabitsResponse>('/me/habits'),
  setEnabled: (enabled: boolean) =>
    request<{ ok: boolean; habit_learning_enabled: boolean }>('/me/habits', {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    }),
  reset: () =>
    request<{ ok: boolean; deleted_events: number; deleted_dislikes: number; deleted_language_rows: number }>(
      '/me/habits',
      { method: 'DELETE' }
    ),
};

export interface WellbeingSignalResponse {
  triggered: boolean;
  card: null | {
    card_id: string;
    title: string;
    message: string;
    cta_label: string;
    secondary_label?: string;
    safety_route: string;
  };
  signals: {
    late_night_sad_plays_7d: number;
    quick_skips_24h: number;
    heavy_checkins_3d: number;
  };
}

export const wellbeingSignalApi = {
  get: () => request<WellbeingSignalResponse>('/wellbeing/signal'),
};

export const debugApi = {
  scoreBreakdown: (userId?: string) =>
    request<{
      user_id: string;
      scoring_weights: Array<{ weight_name: string; weight_value: number }>;
      phase3_weights: Array<{ weight_key: string; weight_val: number }>;
      latest_suggestions: Array<Record<string, any>>;
    }>(`/debug/score-breakdown${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`),
};

export interface CentralAiBriefResponse {
  learning_enabled: boolean;
  paused_reason?: string;
  cached?: boolean;
  model_version: string;
  generated_at?: string;
  brief: null | {
    headline: string;
    analysis: string;
    community_insight: string;
    recommended_goal: 'match' | 'settle' | 'lift' | 'focus';
    action_label: string;
    ai_assisted: boolean;
    taste_vector_samples?: number;
    plays_14d?: number;
  };
  recommendations: any[];
}

export interface CentralAiAskResponse {
  safety_triggered?: boolean;
  route?: string;
  reply?: string;
  recommended_goal?: 'match' | 'settle' | 'lift' | 'focus' | null;
  ai_assisted?: boolean;
  learning_enabled?: boolean;
  model_version?: string;
  recommendations?: any[];
}

export const centralAiApi = {
  brief: () => request<CentralAiBriefResponse>('/ai/brief'),
  refresh: () => request<CentralAiBriefResponse>('/ai/brief/refresh', { method: 'POST' }),
  ask: (question: string) =>
    request<CentralAiAskResponse>('/ai/ask', {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),
};

// BF01: Feature switches
export interface FeatureFlags {
  face_mood_dj: boolean;
  class_mood_room: boolean;
}

export const featuresApi = {
  get: async (): Promise<FeatureFlags> => {
    try {
      const res = await fetch(`${API_BASE}/features`, { cache: 'no-store' });
      if (!res.ok) return { face_mood_dj: false, class_mood_room: false };
      const data = await res.json().catch(() => ({}));
      return {
        face_mood_dj: Boolean(data?.face_mood_dj),
        class_mood_room: Boolean(data?.class_mood_room),
      };
    } catch {
      return { face_mood_dj: false, class_mood_room: false };
    }
  },
};

// CR12-CR16: Class Mood Room API (host + room-scoped guest token, zero cookies)
export const CLASS_ROOM_EMOJIS = ['🌊', '✨', '☀️', '🌧️', '⚡', '🎧'] as const;
export type ClassRoomEmoji = (typeof CLASS_ROOM_EMOJIS)[number];

export interface ClassRoomBlend {
  mood: 'happy' | 'calm' | 'sad' | 'energetic' | 'stressed';
  avg_energy: number;
  class_satisfaction: number;
  mood_counts: Record<string, number>;
}

export interface ClassRoomGuestSummary {
  guest_id: string;
  guest_name: string;
  voted_at: string;
}

export interface ClassRoomSong {
  song_id: string;
  title: string;
  artist: string;
  cover_url?: string | null;
  source?: string | null;
  external_id?: string | null;
  audio_url?: string | null;
  duration_sec?: number | null;
}

export interface ClassRoomState {
  room_id: string;
  code: string;
  status: 'open' | 'locked' | 'ended';
  max_guests: number;
  expires_at: string;
  vote_count: number;
  waiting_for_more: boolean;
  message: string | null;
  blend: ClassRoomBlend | null;
  recommended_songs: ClassRoomSong[];
  guests?: ClassRoomGuestSummary[];
}

export interface ClassRoomCreated {
  room_id: string;
  code: string;
  join_path: string;
  status: 'open';
  max_guests: number;
  expires_at: string;
}

export interface ClassRoomPublicStatus {
  room_id: string;
  code: string;
  status: 'open' | 'locked' | 'ended';
  max_guests: number;
  vote_count: number;
  waiting_for_more: boolean;
  expires_at: string;
}

export interface ClassRoomJoinResult {
  room_id: string;
  code: string;
  guest_id: string;
  guest_name: string;
  guest_token: string;
  expires_at: string;
}

async function guestRequest<T>(path: string, options: RequestInit = {}, guestToken?: string): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  if (guestToken) headers['Authorization'] = `Bearer ${guestToken}`;
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers, credentials: 'omit' });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(body.error || body.message || `HTTP ${res.status}`, res.status, body.code);
  }
  if (res.status === 204 || res.status === 304) return undefined as T;
  return res.json();
}

export const classRoomsApi = {
  create: (maxGuests = 60) =>
    request<ClassRoomCreated>('/class-rooms', {
      method: 'POST',
      body: JSON.stringify({ max_guests: maxGuests }),
    }),
  getByCode: (code: string) =>
    guestRequest<ClassRoomPublicStatus>(`/class-rooms/code/${encodeURIComponent(code.trim().toUpperCase())}`),
  joinByCode: (code: string) =>
    guestRequest<ClassRoomJoinResult>(`/class-rooms/code/${encodeURIComponent(code.trim().toUpperCase())}/join`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  vote: (roomId: string, guestToken: string, payload: { mood: string; energy: number; emoji?: ClassRoomEmoji | null }) =>
    guestRequest<{ ok: boolean; guest_id: string } & ClassRoomState>(
      `/class-rooms/${encodeURIComponent(roomId)}/vote`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      guestToken,
    ),
  getState: (roomId: string, guestToken?: string) =>
    guestToken
      ? guestRequest<ClassRoomState>(`/class-rooms/${encodeURIComponent(roomId)}/state`, {}, guestToken)
      : request<ClassRoomState>(`/class-rooms/${encodeURIComponent(roomId)}/state`),
  lock: (roomId: string, locked: boolean) =>
    request<{ ok: boolean; status: string }>(`/class-rooms/${encodeURIComponent(roomId)}/lock`, {
      method: 'POST',
      body: JSON.stringify({ locked }),
    }),
  removeGuest: (roomId: string, guestId: string) =>
    request<{ ok: boolean }>(`/class-rooms/${encodeURIComponent(roomId)}/guests/${encodeURIComponent(guestId)}`, {
      method: 'DELETE',
    }),
  end: (roomId: string) =>
    request<{ ok: boolean; status: string }>(`/class-rooms/${encodeURIComponent(roomId)}/end`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  eventsUrl: (roomId: string, token?: string) =>
    token
      ? `${API_BASE}/class-rooms/${encodeURIComponent(roomId)}/events?token=${encodeURIComponent(token)}`
      : `${API_BASE}/class-rooms/${encodeURIComponent(roomId)}/events`,
};
