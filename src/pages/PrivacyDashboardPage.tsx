import React, { useCallback, useEffect, useState } from 'react';
import { Download, Eye, EyeOff, Lock, ShieldCheck, Trash2, AlertTriangle } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  historyApi,
  privacyApi,
  profileStatsApi,
  wellbeingApi,
  type PrivacyOverviewResponse,
} from '../lib/api';
import { Badge, Button, EmptyState, GlassCard, SkeletonCard } from '../components/ui';
import { COPY } from '../copy';

export const PrivacyDashboardPage: React.FC = () => {
  const { isAuthenticated, logout, addToast } = useApp();
  const [overview, setOverview] = useState<PrivacyOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Account delete confirmation modal
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deletingAcct, setDeletingAcct] = useState(false);

  const load = useCallback(async () => {
    if (!isAuthenticated) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await privacyApi.overview();
      setOverview(res);
    } catch {
      addToast({ type: 'error', title: 'Could not load privacy overview', message: COPY.errors.friendlyLoad });
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, addToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const patchSetting = async (patch: Record<string, any>) => {
    if (!overview || saving) return;
    setSaving(true);
    try {
      await privacyApi.updateSettings(patch);
      await load();
      addToast({ type: 'success', title: 'Privacy updated', message: 'Your setting was saved.' });
    } catch {
      addToast({ type: 'error', title: 'Could not update setting', message: COPY.errors.friendlySave });
    } finally {
      setSaving(false);
    }
  };

  const toggleStyleHidden = async (styleKey: string, hidden: boolean) => {
    try {
      await profileStatsApi.setStyleHidden(styleKey, hidden);
      await load();
    } catch {
      addToast({ type: 'error', title: 'Could not update style', message: COPY.errors.friendlySave });
    }
  };

  const handleClearHistory = async () => {
    try {
      await historyApi.clearAll();
      addToast({ type: 'info', title: 'History cleared', message: 'All listening history entries removed.' });
      await load();
    } catch {
      addToast({ type: 'error', title: 'Could not clear history', message: COPY.errors.friendlySave });
    }
  };

  const handleDeleteWellbeing = async () => {
    try {
      await wellbeingApi.deleteData();
      addToast({ type: 'info', title: 'Wellbeing data deleted', message: 'All wellbeing summaries & consent removed.' });
      await load();
    } catch {
      addToast({ type: 'error', title: 'Could not delete wellbeing data', message: COPY.errors.friendlySave });
    }
  };

  const handleExportJson = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const data = await privacyApi.exportAll();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `moodtide-data-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      addToast({ type: 'success', title: 'Export downloaded', message: 'Your full JSON archive was saved.' });
    } catch {
      addToast({ type: 'error', title: 'Export failed', message: COPY.errors.friendlyLoad });
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletePassword || deletingAcct) return;
    setDeletingAcct(true);
    try {
      await privacyApi.deleteAccount(deletePassword);
      setDeleteOpen(false);
      await logout();
    } catch (err: any) {
      addToast({ type: 'error', title: 'Could not delete account', message: err?.message || 'Check your password.' });
    } finally {
      setDeletingAcct(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12">
        <EmptyState
          icon={ShieldCheck}
          title="Sign in to view your Privacy & Data Dashboard"
          body="See, correct, export, or delete everything MoodTide stores for your account."
        />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6 pb-28">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Privacy &amp; Data Control</h1>
          <p className="text-xs text-zinc-400 mt-1">
            Inspect what MoodTide learned, tune personalisation, export all your JSON data, or erase records anytime.
          </p>
        </div>
        <Button type="button" size="sm" disabled={exporting} onClick={() => void handleExportJson()}>
          <Download className="w-3.5 h-3.5" />
          <span>{exporting ? 'Preparing JSON…' : 'Download all my data (JSON)'}</span>
        </Button>
      </div>

      {loading || !overview ? (
        <div className="space-y-4">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : (
        <>
          {/* Counts + Data Removal */}
          <GlassCard className="p-5 space-y-4">
            <h2 className="text-sm font-semibold text-white">Your Stored Records</h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 space-y-1">
                <p className="text-zinc-400">Listening History</p>
                <p className="text-lg font-bold text-white">{overview.counts.history_count}</p>
                <button
                  type="button"
                  onClick={() => void handleClearHistory()}
                  disabled={overview.counts.history_count === 0}
                  className="text-[11px] text-rose-300 hover:underline disabled:opacity-40"
                >
                  Clear history
                </button>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 space-y-1">
                <p className="text-zinc-400">Wellbeing Checks</p>
                <p className="text-lg font-bold text-white">{overview.counts.wellbeing_count}</p>
                <button
                  type="button"
                  onClick={() => void handleDeleteWellbeing()}
                  disabled={overview.counts.wellbeing_count === 0}
                  className="text-[11px] text-rose-300 hover:underline disabled:opacity-40"
                >
                  Delete wellbeing data
                </button>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 space-y-1">
                <p className="text-zinc-400">Mood Conversations</p>
                <p className="text-lg font-bold text-white">{overview.counts.conversation_count}</p>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 space-y-1">
                <p className="text-zinc-400">Song Journal Notes</p>
                <p className="text-lg font-bold text-white">{overview.counts.journal_count}</p>
              </div>
            </div>
          </GlassCard>

          {/* Active Personalisation Toggles */}
          <GlassCard className="p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white">Active Personalisation &amp; Privacy</h2>
              {overview.is_under_18 && (
                <Badge tone="teal" className="inline-flex items-center gap-1">
                  <Lock className="w-3 h-3" /> Under-18 safeguards active
                </Badge>
              )}
            </div>

            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="font-medium text-zinc-200">Pause listening history</p>
                  <p className="text-[11px] text-zinc-500">Stops saving newly played tracks to your timeline.</p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={overview.settings.history_paused ? 'primary' : 'secondary'}
                  onClick={() => void patchSetting({ history_paused: !overview.settings.history_paused })}
                >
                  {overview.settings.history_paused ? 'Paused' : 'Recording'}
                </Button>
              </div>

              <div className="flex items-center justify-between gap-4 pt-2 border-t border-zinc-800/80">
                <div>
                  <p className="font-medium text-zinc-200">Prayer &amp; Friday-aware card</p>
                  <p className="text-[11px] text-zinc-500">City-level devotional card with zero GPS tracking.</p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={overview.settings.prayer_aware ? 'primary' : 'secondary'}
                  onClick={() => void patchSetting({ prayer_aware: !overview.settings.prayer_aware })}
                >
                  {overview.settings.prayer_aware ? 'On' : 'Off'}
                </Button>
              </div>

              <div className="flex items-center justify-between gap-4 pt-2 border-t border-zinc-800/80">
                <div>
                  <p className="font-medium text-zinc-200">Keep raw wellbeing answers</p>
                  <p className="text-[11px] text-zinc-500">Off by default — only score/band summaries are kept.</p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={overview.settings.keep_raw_answers ? 'primary' : 'secondary'}
                  onClick={() => void patchSetting({ keep_raw_answers: !overview.settings.keep_raw_answers })}
                >
                  {overview.settings.keep_raw_answers ? 'On' : 'Off'}
                </Button>
              </div>

              <div className="flex items-center justify-between gap-4 pt-2 border-t border-zinc-800/80">
                <div>
                  <p className="font-medium text-zinc-200">Bias mix calmer after heavy check-ins</p>
                  <p className="text-[11px] text-zinc-500">Uses your wellbeing band to nudge Home music calmer.</p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={overview.settings.use_for_calmer_music ? 'primary' : 'secondary'}
                  onClick={() => void patchSetting({ use_for_calmer_music: !overview.settings.use_for_calmer_music })}
                >
                  {overview.settings.use_for_calmer_music ? 'On' : 'Off'}
                </Button>
              </div>

              {!overview.is_under_18 && (
                <>
                  <div className="flex items-center justify-between gap-4 pt-2 border-t border-zinc-800/80">
                    <div>
                      <p className="font-medium text-zinc-200">Relationship status personalisation</p>
                      <p className="text-[11px] text-zinc-500">Optional gentle mood weightings (never shown publicly).</p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant={overview.settings.personalise_with_status ? 'primary' : 'secondary'}
                      onClick={() =>
                        void patchSetting({ personalise_with_status: !overview.settings.personalise_with_status })
                      }
                    >
                      {overview.settings.personalise_with_status ? 'On' : 'Off'}
                    </Button>
                  </div>

                  <div className="flex items-center justify-between gap-4 pt-2 border-t border-zinc-800/80">
                    <div>
                      <p className="font-medium text-zinc-200">Profile visibility</p>
                      <p className="text-[11px] text-zinc-500">Choose whether only accepted friends can see your handle.</p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        void patchSetting({
                          profile_visibility:
                            overview.settings.profile_visibility === 'public' ? 'friends_only' : 'public',
                        })
                      }
                    >
                      {overview.settings.profile_visibility === 'public' ? 'Public' : 'Friends only'}
                    </Button>
                  </div>
                </>
              )}
            </div>
          </GlassCard>

          {/* Inferred Styles & Context Rules */}
          <GlassCard className="p-5 space-y-4">
            <h2 className="text-sm font-semibold text-white">Inferred Traits &amp; Listening Styles</h2>
            {overview.inferred.styles.length === 0 ? (
              <p className="text-xs text-zinc-400">No inferred listening styles stored yet.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {overview.inferred.styles.map((st) => (
                  <div
                    key={st.style_key}
                    className="inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/60 px-3 py-1.5 text-xs"
                  >
                    <span className={st.hidden ? 'line-through text-zinc-500' : 'text-zinc-200'}>
                      {st.style_key.replace(/_/g, ' ')}
                    </span>
                    <button
                      type="button"
                      onClick={() => void toggleStyleHidden(st.style_key, !st.hidden)}
                      className="text-teal-300 hover:text-teal-200"
                      title={st.hidden ? 'Restore style' : 'Hide style'}
                    >
                      {st.hidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>

          {/* Danger Zone: Delete Account */}
          <GlassCard className="p-5 border-rose-500/30 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-rose-200 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" /> Delete my account
              </h2>
              <p className="text-xs text-zinc-400">
                Permanently erases your profile, playlists, history, journal, conversations, and wellbeing records.
              </p>
            </div>
            <Button type="button" variant="danger" size="sm" onClick={() => setDeleteOpen(true)}>
              <Trash2 className="w-3.5 h-3.5" /> Delete account
            </Button>
          </GlassCard>
        </>
      )}

      {deleteOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm account deletion"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setDeleteOpen(false)}
        >
          <GlassCard className="w-full max-w-md p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-white">Delete your MoodTide account?</h3>
            <p className="text-xs text-zinc-300">
              Enter your current password to permanently cascade-delete all data associated with your account.
            </p>
            <form onSubmit={handleDeleteAccount} className="space-y-3">
              <input
                type="password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                placeholder="Your password"
                aria-label="Password to confirm deletion"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-rose-400"
              />
              <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={() => setDeleteOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" variant="danger" disabled={!deletePassword || deletingAcct}>
                  {deletingAcct ? 'Deleting…' : 'Permanently delete'}
                </Button>
              </div>
            </form>
          </GlassCard>
        </div>
      )}
    </div>
  );
};
