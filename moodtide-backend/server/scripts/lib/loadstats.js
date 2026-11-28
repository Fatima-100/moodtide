// Small helpers for the A43 load and failure test scripts. Pure functions: no network, no database.

/** p-th percentile (0-100) of an ALREADY SORTED array, nearest-rank method. null if empty. */
export function percentile(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, i))];
}

/** samples: [{ ms, status }]. Times are counted for 2xx answers only, so fast error answers cannot flatter the result. */
export function summarise(samples) {
  const statuses = {};
  const okTimes = [];
  for (const s of samples) {
    statuses[s.status] = (statuses[s.status] || 0) + 1;
    if (s.status >= 200 && s.status < 300) okTimes.push(s.ms);
  }
  okTimes.sort((a, b) => a - b);
  return {
    total: samples.length,
    ok: okTimes.length,
    non2xx: samples.length - okTimes.length,
    statuses,
    median: percentile(okTimes, 50),
    p95: percentile(okTimes, 95),
    p99: percentile(okTimes, 99),
    max: okTimes.length ? okTimes[okTimes.length - 1] : null,
  };
}

/**
 * PASS when the 95th percentile is within the limit. INVALID when too many requests failed, because then the
 * times say nothing (a wall of 429 or 500 answers is not a speed result). Errors and time-outs count as failed.
 */
export function verdict(sum, { errors = 0, limitMs = 800, maxBadShare = 0.01 } = {}) {
  const attempts = sum.total + errors;
  if (!attempts || !sum.ok) return { label: 'NO DATA', pass: false };
  const bad = (sum.non2xx + errors) / attempts;
  if (bad > maxBadShare) return { label: `INVALID (${(bad * 100).toFixed(1)}% failed)`, pass: false };
  return sum.p95 <= limitMs ? { label: 'PASS', pass: true } : { label: `FAIL (p95 over ${limitMs} ms)`, pass: false };
}

/** "--url x --users 5 --cleanup" -> { url: 'x', users: '5', cleanup: true } */
export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const key = argv[i].slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[key] = true;
    else { out[key] = next; i++; }
  }
  return out;
}

export function intArg(args, name, fallback, min = 1, max = 100000) {
  const v = args[name];
  if (v === undefined || v === true) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`--${name} must be a whole number from ${min} to ${max}`);
  return n;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
