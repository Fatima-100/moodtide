// Phase 3 Task B113: First-use opt-in consent prompt for learned preferences (no pre-ticked box).
import React, { useEffect, useState } from 'react';
import { Sparkles, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { habitsApi } from '../lib/api';

export const HABIT_CONSENT_SEEN_KEY = 'moodtide_habit_consent_seen_v1';

export const HabitConsentBanner: React.FC = () => {
  const { isAuthenticated, addToast } = useApp();
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState(false); // Never pre-ticked (B113)
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isAuthenticated) {
      setOpen(false);
      return;
    }
    try {
      if (window.localStorage.getItem(HABIT_CONSENT_SEEN_KEY)) return;
    } catch {
      return;
    }
    let alive = true;
    habitsApi
      .get()
      .then((res) => {
        if (!alive) return;
        if (!res.habit_learning_enabled) {
          setOpen(true);
        } else {
          try { window.localStorage.setItem(HABIT_CONSENT_SEEN_KEY, '1'); } catch {}
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [isAuthenticated]);

  if (!open) return null;

  const dismiss = () => {
    try { window.localStorage.setItem(HABIT_CONSENT_SEEN_KEY, '1'); } catch {}
    setOpen(false);
  };

  const handleDecline = () => {
    dismiss();
  };

  const handleAllow = async () => {
    if (!checked || busy) return;
    setBusy(true);
    try {
      await habitsApi.setEnabled(true);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('moodtide:habits-updated', { detail: { enabled: true } }));
      }
      addToast({
        type: 'success',
        title: 'Learned preferences enabled',
        message: 'You can inspect, pause, or reset what MoodTide learned anytime in Profile.',
      });
      dismiss();
    } catch {
      dismiss();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-3">
      <div
        role="region"
        aria-label="Learned preferences consent"
        data-testid="habit-consent-banner"
        className="bg-zinc-900 border border-zinc-700 rounded-2xl p-4 shadow-lg space-y-3"
      >
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-2xl bg-sky-500/20 border border-sky-400/35 flex items-center justify-center text-sky-300 shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-white">Help MoodTide learn your listening rhythm?</h3>
            <p className="text-xs text-zinc-300 mt-1 leading-relaxed">
              If you say yes, MoodTide remembers which songs you dwell on, tap, or scroll past so your For You feed gets better. Search text is deleted after 90 days, and you can reset or turn it off anytime.
            </p>
          </div>
        </div>

        <label className="flex items-start gap-2.5 text-xs text-zinc-200 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 rounded border-zinc-600 accent-emerald-400"
          />
          <span>Yes, allow learned preferences on my account</span>
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" /> Off by default
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDecline}
              className="px-3.5 py-2 rounded-full border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white transition"
            >
              Keep it off
            </button>
            <button
              type="button"
              disabled={!checked || busy}
              onClick={handleAllow}
              className="lg-pill-green px-4 py-2 rounded-full text-xs font-bold transition disabled:opacity-45"
            >
              Save choice
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
