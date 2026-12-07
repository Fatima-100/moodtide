// Phase 3 Task B117: Admin-only Debug View holding all removed technical diagnostics & score breakdowns.
import React, { useEffect, useState } from 'react';
import { Shield, RefreshCw, Database, Sliders, Lock } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { debugApi } from '../lib/api';

export const AdminDebugPage: React.FC = () => {
  const { currentUser, isAuthenticated, openSqlModal } = useApp();
  const isAdmin = currentUser?.role === 'admin' || currentUser?.role_id === 'rol_1';

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<Awaited<ReturnType<typeof debugApi.scoreBreakdown>> | null>(null);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await debugApi.scoreBreakdown();
      setData(res);
    } catch (e: any) {
      setError(e?.message || 'Unable to load debug breakdown.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAuthenticated && isAdmin) {
      void load();
    }
  }, [isAuthenticated, isAdmin]);

  if (!isAuthenticated || !isAdmin) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16 text-center">
        <div className="lg-shell rounded-3xl p-8 space-y-3">
          <Lock className="w-8 h-8 text-amber-300 mx-auto" />
          <h1 className="text-xl font-bold text-white">Admin Debug Only (403)</h1>
          <p className="text-sm text-slate-300">
            Technical score breakdowns and SQL diagnostics are restricted to the admin role.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 pb-28 space-y-6">
      <div className="lg-shell rounded-3xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-300">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">Admin Debug View</h1>
            <p className="text-xs text-slate-300">
              Internal scoring weights, Phase 3 parameters, and latest suggestion breakdown (hidden from normal users).
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              openSqlModal(
                'Phase 3 Scoring Weights Query',
                'SELECT weight_key, weight_val FROM phase3_weights ORDER BY weight_key;'
              )
            }
            className="lg-icon-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold text-white"
          >
            <Database className="w-3.5 h-3.5 text-sky-300" /> SQL Inspector
          </button>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="lg-pill-white inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-400/40 bg-rose-500/15 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <section className="lg-shell rounded-3xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Sliders className="w-4 h-4 text-sky-300" /> Core Scoring Weights
              </div>
              <div className="space-y-1.5 text-xs font-mono">
                {data.scoring_weights.map((w) => (
                  <div key={w.weight_name} className="flex items-center justify-between py-1.5 border-b border-white/10">
                    <span className="text-slate-300">{w.weight_name}</span>
                    <span className="text-white font-bold">{w.weight_value}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="lg-shell rounded-3xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Sliders className="w-4 h-4 text-emerald-300" /> Phase 3 Tunable Weights
              </div>
              <div className="space-y-1.5 text-xs font-mono">
                {data.phase3_weights.map((w) => (
                  <div key={w.weight_key} className="flex items-center justify-between py-1.5 border-b border-white/10">
                    <span className="text-slate-300">{w.weight_key}</span>
                    <span className="text-emerald-300 font-bold">{w.weight_val}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>

          <section className="lg-shell rounded-3xl p-5 space-y-3 overflow-x-auto">
            <h2 className="text-sm font-bold text-white">Latest Suggestion Score Breakdown</h2>
            {data.latest_suggestions.length === 0 ? (
              <p className="text-xs text-slate-400">No suggestion rows recorded yet for this account.</p>
            ) : (
              <table className="w-full text-xs text-start font-mono">
                <thead>
                  <tr className="border-b border-white/15 text-slate-300">
                    <th className="py-2 pe-3 text-start">Song</th>
                    <th className="py-2 px-2 text-end">Taste</th>
                    <th className="py-2 px-2 text-end">Mood</th>
                    <th className="py-2 px-2 text-end">Sim</th>
                    <th className="py-2 px-2 text-end">Fresh</th>
                    <th className="py-2 px-2 text-end">Pen</th>
                    <th className="py-2 ps-2 text-end">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {data.latest_suggestions.map((s) => (
                    <tr key={s.suggestion_id} className="border-b border-white/5 text-slate-200">
                      <td className="py-2 pe-3 font-sans font-medium text-white">{s.title}</td>
                      <td className="py-2 px-2 text-end">{Number(s.taste_score || 0).toFixed(2)}</td>
                      <td className="py-2 px-2 text-end">{Number(s.mood_match_score || 0).toFixed(2)}</td>
                      <td className="py-2 px-2 text-end">{Number(s.similar_users_score || 0).toFixed(2)}</td>
                      <td className="py-2 px-2 text-end">{Number(s.freshness_score || 0).toFixed(2)}</td>
                      <td className="py-2 px-2 text-end">{Number(s.recent_penalty || 0).toFixed(2)}</td>
                      <td className="py-2 ps-2 text-end font-bold text-emerald-300">{Number(s.total_score || 0).toFixed(3)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
};
