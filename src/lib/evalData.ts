import resultsRaw from '../../eval/out/results_simulated.csv?raw';
import diffsRaw from '../../eval/out/differences_simulated.csv?raw';
import runInfoRaw from '../../eval/out/run_info.json?raw';

export interface EvalSystemRow {
  system: string;
  label: string;
  users: number;
  hit_rate: number;
  hit_rate_lo: number;
  hit_rate_hi: number;
  hitRateErr: [number, number];
  ndcg: number;
  ndcg_lo: number;
  ndcg_hi: number;
  ndcgErr: [number, number];
  skip_rate: number;
  skip_rate_lo: number;
  skip_rate_hi: number;
  skipRateErr: [number, number];
}

export interface EvalDiffRow {
  comparison: string;
  hit_rate: number;
  hit_rate_lo: number;
  hit_rate_hi: number;
  ndcg: number;
  ndcg_lo: number;
  ndcg_hi: number;
  skip_rate: number;
  skip_rate_lo: number;
  skip_rate_hi: number;
}

export interface EvalRunInfo {
  groups: {
    real: { min_interactions: number; sessions_evaluated: number; users_evaluated: number; users_with_enough_history: number };
    simulated: {
      min_interactions: number;
      sessions_evaluated: number;
      sessions_with_known_mood: number;
      train_share_of_interactions: number;
      users_evaluated: number;
      users_with_enough_history: number;
    };
  };
  k: number;
  mood_max_age_hours: number;
  pool_negatives: number;
  seed: number;
  session_gap_minutes: number;
  train_frac: number;
  weights: Record<string, number>;
}

const SYSTEM_LABELS: Record<string, string> = {
  popularity: 'Popularity only',
  taste: 'Taste only (A)',
  mood: 'Mood-aware (B)',
};

function parseCsvRows(raw: string): Array<Record<string, string>> {
  const lines = raw
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const vals = line.split(',').map((v) => v.trim());
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = vals[i] ?? '';
    });
    return obj;
  });
}

function errTuple(val: number, lo: number, hi: number): [number, number] {
  return [Math.max(0, Number((val - lo).toFixed(6))), Math.max(0, Number((hi - val).toFixed(6)))];
}

export function parseEvalResultsCsv(raw: string): EvalSystemRow[] {
  return parseCsvRows(raw).map((r) => {
    const hit_rate = Number(r.hit_rate);
    const hit_rate_lo = Number(r.hit_rate_lo);
    const hit_rate_hi = Number(r.hit_rate_hi);
    const ndcg = Number(r.ndcg);
    const ndcg_lo = Number(r.ndcg_lo);
    const ndcg_hi = Number(r.ndcg_hi);
    const skip_rate = Number(r.skip_rate);
    const skip_rate_lo = Number(r.skip_rate_lo);
    const skip_rate_hi = Number(r.skip_rate_hi);
    return {
      system: r.system,
      label: SYSTEM_LABELS[r.system] || r.system,
      users: Number(r.users),
      hit_rate,
      hit_rate_lo,
      hit_rate_hi,
      hitRateErr: errTuple(hit_rate, hit_rate_lo, hit_rate_hi),
      ndcg,
      ndcg_lo,
      ndcg_hi,
      ndcgErr: errTuple(ndcg, ndcg_lo, ndcg_hi),
      skip_rate,
      skip_rate_lo,
      skip_rate_hi,
      skipRateErr: errTuple(skip_rate, skip_rate_lo, skip_rate_hi),
    };
  });
}

export function parseEvalDiffsCsv(raw: string): EvalDiffRow[] {
  return parseCsvRows(raw).map((r) => ({
    comparison: r.comparison,
    hit_rate: Number(r.hit_rate),
    hit_rate_lo: Number(r.hit_rate_lo),
    hit_rate_hi: Number(r.hit_rate_hi),
    ndcg: Number(r.ndcg),
    ndcg_lo: Number(r.ndcg_lo),
    ndcg_hi: Number(r.ndcg_hi),
    skip_rate: Number(r.skip_rate),
    skip_rate_lo: Number(r.skip_rate_lo),
    skip_rate_hi: Number(r.skip_rate_hi),
  }));
}

export const EVAL_RESULTS: EvalSystemRow[] = parseEvalResultsCsv(resultsRaw);
export const EVAL_DIFFS: EvalDiffRow[] = parseEvalDiffsCsv(diffsRaw);
export const EVAL_RUN_INFO: EvalRunInfo = JSON.parse(runInfoRaw);

export function exportChartSvgAsPng(
  containerEl: HTMLElement | null,
  filename: string,
  title: string
): void {
  if (!containerEl) return;
  const svg = containerEl.querySelector('svg');
  if (!svg) return;

  const rect = svg.getBoundingClientRect();
  const width = Math.max(480, Math.round(rect.width || 600));
  const height = Math.max(240, Math.round(rect.height || 300));
  const headerPad = 42;
  const scale = 2;

  const cloned = svg.cloneNode(true) as SVGSVGElement;
  cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  cloned.setAttribute('width', String(width));
  cloned.setAttribute('height', String(height));

  const svgStr = new XMLSerializer().serializeToString(cloned);
  const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);

  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = (height + headerPad) * scale;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.scale(scale, scale);
      ctx.fillStyle = '#09090b';
      ctx.fillRect(0, 0, width, height + headerPad);
      ctx.fillStyle = '#f4f4f5';
      ctx.font = 'bold 14px system-ui, sans-serif';
      ctx.fillText(title, 16, 26);
      ctx.drawImage(img, 0, headerPad, width, height);
    }
    URL.revokeObjectURL(svgUrl);
    canvas.toBlob((pngBlob) => {
      if (!pngBlob) return;
      const dlUrl = URL.createObjectURL(pngBlob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(dlUrl);
    }, 'image/png');
  };
  img.onerror = () => URL.revokeObjectURL(svgUrl);
  img.src = svgUrl;
}
