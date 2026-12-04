import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { ShieldCheck, Sliders, BarChart3, ScrollText, RefreshCw, Save, RotateCcw, ChevronLeft, ChevronRight, Database, ShieldAlert } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { adminApi, AdminWeight, AbCohort, AuditRow } from '../lib/adminApi';
import { TABLES_METADATA } from '../lib/tables';
import { TableMeta } from '../types/database';
import { AdminReviewTab } from '../components/AdminReviewTab';

type Tab = 'weights' | 'ab' | 'audit' | 'similarity' | 'review' | 'technical';
const TABS: Array<{ id: Tab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'weights', label: 'Scoring weights', icon: Sliders },
  { id: 'ab', label: 'A/B results', icon: BarChart3 },
  { id: 'audit', label: 'Audit log', icon: ScrollText },
  { id: 'similarity', label: 'Similarity', icon: RefreshCw },
  { id: 'review', label: 'Review', icon: ShieldAlert },
  { id: 'technical', label: 'Technical view', icon: Database },
];

const WEIGHT_INFO: Record<string, { label: string; hint: string }> = {
  w_taste: { label: 'Taste', hint: 'How much the user\'s listening history counts' },
  w_mood: { label: 'Mood', hint: 'How well the song fits the detected mood' },
  w_similar: { label: 'Similar users', hint: 'What users with a similar taste liked' },
  w_fresh: { label: 'Freshness', hint: 'Newer songs and songs not heard recently' },
  w_recent: { label: 'Recent activity', hint: 'The latest plays, skips and ratings' },
  w_tag: { label: 'Tags', hint: 'How well the song tags fit the mood' },
};

const card = 'rounded-2xl bg-zinc-900/50 border border-zinc-800/80 p-6 backdrop-blur-md';

// ---------- small helpers ----------

function useLoad<T>(load: () => Promise<T>, deps: React.DependencyList = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    load()
      .then((d) => { if (!cancelled) setData(d); })
      .catch((e: any) => { if (!cancelled) setError(e?.message || 'Could not load the data'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload };
}

const Skeleton: React.FC<{ rows?: number }> = ({ rows = 4 }) => (
  <div className="space-y-3 animate-pulse" aria-busy="true" aria-label="Loading">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="h-12 rounded-xl bg-zinc-800/60" />
    ))}
  </div>
);

const ErrorBox: React.FC<{ message: string; onRetry: () => void }> = ({ message, onRetry }) => (
  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200 flex items-center justify-between gap-4">
    <span>{message}</span>
    <button onClick={onRetry} className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-xs font-bold">
      Try again
    </button>
  </div>
);

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString([], { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' });

// ---------- Tab 1: scoring weights ----------

const WeightsTab: React.FC = () => {
  const { addToast } = useApp();
  const { data, error, loading, reload } = useLoad<AdminWeight[]>(() => adminApi.weights());
  const [values, setValues] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) setValues(Object.fromEntries(data.map((w) => [w.weight_name, Number(w.weight_value)])));
  }, [data]);

  const original = useMemo(
    () => Object.fromEntries((data ?? []).map((w) => [w.weight_name, Number(w.weight_value)])),
    [data],
  );
  const changed = Object.keys(values).filter((k) => Math.abs(values[k] - original[k]) > 0.0001);
  const total = Object.values(values).reduce((a, b) => a + b, 0);

  const save = async () => {
    setSaving(true);
    try {
      const body: Record<string, number> = {};
      changed.forEach((k) => { body[k] = Math.round(values[k] * 100) / 100; });
      await adminApi.saveWeights(body);
      addToast({ type: 'success', title: 'Weights saved', message: `${changed.length} weight${changed.length === 1 ? '' : 's'} updated` });
      reload();
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not save', message: e?.message || 'Try again' });
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <Skeleton rows={6} />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        {(data ?? []).map((w) => {
          const info = WEIGHT_INFO[w.weight_name] ?? { label: w.weight_name, hint: '' };
          const v = values[w.weight_name] ?? 0;
          return (
            <div key={w.weight_id} className="p-3.5 rounded-xl bg-zinc-950/60 border border-zinc-800/70 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-zinc-100">{info.label}</div>
                  {info.hint && <div className="text-xs text-zinc-500">{info.hint}</div>}
                </div>
                <div className="text-sm font-mono text-teal-300 w-12 text-right">{v.toFixed(2)}</div>
              </div>
              <input
                type="range" min={0} max={1} step={0.01} value={v}
                aria-label={info.label}
                onChange={(e) => setValues((prev) => ({ ...prev, [w.weight_name]: Number(e.target.value) }))}
                className="w-full h-1 bg-zinc-800 rounded appearance-none cursor-pointer accent-teal-400"
              />
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-zinc-400">
          Total of all weights: <span className="font-mono text-zinc-100">{total.toFixed(2)}</span>
          <span className="text-zinc-600"> · each weight is 0 to 1</span>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setValues(original)} disabled={!changed.length || saving}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-zinc-700 text-zinc-300 hover:bg-zinc-800 font-bold text-xs disabled:opacity-40"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>
          <button
            onClick={save} disabled={!changed.length || saving}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-500 hover:bg-teal-400 text-zinc-950 font-bold text-xs disabled:opacity-40"
          >
            <Save className="w-3.5 h-3.5" /> {saving ? 'Saving…' : 'Save weights'}
          </button>
        </div>
      </div>
    </div>
  );
};

// ---------- Tab 2: A/B results ----------

const AbTab: React.FC = () => {
  const { data, error, loading, reload } = useLoad<AbCohort[]>(() => adminApi.abStats());

  if (loading) return <Skeleton rows={3} />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;
  const rows = (data ?? []).map((c) => ({
    ...c,
    name: `Group ${c.cohort}`,
    completion: c.completion_pct ?? 0,
    stars: c.avg_stars ?? 0,
  }));
  if (!rows.length) return <p className="text-sm text-zinc-400">No groups yet.</p>;

  const chart = (key: 'completion' | 'stars', title: string, max: number, color: string) => (
    <div className="p-4 rounded-xl bg-zinc-950/60 border border-zinc-800/70">
      <div className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-3">{title}</div>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows}>
            <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
            <XAxis dataKey="name" stroke="#a1a1aa" fontSize={12} />
            <YAxis domain={[0, max]} stroke="#a1a1aa" fontSize={12} />
            <Tooltip contentStyle={{ background: '#18181b', border: '1px solid #3f3f46', borderRadius: 12 }} />
            <Bar dataKey={key} fill={color} radius={[6, 6, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="grid md:grid-cols-2 gap-4">
        {chart('completion', 'Completion rate (%)', 100, '#2dd4bf')}
        {chart('stars', 'Average rating (stars)', 5, '#fbbf24')}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="text-xs uppercase text-zinc-500">
            <tr>
              <th className="py-2 pr-4">Group</th><th className="py-2 pr-4">Users</th><th className="py-2 pr-4">Plays</th>
              <th className="py-2 pr-4">Completion</th><th className="py-2">Avg stars</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.cohort} className="border-t border-zinc-800/70 text-zinc-200">
                <td className="py-2 pr-4 font-semibold">{c.name}</td>
                <td className="py-2 pr-4">{c.users}</td>
                <td className="py-2 pr-4">{c.plays}</td>
                <td className="py-2 pr-4">{c.completion_pct == null ? 'No data' : `${c.completion_pct}%`}</td>
                <td className="py-2">{c.avg_stars == null ? 'No data' : c.avg_stars}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-zinc-500">A group with no plays or ratings shows "No data" and is drawn as 0 in the charts.</p>
    </div>
  );
};

// ---------- Tab 3: audit log ----------

const PAGE_SIZE = 15;

const AuditTab: React.FC = () => {
  const [limit, setLimit] = useState(100);
  const { data, error, loading, reload } = useLoad<AuditRow[]>(() => adminApi.audit(limit), [limit]);
  const [table, setTable] = useState('all');
  const [action, setAction] = useState('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);

  const rows = data ?? [];
  const tables = useMemo(() => Array.from(new Set(rows.map((r) => r.table_name))).sort(), [rows]);
  const actions = useMemo(() => Array.from(new Set(rows.map((r) => r.action))).sort(), [rows]);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) =>
      (table === 'all' || r.table_name === table) &&
      (action === 'all' || r.action === action) &&
      (!needle || `${r.record_id} ${r.user_id ?? ''}`.toLowerCase().includes(needle)),
    );
  }, [rows, table, action, q]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const shown = filtered.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);

  const select = 'bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-200';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center">
        <select className={select} value={table} onChange={(e) => { setTable(e.target.value); setPage(0); }} aria-label="Table">
          <option value="all">All tables</option>
          {tables.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select className={select} value={action} onChange={(e) => { setAction(e.target.value); setPage(0); }} aria-label="Action">
          <option value="all">All actions</option>
          {actions.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <input
          className={`${select} w-48`} placeholder="Search record or user id" value={q}
          onChange={(e) => { setQ(e.target.value); setPage(0); }}
        />
        <select className={select} value={limit} onChange={(e) => { setLimit(Number(e.target.value)); setPage(0); }} aria-label="How many rows to load">
          {[100, 250, 500].map((n) => <option key={n} value={n}>Latest {n}</option>)}
        </select>
        <button onClick={reload} className="p-2 rounded-lg border border-zinc-800 text-zinc-300 hover:bg-zinc-800" aria-label="Reload">
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>

      {loading ? <Skeleton rows={6} /> : error ? <ErrorBox message={error} onRetry={reload} /> : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs uppercase text-zinc-500">
                <tr>
                  <th className="py-2 pr-4">When</th><th className="py-2 pr-4">Table</th><th className="py-2 pr-4">Action</th>
                  <th className="py-2 pr-4">Record</th><th className="py-2 pr-4">User</th><th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <React.Fragment key={r.log_id}>
                    <tr className="border-t border-zinc-800/70 text-zinc-200">
                      <td className="py-2 pr-4 whitespace-nowrap">{fmtDateTime(r.changed_at)}</td>
                      <td className="py-2 pr-4">{r.table_name}</td>
                      <td className="py-2 pr-4">{r.action}</td>
                      <td className="py-2 pr-4 font-mono text-xs">{r.record_id}</td>
                      <td className="py-2 pr-4 font-mono text-xs">{r.user_id ?? 'system'}</td>
                      <td className="py-2 text-right">
                        <button className="text-xs text-teal-300 hover:underline" onClick={() => setOpen(open === r.log_id ? null : r.log_id)}>
                          {open === r.log_id ? 'Hide' : 'Details'}
                        </button>
                      </td>
                    </tr>
                    {open === r.log_id && (
                      <tr className="bg-zinc-950/60">
                        <td colSpan={6} className="p-3">
                          <div className="grid md:grid-cols-2 gap-3 text-xs font-mono text-zinc-300">
                            <div><div className="text-zinc-500 mb-1">Before</div><pre className="whitespace-pre-wrap break-all">{r.old_data ? JSON.stringify(r.old_data, null, 2) : '—'}</pre></div>
                            <div><div className="text-zinc-500 mb-1">After</div><pre className="whitespace-pre-wrap break-all">{r.new_data ? JSON.stringify(r.new_data, null, 2) : '—'}</pre></div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
                {!shown.length && (
                  <tr><td colSpan={6} className="py-6 text-center text-zinc-500">No audit rows match.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>{filtered.length} row{filtered.length === 1 ? '' : 's'}</span>
            <div className="flex items-center gap-2">
              <button disabled={current === 0} onClick={() => setPage(current - 1)} className="p-1.5 rounded-lg border border-zinc-800 disabled:opacity-40" aria-label="Previous page"><ChevronLeft className="w-4 h-4" /></button>
              <span>Page {current + 1} of {pages}</span>
              <button disabled={current >= pages - 1} onClick={() => setPage(current + 1)} className="p-1.5 rounded-lg border border-zinc-800 disabled:opacity-40" aria-label="Next page"><ChevronRight className="w-4 h-4" /></button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

// ---------- Tab 4: similarity ----------

const SimilarityTab: React.FC = () => {
  const { addToast } = useApp();
  const [running, setRunning] = useState(false);
  const [last, setLast] = useState<{ pairs: number; at: string } | null>(null);

  const run = async () => {
    setRunning(true);
    try {
      const r = await adminApi.recomputeSimilarity();
      setLast({ pairs: r.pairs, at: new Date().toISOString() });
      addToast({ type: 'success', title: 'Similarity recomputed', message: `${r.pairs} user pair${r.pairs === 1 ? '' : 's'} updated` });
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not recompute', message: e?.message || 'Try again' });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-zinc-400">
        Recalculates how similar users are to each other. The suggestions use it for the "similar users" weight.
      </p>
      <button
        onClick={run} disabled={running}
        className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-teal-500 to-emerald-400 text-zinc-950 font-bold text-xs disabled:opacity-50"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${running ? 'animate-spin' : ''}`} /> {running ? 'Working…' : 'Recompute similarity'}
      </button>
      {last && (
        <p className="text-xs text-zinc-500">Last run: {fmtDateTime(last.at)} · {last.pairs} pairs</p>
      )}
    </div>
  );
};

// ---------- Tab 5: technical view (read-only) ----------

const TechnicalTab: React.FC = () => {
  const [selected, setSelected] = useState(TABLES_METADATA[0].key);
  const { data, error, loading, reload } = useLoad<AuditRow[]>(() => adminApi.audit(300));

  const meta = TABLES_METADATA.find((m) => m.key === selected) ?? TABLES_METADATA[0];
  const groups = useMemo(() => {
    const g: Record<string, TableMeta[]> = {};
    TABLES_METADATA.forEach((m) => { (g[m.category] ??= []).push(m); });
    return g;
  }, []);
  const changes = (data ?? [])
    .filter((r) => r.table_name.toLowerCase() === meta.tableName.toLowerCase())
    .slice(0, 10);

  return (
    <div className="grid md:grid-cols-[220px_1fr] gap-5">
      <div className="max-h-[28rem] overflow-y-auto space-y-4 pr-1">
        {Object.entries(groups).map(([category, tables]) => (
          <div key={category}>
            <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5">{category}</div>
            <div className="space-y-1">
              {tables.map((m) => (
                <button
                  key={m.key} onClick={() => setSelected(m.key)}
                  className={`w-full text-left px-3 py-1.5 rounded-lg text-xs font-mono border ${
                    m.key === selected
                      ? 'bg-teal-500/15 border-teal-400/40 text-teal-200'
                      : 'border-transparent text-zinc-300 hover:bg-zinc-800/60'
                  }`}
                >
                  {m.tableName}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="space-y-4">
        <div>
          <h3 className="text-lg font-bold text-zinc-100 font-mono">{meta.tableName}</h3>
          <p className="text-sm text-zinc-400">{meta.description}</p>
        </div>
        <div className="grid sm:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-zinc-950/60 border border-zinc-800/70">
            <div className="text-zinc-500 mb-1.5">Primary key</div>
            <div className="flex flex-wrap gap-1.5">
              {meta.primaryKey.map((c) => (
                <span key={c} className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-300 font-mono">{c}</span>
              ))}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-zinc-950/60 border border-zinc-800/70">
            <div className="text-zinc-500 mb-1.5">Foreign keys</div>
            {meta.foreignKeys.length === 0 ? (
              <span className="text-zinc-600">None</span>
            ) : (
              <ul className="space-y-1 font-mono text-zinc-300">
                {meta.foreignKeys.map((fk) => (
                  <li key={fk.column}>{fk.column} <span className="text-zinc-600">→</span> {fk.references}</li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-2">Recent changes to this table</div>
          {loading ? <Skeleton rows={3} /> : error ? <ErrorBox message={error} onRetry={reload} /> : changes.length === 0 ? (
            <p className="text-sm text-zinc-500">No changes in the latest 300 audit rows.</p>
          ) : (
            <table className="w-full text-xs text-left">
              <tbody>
                {changes.map((r) => (
                  <tr key={r.log_id} className="border-t border-zinc-800/70 text-zinc-300">
                    <td className="py-1.5 pr-3 whitespace-nowrap">{fmtDateTime(r.changed_at)}</td>
                    <td className="py-1.5 pr-3">{r.action}</td>
                    <td className="py-1.5 font-mono">{r.record_id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};

// ---------- the page ----------

export const AdminDashboard: React.FC = () => {
  const [tab, setTab] = useState<Tab>('weights');

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center">
          <ShieldCheck className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-zinc-100">Admin dashboard</h2>
          <p className="text-xs text-zinc-500">Tune the suggestions and watch how the A/B groups behave</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold border transition-colors ${
              tab === id
                ? 'bg-teal-500/15 border-teal-400/40 text-teal-200'
                : 'border-zinc-800 text-zinc-400 hover:bg-zinc-800/60'
            }`}
          >
            <Icon className="w-3.5 h-3.5" /> {label}
          </button>
        ))}
      </div>

      <div className={card}>
        {tab === 'weights' && <WeightsTab />}
        {tab === 'ab' && <AbTab />}
        {tab === 'audit' && <AuditTab />}
        {tab === 'similarity' && <SimilarityTab />}
        {tab === 'review' && <AdminReviewTab />}
        {tab === 'technical' && <TechnicalTab />}
      </div>
    </div>
  );
};