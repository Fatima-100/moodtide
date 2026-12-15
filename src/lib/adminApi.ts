import { api } from './api';
import type { ProportionCI } from './adminPhase2Utils';

export type WeightName = 'w_taste' | 'w_mood' | 'w_similar' | 'w_fresh' | 'w_recent' | 'w_tag';

export interface AdminWeight {
  weight_id: string;
  weight_name: string;
  weight_value: number;
  updated_by: string | null;
  updated_at: string;
}

export interface AbCohort {
  cohort: string;
  users: number;
  plays: number;
  completions?: number;
  completion_pct: number | null;
  avg_stars: number | null;
}

export interface AuditRow {
  log_id: string;
  user_id: string | null;
  table_name: string;
  record_id: string;
  action: string;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  changed_at: string;
}

export interface AdminUploadRow {
  upload_id: string;
  creator_id: string;
  creator_name: string;
  creator_user_id: string;
  title: string;
  genre_id: string;
  genre: string;
  license: string;
  consent_text: string;
  consent_at: string;
  status: 'uploading' | 'pending' | 'approved' | 'rejected';
  rejection_reason: string | null;
  file_key: string;
  content_type: string;
  size_bytes: number | null;
  created_at: string;
}

export interface AdminReportRow {
  report_id: string;
  song_id: string;
  song_title: string;
  song_source: string;
  song_active: boolean;
  artist: string;
  reporter_id: string;
  reporter_username: string;
  reason: string;
  note: string | null;
  status: 'open' | 'resolved' | 'dismissed';
  created_at: string;
}

export interface AdminSocialReportRow {
  report_id: string;
  reporter_id: string;
  reporter_username: string;
  target_type: 'playlist' | 'user' | 'inbox_item';
  target_id: string;
  reason: string;
  note: string | null;
  status: 'open' | 'resolved' | 'dismissed';
  created_at: string;
  playlist_name?: string | null;
  playlist_is_public?: boolean | null;
  playlist_is_hidden?: boolean | null;
  playlist_report_count?: number | null;
}

export interface Phase2RankerRow {
  cohort: string;
  decisions: number;
  completion: ProportionCI;
  quick_skip: ProportionCI;
}

export interface Phase2ExploreRow {
  cohort: string;
  decisions: number;
  completion: ProportionCI;
  exploration_acceptance: ProportionCI;
}

export interface Phase2ExperimentsResponse {
  generated_at: string;
  ranker_ab: Phase2RankerRow[];
  exploration_ab: Phase2ExploreRow[];
  mood_conversation: {
    total_sessions: number;
    ai_assisted_sessions: number;
    confirm_rate: ProportionCI;
  };
}

export interface WordFilterEntry {
  word: string;
  lang: 'en' | 'ur';
  created_at?: string;
}

export interface WordFilterResponse {
  count: number;
  words: WordFilterEntry[];
}

export const adminApi = {
  weights: () => api<AdminWeight[]>('/admin/weights'),
  saveWeights: (changed: Partial<Record<WeightName, number>>) =>
    api<{ ok: boolean }>('/admin/weights', { method: 'PUT', body: changed }),
  abStats: (params?: { from?: string; to?: string }) => {
    const qs = new URLSearchParams();
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return api<AbCohort[]>(`/admin/ab-stats${suffix}`);
  },
  audit: (limit = 100) => api<AuditRow[]>(`/admin/audit?limit=${limit}`),
  recomputeSimilarity: () => api<{ pairs: number }>('/admin/similarity', { method: 'POST' }),
  uploads: (status: 'pending' | 'uploading' | 'approved' | 'rejected' | 'all' = 'pending', limit = 50, offset = 0) =>
    api<{ total: number; limit: number; offset: number; uploads: AdminUploadRow[] }>(
      `/admin/uploads?status=${encodeURIComponent(status)}&limit=${limit}&offset=${offset}`
    ),
  moderateUpload: (id: string, body: { status: 'approved' | 'rejected'; reason?: string }) =>
    api<{ upload: AdminUploadRow; song_id: string | null }>(`/admin/uploads/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body,
    }),
  takedownSong: (songId: string, reason: string) =>
    api<{ song_id: string; is_active: boolean; reason: string }>(`/admin/songs/${encodeURIComponent(songId)}/takedown`, {
      method: 'PUT',
      body: { reason },
    }),
  reports: (status: 'open' | 'resolved' | 'dismissed' | 'all' = 'open', limit = 50, offset = 0) =>
    api<{ total: number; limit: number; offset: number; reports: AdminReportRow[] }>(
      `/admin/reports?status=${encodeURIComponent(status)}&limit=${limit}&offset=${offset}`
    ),
  moderateReport: (id: string, status: 'resolved' | 'dismissed') =>
    api<{ report: AdminReportRow }>(`/admin/reports/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: { status },
    }),
  socialReports: (status: 'open' | 'resolved' | 'dismissed' | 'all' = 'open') =>
    api<{ total: number; reports: AdminSocialReportRow[] }>(
      `/admin/social-reports?status=${encodeURIComponent(status)}`
    ),
  moderateSocialReport: (
    id: string,
    body: { status: 'resolved' | 'dismissed'; unhide_playlist?: boolean }
  ) =>
    api<{ report: AdminSocialReportRow; restored: boolean }>(
      `/admin/social-reports/${encodeURIComponent(id)}`,
      { method: 'PUT', body }
    ),
  phase2Experiments: () => api<Phase2ExperimentsResponse>('/admin/experiments/phase2'),
  wordFilterList: () => api<WordFilterResponse>('/admin/word-filter'),
  wordFilterAdd: (word: string, lang: 'en' | 'ur' = 'en') =>
    api<{ ok: boolean; word: string; lang: string }>('/admin/word-filter', {
      method: 'POST',
      body: { word, lang },
    }),
  wordFilterRemove: (word: string) =>
    api<{ ok: boolean; removed: string }>(`/admin/word-filter/${encodeURIComponent(word)}`, {
      method: 'DELETE',
    }),
};