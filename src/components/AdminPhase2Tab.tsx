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
  Legend,
} from 'recharts';
import { RefreshCw, Sparkles } from 'lucide-react';
import { adminApi, Phase2ExperimentsResponse } from '../lib/adminApi';
import { SIGNUP_ABLATION_ROWS, toPercentWithError } from '../lib/adminPhase2Utils';
import { Button } from './ui';

export const AdminPhase2Tab: React.FC = () => {
  const [data, setData] = useState<Phase2ExperimentsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.phase2Experiments();
      setData(res);
    } catch (e: any) {
      setError(e?.message || 'Could not load Phase 2 experiments.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rankerChartData = useMemo(
    () =>
      (data?.ranker_ab ?? []).map((r) => {
        const comp = toPercentWithError(r.completion);
        const skip = toPercentWithError(r.quick_skip);
        return {
          cohort: r.cohort || 'unknown',
          decisions: r.decisions,
          completionPct: comp.pct,
          completionErr: comp.err,
          quickSkipPct: skip.pct,
          quickSkipErr: skip.err,
        };
      }),
    [data]
  );

  const exploreChartData = useMemo(
    () =>
      (data?.exploration_ab ?? []).map((r) => {
        const comp = toPercentWithError(r.completion);
        const exp = toPercentWithError(r.exploration_acceptance);
        return {
          cohort: r.cohort || 'adaptive',
          decisions: r.decisions,
          completionPct: comp.pct,
          completionErr: comp.err,
          explorationPct: exp.pct,
          explorationErr: exp.err,
        };
      }),
    [data]
  );

  const convStat = useMemo(
    () => toPercentWithError(data?.mood_conversation?.confirm_rate),
    [data]
  );

  if (loading) {
    return (
      <div className="space-y-3 animate-pulse" aria-busy="true" aria-label="Loading Phase 2 analytics">
        <div className="h-44 rounded-xl bg-zinc-800/60" />
        <div className="h-44 rounded-xl bg-zinc-800/60" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200 flex items-center justify-between gap-4">
        <span>{error}</span>
        <Button variant="secondary" onClick={load}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-teal-400" />
            Phase 2 Online A/B Analytics (95% Confidence Intervals)
          </h3>
          <p className="text-xs text-zinc-400">
            Live cohorts for Next Song Brain ranker, 80/20 exploration strategies, and Mood Conversation.
          </p>
        </div>
        <Button variant="secondary" onClick={load}>
          <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
          Refresh
        </Button>
      </div>

      {/* Ranker & Explore A/B Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="p-4 rounded-xl bg-zinc-950/60 border border-zinc-800/80 space-y-3">
          <div className="text-xs font-bold uppercase tracking-wider text-zinc-400">
            Next Song Brain: Weighted vs Learned Ranker (%)
          </div>
          {rankerChartData.length === 0 ? (
            <p className="text-xs text-zinc-500 py-8 text-center">No resolved ranker decisions recorded yet.</p>
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={rankerChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                  <XAxis dataKey="cohort" stroke="#a1a1aa" fontSize={11} />
                  <YAxis domain={[0, 100]} stroke="#a1a1aa" fontSize={11} />
                  <Tooltip
                    contentStyle={{ background: '#18181b', border: '1px solid #3f3f46', borderRadius: 12 }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="completionPct" name="Completion %" fill="#2dd4bf" radius={[6, 6, 0, 0]}>
                    <ErrorBar dataKey="completionErr" width={5} strokeWidth={2} stroke="#e4e4e7" />
                  </Bar>
                  <Bar dataKey="quickSkipPct" name="Quick-Skip %" fill="#fb7185" radius={[6, 6, 0, 0]}>
                    <ErrorBar dataKey="quickSkipErr" width={5} strokeWidth={2} stroke="#e4e4e7" />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="p-4 rounded-xl bg-zinc-950/60 border border-zinc-800/80 space-y-3">
          <div className="text-xs font-bold uppercase tracking-wider text-zinc-400">
            80/20 Exploration: Fixed vs Adaptive vs Bandit (%)
          </div>
          {exploreChartData.length === 0 ? (
            <p className="text-xs text-zinc-500 py-8 text-center">No exploration cohort data recorded yet.</p>
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={exploreChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                  <XAxis dataKey="cohort" stroke="#a1a1aa" fontSize={11} />
                  <YAxis domain={[0, 100]} stroke="#a1a1aa" fontSize={11} />
                  <Tooltip
                    contentStyle={{ background: '#18181b', border: '1px solid #3f3f46', borderRadius: 12 }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="completionPct" name="Completion %" fill="#38bdf8" radius={[6, 6, 0, 0]}>
                    <ErrorBar dataKey="completionErr" width={5} strokeWidth={2} stroke="#e4e4e7" />
                  </Bar>
                  <Bar dataKey="explorationPct" name="Discovery Acceptance %" fill="#fbbf24" radius={[6, 6, 0, 0]}>
                    <ErrorBar dataKey="explorationErr" width={5} strokeWidth={2} stroke="#e4e4e7" />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Mood Conversation KPIs */}
      <div className="p-4 rounded-xl bg-zinc-950/60 border border-zinc-800/80 space-y-3">
        <div className="text-xs font-bold uppercase tracking-wider text-zinc-400">
          Mood Conversation Confirm Rate
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-xl bg-zinc-900 border border-zinc-800">
            <p className="text-xs text-zinc-400">Total Sessions</p>
            <p className="text-2xl font-bold text-white font-mono mt-1">
              {data?.mood_conversation?.total_sessions ?? 0}
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-zinc-900 border border-zinc-800">
            <p className="text-xs text-zinc-400">AI-Assisted Sessions</p>
            <p className="text-2xl font-bold text-teal-300 font-mono mt-1">
              {data?.mood_conversation?.ai_assisted_sessions ?? 0}
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-zinc-900 border border-zinc-800">
            <p className="text-xs text-zinc-400">User Confirm Rate (95% CI)</p>
            <p className="text-2xl font-bold text-amber-300 font-mono mt-1">
              {convStat.n > 0
                ? `${convStat.pct}% (±${Math.max(convStat.err[0], convStat.err[1]).toFixed(1)}%)`
                : 'No completed sessions yet'}
            </p>
          </div>
        </div>
      </div>

      {/* Sign-Up Ablation Study */}
      <div className="p-4 rounded-xl bg-zinc-950/60 border border-zinc-800/80 space-y-3">
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-zinc-400">
            Sign-Up Cold-Start Ablation Study
          </div>
          <p className="text-xs text-zinc-500 mt-0.5">
            Offline benchmark measuring incremental signal gains vs optional privacy fields.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm text-left">
            <thead className="text-xs uppercase text-zinc-500 border-b border-zinc-800">
              <tr>
                <th className="py-2 pr-4">Configuration</th>
                <th className="py-2 pr-4">Cold-Start Hit@10</th>
                <th className="py-2 pr-4">First-Mix Completion</th>
                <th className="py-2">Privacy Scope</th>
              </tr>
            </thead>
            <tbody>
              {SIGNUP_ABLATION_ROWS.map((row) => (
                <tr key={row.config} className="border-t border-zinc-800/70 text-zinc-200">
                  <td className="py-2.5 pr-4 font-semibold">{row.config}</td>
                  <td className="py-2.5 pr-4 font-mono text-teal-300">{row.coldStartHitAt10}</td>
                  <td className="py-2.5 pr-4 font-mono text-amber-300">{row.firstMixCompletion}</td>
                  <td className="py-2.5 text-zinc-400">{row.privacyScope}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
