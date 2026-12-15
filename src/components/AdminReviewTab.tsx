import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  EyeOff,
  Flag,
  Headphones,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Upload,
  XCircle,
} from 'lucide-react';
import { adminApi, AdminReportRow, AdminSocialReportRow, AdminUploadRow } from '../lib/adminApi';
import { catalogApi } from '../lib/api';
import { formatBytes } from '../lib/creator';
import { Badge, Button, Skeleton } from './ui';
import { useApp } from '../context/AppContext';

const UNDO_WINDOW_MS = 5000;

interface PendingAction {
  key: string;
  label: string;
  expiresAt: number;
  timerId: ReturnType<typeof setTimeout>;
  execute: () => Promise<void>;
  revert: () => void;
}

export const AdminReviewTab: React.FC = () => {
  const { addToast } = useApp();

  const [uploadStatus, setUploadStatus] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [reportStatus, setReportStatus] = useState<'open' | 'resolved' | 'dismissed' | 'all'>('open');

  const [uploads, setUploads] = useState<AdminUploadRow[]>([]);
  const [uploadsTotal, setUploadsTotal] = useState(0);
  const [reports, setReports] = useState<AdminReportRow[]>([]);
  const [reportsTotal, setReportsTotal] = useState(0);
  const [socialReports, setSocialReports] = useState<AdminSocialReportRow[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Reason prompt states
  const [rejectTargetId, setRejectTargetId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [takedownTargetId, setTakedownTargetId] = useState<string | null>(null);
  const [takedownReason, setTakedownReason] = useState('');

  // Audio preview state per report/song
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);

  // 5-second undo queue
  const [pendingActions, setPendingActions] = useState<PendingAction[]>([]);
  const [, setTick] = useState(0);
  const pendingRef = useRef<PendingAction[]>([]);
  pendingRef.current = pendingActions;

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [upRes, repRes, socRes] = await Promise.all([
        adminApi.uploads(uploadStatus, 50, 0),
        adminApi.reports(reportStatus, 50, 0),
        adminApi.socialReports(reportStatus).catch(() => ({ total: 0, reports: [] })),
      ]);
      setUploads(upRes.uploads || []);
      setUploadsTotal(upRes.total || 0);
      setReports(repRes.reports || []);
      setReportsTotal(repRes.total || 0);
      setSocialReports(socRes.reports || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load moderation queue.');
    } finally {
      setLoading(false);
    }
  }, [uploadStatus, reportStatus]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Countdown UI refresh while any undoable action is active
  useEffect(() => {
    if (pendingActions.length === 0) return;
    const iv = setInterval(() => setTick((t) => t + 1), 250);
    return () => clearInterval(iv);
  }, [pendingActions.length]);

  // Flush queued actions cleanly if the admin switches tabs before 5s elapses
  useEffect(() => {
    return () => {
      for (const act of pendingRef.current) {
        clearTimeout(act.timerId);
        act.execute().catch(() => {});
      }
    };
  }, []);

  const scheduleAction = (opts: {
    key: string;
    label: string;
    applyOptimistic: () => void;
    revert: () => void;
    execute: () => Promise<void>;
  }) => {
    opts.applyOptimistic();
    const timerId = setTimeout(async () => {
      setPendingActions((prev) => prev.filter((a) => a.key !== opts.key));
      try {
        await opts.execute();
      } catch (err: any) {
        opts.revert();
        addToast({
          type: 'error',
          title: 'Action failed',
          message: err?.message || 'Could not complete moderation action.',
        });
      }
    }, UNDO_WINDOW_MS);

    const action: PendingAction = {
      key: opts.key,
      label: opts.label,
      expiresAt: Date.now() + UNDO_WINDOW_MS,
      timerId,
      execute: opts.execute,
      revert: opts.revert,
    };
    setPendingActions((prev) => [...prev.filter((a) => a.key !== opts.key), action]);
  };

  const handleUndo = (key: string) => {
    const found = pendingRef.current.find((a) => a.key === key);
    if (!found) return;
    clearTimeout(found.timerId);
    setPendingActions((prev) => prev.filter((a) => a.key !== key));
    found.revert();
    addToast({ type: 'info', title: 'Undone', message: `Cancelled: ${found.label}` });
  };

  const handleApproveUpload = (up: AdminUploadRow) => {
    const prevUploads = uploads;
    scheduleAction({
      key: `upload-${up.upload_id}`,
      label: `Approved "${up.title}"`,
      applyOptimistic: () => setUploads((list) => list.filter((item) => item.upload_id !== up.upload_id)),
      revert: () => setUploads(prevUploads),
      execute: async () => {
        await adminApi.moderateUpload(up.upload_id, { status: 'approved' });
        addToast({ type: 'success', title: 'Track approved', message: `"${up.title}" is now live.` });
      },
    });
  };

  const handleRejectSubmit = (up: AdminUploadRow) => {
    const reason = rejectReason.trim();
    if (reason.length < 2) {
      addToast({ type: 'error', title: 'Reason required', message: 'Please enter a rejection reason.' });
      return;
    }
    const prevUploads = uploads;
    setRejectTargetId(null);
    setRejectReason('');
    scheduleAction({
      key: `upload-${up.upload_id}`,
      label: `Rejected "${up.title}"`,
      applyOptimistic: () => setUploads((list) => list.filter((item) => item.upload_id !== up.upload_id)),
      revert: () => setUploads(prevUploads),
      execute: async () => {
        await adminApi.moderateUpload(up.upload_id, { status: 'rejected', reason });
        addToast({ type: 'info', title: 'Upload rejected', message: `"${up.title}" rejected.` });
      },
    });
  };

  const handleModerateReport = (rep: AdminReportRow, status: 'resolved' | 'dismissed') => {
    const prevReports = reports;
    scheduleAction({
      key: `report-${rep.report_id}`,
      label: `${status === 'resolved' ? 'Resolved' : 'Dismissed'} report on "${rep.song_title}"`,
      applyOptimistic: () => setReports((list) => list.filter((item) => item.report_id !== rep.report_id)),
      revert: () => setReports(prevReports),
      execute: async () => {
        await adminApi.moderateReport(rep.report_id, status);
        addToast({ type: 'success', title: `Report ${status}`, message: rep.song_title });
      },
    });
  };

  const handleTakedownSubmit = (rep: AdminReportRow) => {
    const reason = takedownReason.trim();
    if (reason.length < 2) {
      addToast({ type: 'error', title: 'Reason required', message: 'Please enter a takedown reason.' });
      return;
    }
    const prevReports = reports;
    setTakedownTargetId(null);
    setTakedownReason('');
    scheduleAction({
      key: `takedown-${rep.report_id}`,
      label: `Taken down "${rep.song_title}"`,
      applyOptimistic: () =>
        setReports((list) =>
          list.map((item) =>
            item.song_id === rep.song_id ? { ...item, song_active: false } : item
          )
        ),
      revert: () => setReports(prevReports),
      execute: async () => {
        await adminApi.takedownSong(rep.song_id, reason);
        await adminApi.moderateReport(rep.report_id, 'resolved');
        addToast({ type: 'info', title: 'Track taken down', message: `"${rep.song_title}" disabled.` });
        await loadAll();
      },
    });
  };

  const handlePreviewSong = async (songId: string) => {
    if (previewUrls[songId]) return;
    setPreviewLoadingId(songId);
    try {
      const res = await catalogApi.stream(songId);
      setPreviewUrls((prev) => ({ ...prev, [songId]: res.stream_url }));
    } catch (err: any) {
      addToast({ type: 'error', title: 'Preview unavailable', message: err?.message || 'No stream URL returned.' });
    } finally {
      setPreviewLoadingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-teal-400" />
            Moderation &amp; Review Queue
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Review creator uploads and user-reported tracks. Actions include a 5-second undo window before saving.
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={loadAll} disabled={loading}>
          <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {/* 5-second Undo Banner */}
      {pendingActions.length > 0 && (
        <div className="space-y-2" role="status" aria-live="polite">
          {pendingActions.map((act) => {
            const secs = Math.max(1, Math.ceil((act.expiresAt - Date.now()) / 1000));
            return (
              <div
                key={act.key}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-950/50 px-4 py-2.5 text-xs text-amber-100"
              >
                <span>
                  {act.label} · committing in <strong className="font-mono">{secs}s</strong>
                </span>
                <Button size="sm" variant="secondary" onClick={() => handleUndo(act.key)}>
                  <RotateCcw className="w-3.5 h-3.5 mr-1" /> Undo
                </Button>
              </div>
            );
          })}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-3 text-sm text-rose-200 flex items-center justify-between gap-3">
          <span>{error}</span>
          <Button size="sm" variant="secondary" onClick={loadAll}>Retry</Button>
        </div>
      )}

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-44 rounded-xl" />
          <Skeleton className="h-44 rounded-xl" />
        </div>
      ) : (
        <div className="space-y-8">
          {/* Creator Uploads Section */}
          <section className="space-y-3" aria-label="Creator uploads queue">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Upload className="w-4 h-4 text-teal-400" />
                <h3 className="text-sm font-semibold text-white">Creator uploads</h3>
                <Badge tone="neutral">{uploadsTotal}</Badge>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(['pending', 'approved', 'rejected', 'all'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setUploadStatus(st)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium capitalize transition ${
                      uploadStatus === st
                        ? 'bg-teal-500 text-zinc-950'
                        : 'bg-zinc-900 border border-zinc-800 text-zinc-300 hover:bg-zinc-800'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {uploads.length === 0 ? (
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/40 p-5 text-sm text-zinc-400">
                No {uploadStatus === 'all' ? '' : uploadStatus} creator uploads in queue.
              </div>
            ) : (
              <div className="space-y-3">
                {uploads.map((up) => (
                  <div
                    key={up.upload_id}
                    className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-white" dir="auto">{up.title}</span>
                          <Badge tone={up.status === 'approved' ? 'teal' : up.status === 'rejected' ? 'rose' : 'amber'}>
                            {up.status}
                          </Badge>
                          <Badge tone="neutral">{up.license}</Badge>
                        </div>
                        <p className="text-xs text-zinc-400">
                          Creator: <span className="text-zinc-200" dir="auto">{up.creator_name}</span> ·{' '}
                          {up.genre} · {up.content_type} · {formatBytes(up.size_bytes)}
                        </p>
                      </div>

                      {up.status === 'pending' && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => handleApproveUpload(up)}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => {
                              setRejectTargetId(up.upload_id);
                              setRejectReason('');
                            }}
                          >
                            <XCircle className="w-3.5 h-3.5 mr-1" /> Reject
                          </Button>
                        </div>
                      )}
                    </div>

                    <div className="rounded-lg border border-zinc-800/80 bg-zinc-900/50 p-3 text-xs text-zinc-300 space-y-1">
                      <p className="font-semibold text-zinc-200">
                        Signed rights consent ({new Date(up.consent_at).toLocaleString()}):
                      </p>
                      <p className="text-zinc-400">{up.consent_text}</p>
                    </div>

                    {up.rejection_reason && (
                      <p className="text-xs text-rose-300" dir="auto">
                        Rejection reason: {up.rejection_reason}
                      </p>
                    )}

                    {rejectTargetId === up.upload_id && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-1">
                        <input
                          type="text"
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="Required reason shown to creator..."
                          aria-label="Rejection reason"
                          className="flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-rose-500"
                        />
                        <div className="flex gap-2">
                          <Button size="sm" variant="danger" onClick={() => handleRejectSubmit(up)}>
                            Confirm reject
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setRejectTargetId(null)}>
                            Cancel
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Reported Tracks Section */}
          <section className="space-y-3" aria-label="Reported tracks queue">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Flag className="w-4 h-4 text-rose-400" />
                <h3 className="text-sm font-semibold text-white">Reported tracks</h3>
                <Badge tone="neutral">{reportsTotal}</Badge>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(['open', 'resolved', 'dismissed', 'all'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setReportStatus(st)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium capitalize transition ${
                      reportStatus === st
                        ? 'bg-teal-500 text-zinc-950'
                        : 'bg-zinc-900 border border-zinc-800 text-zinc-300 hover:bg-zinc-800'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {reports.length === 0 ? (
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/40 p-5 text-sm text-zinc-400">
                No {reportStatus === 'all' ? '' : reportStatus} track reports in queue.
              </div>
            ) : (
              <div className="space-y-3">
                {reports.map((rep) => {
                  const previewUrl = previewUrls[rep.song_id];
                  return (
                    <div
                      key={rep.report_id}
                      className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-white" dir="auto">{rep.song_title}</span>
                            <Badge tone={rep.song_active ? 'teal' : 'rose'}>
                              {rep.song_active ? 'Active' : 'Taken down'}
                            </Badge>
                            <Badge tone="amber">{rep.reason}</Badge>
                          </div>
                          <p className="text-xs text-zinc-400">
                            Artist: <span className="text-zinc-200" dir="auto">{rep.artist}</span> ·{' '}
                            Source: {rep.song_source} · Reported by @{rep.reporter_username}
                          </p>
                          {rep.note && (
                            <p className="text-xs text-zinc-300 italic" dir="auto">
                              &ldquo;{rep.note}&rdquo;
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {rep.song_active && !previewUrl && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handlePreviewSong(rep.song_id)}
                              disabled={previewLoadingId === rep.song_id}
                            >
                              {previewLoadingId === rep.song_id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />
                              ) : (
                                <Headphones className="w-3.5 h-3.5 mr-1" />
                              )}
                              Preview
                            </Button>
                          )}
                          {rep.status === 'open' && (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => handleModerateReport(rep, 'resolved')}
                              >
                                Resolve
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleModerateReport(rep, 'dismissed')}
                              >
                                Dismiss
                              </Button>
                              {rep.song_active && (
                                <Button
                                  size="sm"
                                  variant="danger"
                                  onClick={() => {
                                    setTakedownTargetId(rep.report_id);
                                    setTakedownReason(rep.reason);
                                  }}
                                >
                                  <EyeOff className="w-3.5 h-3.5 mr-1" /> Take down
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      {previewUrl && (
                        <audio controls preload="none" src={previewUrl} className="w-full h-9" />
                      )}

                      {takedownTargetId === rep.report_id && (
                        <div className="flex flex-col sm:flex-row gap-2 pt-1">
                          <input
                            type="text"
                            value={takedownReason}
                            onChange={(e) => setTakedownReason(e.target.value)}
                            placeholder="Required reason logged for takedown..."
                            aria-label="Takedown reason"
                            className="flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-rose-500"
                          />
                          <div className="flex gap-2">
                            <Button size="sm" variant="danger" onClick={() => handleTakedownSubmit(rep)}>
                              Confirm takedown
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setTakedownTargetId(null)}>
                              Cancel
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* F05: Social & Playlist Reports Queue (with restore/unhide) */}
          <section aria-labelledby="social-reports-heading" className="space-y-3 pt-2 border-t border-zinc-800/80">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-teal-400" />
              <h3 id="social-reports-heading" className="text-sm font-semibold text-white">
                Social &amp; Playlist Reports
              </h3>
              <Badge tone="neutral">{socialReports.length}</Badge>
            </div>

            {socialReports.length === 0 ? (
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 text-xs text-zinc-400">
                No {reportStatus === 'all' ? '' : `${reportStatus} `}social or playlist reports.
              </div>
            ) : (
              <div className="space-y-2.5">
                {socialReports.map((sr) => (
                  <div
                    key={sr.report_id}
                    className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-white truncate">
                          {sr.playlist_name || `${sr.target_type}: ${sr.target_id}`}
                        </span>
                        <Badge tone={sr.status === 'open' ? 'amber' : 'neutral'}>{sr.status}</Badge>
                        {sr.playlist_is_hidden && <Badge tone="rose">Hidden</Badge>}
                      </div>
                      <p className="text-xs text-zinc-400">
                        Reason: <span className="text-zinc-200">{sr.reason}</span> · Reporter @{sr.reporter_username}
                        {sr.note ? ` · "${sr.note}"` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 shrink-0">
                      {(sr.status === 'open' || sr.playlist_is_hidden) && (
                        <>
                          {sr.playlist_is_hidden && (
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={async () => {
                                await adminApi.moderateSocialReport(sr.report_id, {
                                  status: 'dismissed',
                                  unhide_playlist: true,
                                });
                                addToast({ type: 'success', title: 'Playlist restored', message: 'Hidden flag cleared.' });
                                void loadAll();
                              }}
                            >
                              Dismiss &amp; Unhide
                            </Button>
                          )}
                          {sr.status === 'open' && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={async () => {
                                await adminApi.moderateSocialReport(sr.report_id, { status: 'resolved' });
                                addToast({ type: 'info', title: 'Report resolved', message: 'Social report marked as resolved.' });
                                void loadAll();
                              }}
                            >
                              Resolve
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
