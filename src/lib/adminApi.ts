import { api } from './api';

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

export const adminApi = {
  weights: () => api<AdminWeight[]>('/admin/weights'),
  saveWeights: (changed: Partial<Record<WeightName, number>>) =>
    api<{ ok: boolean }>('/admin/weights', { method: 'PUT', body: changed }),
  abStats: () => api<AbCohort[]>('/admin/ab-stats'),
  audit: (limit = 100) => api<AuditRow[]>(`/admin/audit?limit=${limit}`),
  recomputeSimilarity: () => api<{ pairs: number }>('/admin/similarity', { method: 'POST' }),
};