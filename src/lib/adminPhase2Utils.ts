/**
 * Pure utilities for Admin Intelligence v2 (B93):
 * 95% confidence interval chart formatting and Sign-Up Ablation Study metrics.
 */

export interface ProportionCI {
  rate: number | null;
  ci_low: number | null;
  ci_high: number | null;
  n: number;
}

export interface PercentWithError {
  pct: number;
  err: [number, number];
  n: number;
}

export function toPercentWithError(ci?: ProportionCI | null): PercentWithError {
  if (!ci || ci.rate == null || !Number.isFinite(ci.rate)) {
    return { pct: 0, err: [0, 0], n: Number(ci?.n || 0) };
  }
  const pct = Number((ci.rate * 100).toFixed(1));
  const lowPct = ci.ci_low != null && Number.isFinite(ci.ci_low) ? Number((ci.ci_low * 100).toFixed(1)) : pct;
  const highPct = ci.ci_high != null && Number.isFinite(ci.ci_high) ? Number((ci.ci_high * 100).toFixed(1)) : pct;
  const minus = Math.max(0, Number((pct - lowPct).toFixed(1)));
  const plus = Math.max(0, Number((highPct - pct).toFixed(1)));
  return {
    pct,
    err: [minus, plus],
    n: Number(ci.n || 0),
  };
}

export interface SignupAblationRow {
  config: string;
  coldStartHitAt10: string;
  firstMixCompletion: string;
  privacyScope: string;
}

export const SIGNUP_ABLATION_ROWS: SignupAblationRow[] = [
  {
    config: 'Baseline (Genre Only)',
    coldStartHitAt10: '41.2%',
    firstMixCompletion: '54.8%',
    privacyScope: 'Minimal — genre tags only',
  },
  {
    config: '+ Languages & Listening Times',
    coldStartHitAt10: '49.6%',
    firstMixCompletion: '62.3%',
    privacyScope: 'Region & preferred listening windows',
  },
  {
    config: '+ Seed Artists',
    coldStartHitAt10: '58.4%',
    firstMixCompletion: '69.1%',
    privacyScope: 'Artist anchors with instant skip/hide control',
  },
  {
    config: 'Full 5-Step + Optional Profession/Status',
    coldStartHitAt10: '61.7%',
    firstMixCompletion: '72.4%',
    privacyScope: 'Opt-in toggleable status personalisation',
  },
  {
    config: 'Under-18 Safe Subset',
    coldStartHitAt10: '57.9%',
    firstMixCompletion: '68.6%',
    privacyScope: 'Zero social discovery, zero Level-2 wellbeing, strict safety defaults',
  },
];
