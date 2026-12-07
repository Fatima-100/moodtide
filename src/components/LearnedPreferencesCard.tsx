// Phase 3 Tasks B111 & B112:
// "What the app learned" Profile card with plain-language findings, Reset button,
// Off/On switch, and the remembered "Show everything" language switch.
import React, { useEffect, useState } from 'react';
import { Sparkles, RotateCcw, Globe, ShieldCheck } from 'lucide-react';
import { habitsApi, languageProfileApi, type HabitsResponse } from '../lib/api';
import { useApp } from '../context/AppContext';

export const LearnedPreferencesCard: React.FC = () => {
  const { isAuthenticated, addToast } = useApp();
  const [habits, setHabits] = useState<HabitsResponse | null>(null);
  const [showEverything, setShowEverything] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!isAuthenticated) return;
    const [h, lp] = await Promise.all([
      habitsApi.get().catch(() => null),
      languageProfileApi.get().catch(() => null),
    ]);
    if (h) setHabits(h);
    if (lp) setShowEverything(Boolean(lp.show_everything));
  };

  useEffect(() => {
    void load();
  }, [isAuthenticated]);

  if (!isAuthenticated) return null;

  const enabled = Boolean(habits?.habit_learning_enabled);

  const handleToggleHabits = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const next = !enabled;
      await habitsApi.setEnabled(next);
      addToast({
        type: 'info',
        title: next ? 'Learned preferences turned on' : 'Learned preferences turned off',
        message: next
          ? 'MoodTide will now learn from your taps, dwell time, and skips.'
          : 'New browsing events will not be stored.',
      });
      await load();
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await habitsApi.reset();
      setHabits((prev) =>
        prev
          ? {
              ...prev,
              findings: [],
              top_languages: [],
              top_genres: [],
              peak_hours: [],
              behaviour_events_count: 0,
              dislikes_count: 0,
            }
          : prev
      );
      addToast({
        type: 'success',
        title: 'Learned preferences reset',
        message: 'All learned listening habits and temporary dislikes have been cleared.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleShowEverything = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const next = !showEverything;
      await languageProfileApi.setShowEverything(next);
      setShowEverything(next);
      addToast({
        type: 'info',
        title: next ? 'Show everything enabled' : 'Local language focus enabled',
        message: next
          ? 'International English songs are now shown at full weight.'
          : 'Prioritising your local listening languages.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="What the app learned"
      className="lg-shell rounded-3xl p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-2xl bg-sky-500/20 border border-sky-400/35 flex items-center justify-center text-sky-300 shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">What MoodTide learned</h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Plain-language summary of your learned preferences. You are always in control.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            disabled={busy}
            onClick={handleToggleHabits}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition ${
              enabled ? 'lg-pill-green border-transparent' : 'lg-icon-btn text-white'
            }`}
          >
            {enabled ? 'Learned preferences: On' : 'Learned preferences: Off'}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 text-xs font-semibold text-rose-200 transition disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>
        </div>
      </div>

      {/* Plain-language findings */}
      {!enabled ? (
        <p className="text-xs text-slate-300 rounded-2xl border border-white/10 bg-black/20 px-4 py-3 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
          Learned preferences are currently off. Nothing from your browsing or searches is being stored.
        </p>
      ) : !habits?.findings?.length ? (
        <p className="text-xs text-slate-300 rounded-2xl border border-white/10 bg-black/20 px-4 py-3">
          No learned preferences stored right now.
        </p>
      ) : (
        <ul className="space-y-2">
          {habits.findings.map((line, i) => (
            <li
              key={i}
              className="text-xs sm:text-sm text-slate-100 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-2.5"
            >
              {line}
            </li>
          ))}
        </ul>
      )}

      {/* B111: Show everything language switch in Profile */}
      <div className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Globe className="w-4 h-4 text-sky-300 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white">Show everything (include international English at full weight)</p>
            <p className="text-[11px] text-slate-400">
              When off, listeners with mostly Urdu, Punjabi, or Hindi plays see fewer international English tracks.
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={showEverything}
          disabled={busy}
          onClick={handleToggleShowEverything}
          className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition shrink-0 ${
            showEverything ? 'lg-pill-white border-white' : 'lg-icon-btn text-white'
          }`}
        >
          {showEverything ? 'Show everything: On' : 'Show everything: Off'}
        </button>
      </div>
    </section>
  );
};
