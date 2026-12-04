export const Z_95 = 1.96;

export interface RawCohortStat {
  cohort: string;
  users: number;
  plays: number;
  completion_pct: number | null;
  completions?: number;
  avg_stars: number | null;
}

export interface CohortCompletionSummary {
  cohort: string;
  name: string;
  users: number;
  plays: number;
  completions: number;
  completionPct: number;
  marginPct: number;
  ciLoPct: number | null;
  ciHiPct: number | null;
  avgStars: number | null;
}

export interface DiffCiResult {
  available: boolean;
  pA?: number;
  pB?: number;
  diff?: number;
  margin?: number;
  ciLo?: number;
  ciHi?: number;
  includesZero?: boolean;
  summary: string;
}

export function cohortCompletionStats(c: RawCohortStat): CohortCompletionSummary {
  const plays = Number(c.plays || 0);
  const completions =
    c.completions != null
      ? Number(c.completions)
      : c.completion_pct != null && plays > 0
        ? Math.round((Number(c.completion_pct) / 100) * plays)
        : 0;
  const p = plays > 0 ? completions / plays : null;
  const se = p != null ? Math.sqrt((p * (1 - p)) / plays) : 0;
  const marginPct = p != null ? Number((Z_95 * se * 100).toFixed(2)) : 0;
  const ciLoPct = p != null ? Math.max(0, Number(((p - Z_95 * se) * 100).toFixed(1))) : null;
  const ciHiPct = p != null ? Math.min(100, Number(((p + Z_95 * se) * 100).toFixed(1))) : null;
  const completionPct =
    c.completion_pct != null
      ? Number(c.completion_pct)
      : p != null
        ? Number((p * 100).toFixed(1))
        : 0;

  return {
    cohort: c.cohort,
    name: `Group ${c.cohort}`,
    users: Number(c.users || 0),
    plays,
    completions,
    completionPct,
    marginPct,
    ciLoPct,
    ciHiPct,
    avgStars: c.avg_stars != null ? Number(c.avg_stars) : null,
  };
}

export function twoProportionDiffCi(
  cohortA: { plays: number; completions: number },
  cohortB: { plays: number; completions: number }
): DiffCiResult {
  const nA = Number(cohortA.plays || 0);
  const nB = Number(cohortB.plays || 0);
  if (nA <= 0 || nB <= 0) {
    return {
      available: false,
      summary: 'Not enough plays in both cohorts yet to compute a 95% confidence interval.',
    };
  }

  const pA = Number(cohortA.completions || 0) / nA;
  const pB = Number(cohortB.completions || 0) / nB;
  const diff = pB - pA;
  const se = Math.sqrt((pA * (1 - pA)) / nA + (pB * (1 - pB)) / nB);
  const margin = Z_95 * se;
  const ciLo = diff - margin;
  const ciHi = diff + margin;
  const includesZero = ciLo <= 0 && ciHi >= 0;

  const diffPts = (diff * 100).toFixed(1);
  const loPts = (ciLo * 100).toFixed(1);
  const hiPts = (ciHi * 100).toFixed(1);
  const sign = diff > 0 ? '+' : '';

  const verdict = includesZero
    ? 'The 95% confidence interval includes zero, so there is no clear difference between Mood-aware (Group B) and Taste-only (Group A) yet.'
    : diff > 0
      ? 'Mood-aware (Group B) has a higher completion rate than Taste-only (Group A), and the 95% interval does not include zero.'
      : 'Taste-only (Group A) has a higher completion rate than Mood-aware (Group B), and the 95% interval does not include zero.';

  return {
    available: true,
    pA,
    pB,
    diff,
    margin,
    ciLo,
    ciHi,
    includesZero,
    summary: `Completion rate difference (Group B minus Group A): ${sign}${diffPts} percentage points (95% CI [${loPts}, ${hiPts}] pts). ${verdict}`,
  };
}

function csvEscape(v: unknown): string {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function abStatsToCsv(
  rows: CohortCompletionSummary[],
  diff: DiffCiResult,
  range?: { from?: string; to?: string }
): string {
  const header = [
    'cohort',
    'users',
    'plays',
    'completions',
    'completion_pct',
    'ci_95_lo_pct',
    'ci_95_hi_pct',
    'avg_stars',
  ].join(',');

  const body = rows.map((r) =>
    [
      csvEscape(r.cohort),
      r.users,
      r.plays,
      r.completions,
      r.plays > 0 ? r.completionPct : '',
      r.ciLoPct ?? '',
      r.ciHiPct ?? '',
      r.avgStars ?? '',
    ].join(',')
  );

  const lines = [header, ...body, ''];
  if (range?.from || range?.to) {
    lines.push(`filter_from,${csvEscape(range.from || '')},filter_to,${csvEscape(range.to || '')}`);
  }
  lines.push(
    `diff_b_minus_a,${diff.available && diff.diff != null ? (diff.diff * 100).toFixed(2) : ''},ci_95_lo_pts,${
      diff.available && diff.ciLo != null ? (diff.ciLo * 100).toFixed(2) : ''
    },ci_95_hi_pts,${diff.available && diff.ciHi != null ? (diff.ciHi * 100).toFixed(2) : ''},summary,${csvEscape(diff.summary)}`
  );
  return lines.join('\n');
}
