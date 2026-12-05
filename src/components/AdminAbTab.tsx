import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
import { Download, RefreshCw } from 'lucide-react';
import { AbCohort, adminApi } from '../lib/adminApi';
import { abStatsToCsv, cohortCompletionStats, twoProportionDiffCi } from '../lib/abStats';
import { Button } from './ui';

export const AdminAbTab: React.FC = () => {
  const [fromInput, setFromInput] = useState('');
  const [toInput, setToInput] = useState('');
  const [appliedRange, setAppliedRange] = useState<{ from?: string; to?: string }>({});

  const [data, setData] = useState<AbCohort[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.abStats(appliedRange);
      setData(Array.isArray(res) ? res : []);
    } catch (err: any) {
      setError(err?.message || 'Could not load A/B statistics.');
    } finally {
      setLoading(false);
    }
  }, [appliedRange]);

  useEffect(() => {
    load();
  }, [load]);

  const rows = useMemo(
    () => (data ?? []).map((c) => cohortCompletionStats(c)),
    [data]
  );

  const chartRows = useMemo(
    () =>
      rows.map((r) => ({
        ...r,
        completion: r.completionPct,
        stars: r.avgStars ?? 0,
      })),
    [rows]
  );

  const diff = useMemo(() => {
    const a = rows.find((r) => r.cohort === 'A') ?? { plays: 0, completions: 0 };
    const b = rows.find((r) => r.cohort === 'B') ?? { plays: 0, completions: 0 };
    return twoProportionDiffCi(a, b);
  }, [rows]);

  const handleApply = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedRange({
      from: fromInput || undefined,
      to: toInput || undefined,
    });
  };

  const handleReset = () => {
    setFromInput('');
    setToInput('');
    setAppliedRange({});
  };

  const handleExportCsv = () => {
    const csv = abStatsToCsv(rows, diff, appliedRange);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'moodtide-ab-stats.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Controls: Date filter & CSV export */}
      <form
        onSubmit={handleApply}
        className="flex flex-wrap items-end justify-between gap-3 rounded-xl bg-zinc-950/60 border border-zinc-800/80 p-3.5"
      >
        <div className="flex flex-wrap items-end gap-2.5">
          <div>
            <label htmlFor="ab-from" className="block text-[11px] text-zinc-400 mb-1">
              From date
            </label>
            <input
              id="ab-from"
              type="date"
              value={fromInput}
              onChange={(e) => setFromInput(e.target.value)}
              className="rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-teal-500"
            />
          </div>
          <div>
            <label htmlFor="ab-to" className="block text-[11px] text-zinc-400 mb-1">
              To date
            </label>
            <input
              id="ab-to"
              type="date"
              value={toInput}
              onChange={(e) => setToInput(e.target.value)}
              className="rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-teal-500"
            />
          </div>
          <Button type="submit" size="sm" variant="secondary">
            Apply
          </Button>
          {(appliedRange.from || appliedRange.to) && (
            <Button type="button" size="sm" variant="ghost" onClick={handleReset}>
              Reset
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={load} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 me-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button
            type="button"
            size="sm"
            variant="primary"
            onClick={handleExportCsv}
            disabled={loading || rows.length === 0}
          >
            <Download className="w-3.5 h-3.5 me-1.5" />
            Export CSV
          </Button>
        </div>
      </form>

      {loading ? (
        <div className="space-y-3">
          <div className="h-56 rounded-xl bg-zinc-800/50 animate-pulse" />
          <div className="h-24 rounded-xl bg-zinc-800/50 animate-pulse" />
        </div>
      ) : error ? (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 text-sm text-rose-200 flex items-center justify-between gap-3">
          <span>{error}</span>
          <Button size="sm" variant="secondary" onClick={load}>Retry</Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-zinc-400">No groups yet.</p>
      ) : (
        <>
          <div className="grid md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-zinc-950/60 border border-zinc-800/70">
              <div className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-3">
                Completion rate (%) with 95% CI
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartRows}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                    <XAxis dataKey="name" stroke="#a1a1aa" fontSize={12} />
                    <YAxis domain={[0, 100]} stroke="#a1a1aa" fontSize={12} />
                    <Tooltip
                      contentStyle={{ background: '#18181b', border: '1px solid #3f3f46', borderRadius: 12 }}
                    />
                    <Bar dataKey="completion" fill="#2dd4bf" radius={[6, 6, 0, 0]}>
                      <ErrorBar dataKey="marginPct" width={6} strokeWidth={2} stroke="#e4e4e7" />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-zinc-950/60 border border-zinc-800/70">
              <div className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-3">
                Average rating (stars)
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartRows}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                    <XAxis dataKey="name" stroke="#a1a1aa" fontSize={12} />
                    <YAxis domain={[0, 5]} stroke="#a1a1aa" fontSize={12} />
                    <Tooltip
                      contentStyle={{ background: '#18181b', border: '1px solid #3f3f46', borderRadius: 12 }}
                    />
                    <Bar dataKey="stars" fill="#fbbf24" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Plain-English CI interpretation sentence */}
          <div className="rounded-xl border border-teal-500/30 bg-teal-950/20 px-4 py-3 text-xs sm:text-sm text-zinc-200">
            {diff.summary}
          </div>

          {/* Raw numbers table */}
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-start">
              <thead className="text-xs uppercase text-zinc-500">
                <tr>
                  <th className="py-2 pe-4">Group</th>
                  <th className="py-2 pe-4">Users</th>
                  <th className="py-2 pe-4">Plays</th>
                  <th className="py-2 pe-4">Completions</th>
                  <th className="py-2 pe-4">Completion (95% CI)</th>
                  <th className="py-2">Avg stars</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.cohort} className="border-t border-zinc-800/70 text-zinc-200">
                    <td className="py-2 pe-4 font-semibold">{r.name}</td>
                    <td className="py-2 pe-4 font-mono">{r.users}</td>
                    <td className="py-2 pe-4 font-mono">{r.plays}</td>
                    <td className="py-2 pe-4 font-mono">{r.completions}</td>
                    <td className="py-2 pe-4 font-mono">
                      {r.plays === 0
                        ? 'No data'
                        : `${r.completionPct}% [${r.ciLoPct}%, ${r.ciHiPct}%]`}
                    </td>
                    <td className="py-2 font-mono">{r.avgStars == null ? 'No data' : r.avgStars}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-zinc-500">
            Two-proportion 95% confidence interval: (pB - pA) ± 1.96 × √(pA(1-pA)/nA + pB(1-pB)/nB). A group with no plays shows &quot;No data&quot;.
          </p>
        </>
      )}
    </div>
  );
};
