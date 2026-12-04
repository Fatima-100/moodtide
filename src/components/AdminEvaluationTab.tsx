import React, { useRef } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ErrorBar,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Info } from 'lucide-react';
import {
  EVAL_DIFFS,
  EVAL_RESULTS,
  EVAL_RUN_INFO,
  exportChartSvgAsPng,
} from '../lib/evalData';
import { Badge, Button } from './ui';

interface MetricChartCardProps {
  title: string;
  filename: string;
  caption: string;
  dataKey: 'hit_rate' | 'ndcg' | 'skip_rate';
  errKey: 'hitRateErr' | 'ndcgErr' | 'skipRateErr';
  domainMax: number;
  color: string;
}

const MetricChartCard: React.FC<MetricChartCardProps> = ({
  title,
  filename,
  caption,
  dataKey,
  errKey,
  domainMax,
  color,
}) => {
  const chartBoxRef = useRef<HTMLDivElement | null>(null);

  return (
    <div className="p-4 rounded-xl bg-zinc-950/60 border border-zinc-800/80 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-300">{title}</h3>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => exportChartSvgAsPng(chartBoxRef.current, filename, title)}
        >
          <Download className="w-3.5 h-3.5 me-1" />
          Export PNG
        </Button>
      </div>

      <div ref={chartBoxRef} className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={EVAL_RESULTS}>
            <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
            <XAxis dataKey="label" stroke="#a1a1aa" fontSize={11} />
            <YAxis domain={[0, domainMax]} stroke="#a1a1aa" fontSize={11} />
            <Tooltip
              formatter={(v: any) => Number(v).toFixed(3)}
              contentStyle={{ background: '#18181b', border: '1px solid #3f3f46', borderRadius: 12 }}
            />
            <Bar dataKey={dataKey} fill={color} radius={[6, 6, 0, 0]}>
              <ErrorBar dataKey={errKey} width={6} strokeWidth={2} stroke="#e4e4e7" />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <p className="text-xs text-zinc-400">{caption}</p>
    </div>
  );
};

export const AdminEvaluationTab: React.FC = () => {
  const sim = EVAL_RUN_INFO.groups.simulated;
  const real = EVAL_RUN_INFO.groups.real;

  return (
    <div className="space-y-6">
      {/* Metadata & caveat banner */}
      <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-4 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Info className="w-4 h-4 text-amber-400 shrink-0" />
          <span className="text-sm font-semibold text-white">Offline Evaluation Harness Results</span>
          <Badge tone="amber">Simulated benchmark · Seed {EVAL_RUN_INFO.seed}</Badge>
          <Badge tone="neutral">k = {EVAL_RUN_INFO.k}</Badge>
          <Badge tone="neutral">Train {Math.round(EVAL_RUN_INFO.train_frac * 100)}%</Badge>
        </div>
        <p className="text-xs text-zinc-300">
          Evaluated on {sim.users_evaluated} simulated users ({sim.sessions_evaluated} sessions;{' '}
          {real.users_evaluated} real users available in dataset). Simulated outputs validate the offline pipeline rather than real listener behaviour.
        </p>
      </div>

      {/* Three metric charts with 95% bootstrap CIs and PNG export */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <MetricChartCard
          title="Hit Rate @10"
          filename="moodtide-hit-rate-at-10.png"
          caption="Share of test sessions where the held-out liked/played track appears in the top 10 suggestions (higher is better)."
          dataKey="hit_rate"
          errKey="hitRateErr"
          domainMax={0.65}
          color="#2dd4bf"
        />
        <MetricChartCard
          title="NDCG @10"
          filename="moodtide-ndcg-at-10.png"
          caption="Normalized Discounted Cumulative Gain at rank 10 — rewards putting the right track near position #1 (higher is better)."
          dataKey="ndcg"
          errKey="ndcgErr"
          domainMax={0.2}
          color="#38bdf8"
        />
        <MetricChartCard
          title="Skip Rate"
          filename="moodtide-skip-rate.png"
          caption="Fraction of recommended tracks skipped by the user model (lower is better)."
          dataKey="skip_rate"
          errKey="skipRateErr"
          domainMax={0.65}
          color="#fb7185"
        />
      </div>

      {/* Exact table matching eval/out/results_simulated.csv */}
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-white">System metrics (95% bootstrap interval)</h3>
        <div className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-950/50 p-3">
          <table className="w-full text-xs sm:text-sm text-start">
            <thead className="text-xs uppercase text-zinc-500">
              <tr>
                <th className="py-2 pe-4">System</th>
                <th className="py-2 pe-4">Users</th>
                <th className="py-2 pe-4">Hit Rate @10</th>
                <th className="py-2 pe-4">NDCG @10</th>
                <th className="py-2">Skip Rate</th>
              </tr>
            </thead>
            <tbody>
              {EVAL_RESULTS.map((r) => (
                <tr key={r.system} className="border-t border-zinc-800/70 text-zinc-200 font-mono">
                  <td className="py-2 pe-4 font-sans font-semibold">{r.label}</td>
                  <td className="py-2 pe-4">{r.users}</td>
                  <td className="py-2 pe-4">
                    {r.hit_rate.toFixed(3)} [{r.hit_rate_lo.toFixed(3)}, {r.hit_rate_hi.toFixed(3)}]
                  </td>
                  <td className="py-2 pe-4">
                    {r.ndcg.toFixed(3)} [{r.ndcg_lo.toFixed(3)}, {r.ndcg_hi.toFixed(3)}]
                  </td>
                  <td className="py-2">
                    {r.skip_rate.toFixed(3)} [{r.skip_rate_lo.toFixed(3)}, {r.skip_rate_hi.toFixed(3)}]
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Paired differences matching eval/out/differences_simulated.csv */}
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-white">Paired differences</h3>
        <div className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-950/50 p-3">
          <table className="w-full text-xs sm:text-sm text-start">
            <thead className="text-xs uppercase text-zinc-500">
              <tr>
                <th className="py-2 pe-4">Comparison</th>
                <th className="py-2 pe-4">Hit Rate diff</th>
                <th className="py-2 pe-4">NDCG diff</th>
                <th className="py-2">Skip Rate diff</th>
              </tr>
            </thead>
            <tbody>
              {EVAL_DIFFS.map((d) => (
                <tr key={d.comparison} className="border-t border-zinc-800/70 text-zinc-200 font-mono">
                  <td className="py-2 pe-4 font-sans font-semibold capitalize">{d.comparison}</td>
                  <td className="py-2 pe-4">
                    {d.hit_rate.toFixed(3)} [{d.hit_rate_lo.toFixed(3)}, {d.hit_rate_hi.toFixed(3)}]
                  </td>
                  <td className="py-2 pe-4">
                    {d.ndcg.toFixed(3)} [{d.ndcg_lo.toFixed(3)}, {d.ndcg_hi.toFixed(3)}]
                  </td>
                  <td className="py-2">
                    {d.skip_rate.toFixed(3)} [{d.skip_rate_lo.toFixed(3)}, {d.skip_rate_hi.toFixed(3)}]
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
