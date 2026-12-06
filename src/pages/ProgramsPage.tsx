import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Circle, Crown, Lock, Sparkles, Wind } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { programsApi, type GoalProgram } from '../lib/api';
import { isLimitReachedError } from '../lib/planLimits';
import { Badge, Button, EmptyState, GlassCard, SkeletonCard } from '../components/ui';
import { COPY } from '../copy';

interface ProgramsPageProps {
  onNavigateTab: (tab: string) => void;
}

function ProgressRing({ completed, total }: { completed: number; total: number }) {
  const size = 44;
  const r = 17;
  const circ = 2 * Math.PI * r;
  const pct = total > 0 ? Math.min(1, completed / total) : 0;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(63,63,70,0.6)" strokeWidth={4} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="#2dd4bf"
        strokeWidth={4}
        strokeLinecap="round"
        strokeDasharray={circ}
        strokeDashoffset={circ * (1 - pct)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text
        x="50%"
        y="50%"
        dominantBaseline="central"
        textAnchor="middle"
        className="fill-zinc-100 text-[10px] font-bold"
      >
        {completed}/{total}
      </text>
    </svg>
  );
}

export const ProgramsPage: React.FC<ProgramsPageProps> = ({ onNavigateTab }) => {
  const { isAuthenticated, addToast } = useApp();
  const [programs, setPrograms] = useState<GoalProgram[]>([]);
  const [hasPremium, setHasPremium] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isAuthenticated) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await programsApi.list();
      setPrograms(Array.isArray(res?.programs) ? res.programs : []);
      setHasPremium(Boolean(res?.has_premium));
    } catch {
      addToast({ type: 'error', title: 'Could not load programs', message: COPY.errors.friendlyLoad });
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, addToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleEnroll = async (program: GoalProgram) => {
    setBusyKey(program.program_id);
    try {
      await programsApi.enroll(program.program_id);
      addToast({ type: 'success', title: 'Program started', message: `${program.title} Day 1 is ready.` });
      await load();
    } catch (e: any) {
      if (!isLimitReachedError(e)) {
        addToast({ type: 'error', title: 'Could not enroll', message: e?.message || COPY.errors.friendlySave });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleCompleteDay = async (program: GoalProgram, day: number) => {
    const key = `${program.program_id}:${day}`;
    setBusyKey(key);
    try {
      const res = await programsApi.completeDay(program.program_id, day);
      addToast({
        type: 'success',
        title: res.finished ? 'Program completed!' : `Day ${day} complete`,
        message: res.finished
          ? `Wonderful work finishing ${program.title}.`
          : `Nice step — Day ${Math.min(program.days_count, day + 1)} is unlocked.`,
      });
      await load();
    } catch (e: any) {
      if (!isLimitReachedError(e)) {
        addToast({ type: 'error', title: 'Could not complete day', message: e?.message || COPY.errors.friendlySave });
      }
    } finally {
      setBusyKey(null);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12">
        <EmptyState
          icon={Sparkles}
          title="Sign in to explore 7-Day Goal Programs"
          body="Guided audio & mindfulness tracks for calm, focus, and sleep."
        />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6 pb-28">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">7-Day Goal Programs</h1>
          <p className="text-xs text-zinc-400 mt-1">
            Short, guided 7-day listening &amp; breathing rhythms. 7-Day Calm includes Day 1 free preview.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={() => onNavigateTab('breathing')}>
            <Wind className="w-3.5 h-3.5 text-teal-400" /> Breathing Break
          </Button>
          {!hasPremium && (
            <Button type="button" size="sm" onClick={() => onNavigateTab('pricing')}>
              <Crown className="w-3.5 h-3.5" /> See Premium
            </Button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="space-y-4">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : programs.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title="No goal programs available right now"
          body="Check back shortly or start a 2-minute Breathing Break."
        />
      ) : (
        <div className="space-y-5">
          {programs.map((prog) => {
            const doneCount = prog.completed_days?.length || 0;
            return (
              <GlassCard key={prog.program_id} className="p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-white">{prog.title}</h2>
                      {prog.free_preview_days > 0 ? (
                        <Badge tone="teal">Day 1 free preview</Badge>
                      ) : prog.is_premium && !hasPremium ? (
                        <Badge tone="amber" className="inline-flex items-center gap-1">
                          <Lock className="w-3 h-3" /> Premium
                        </Badge>
                      ) : null}
                      {prog.completed_at && <Badge tone="teal">Completed</Badge>}
                    </div>
                    <p className="text-xs text-zinc-300 leading-relaxed">{prog.description}</p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <ProgressRing completed={doneCount} total={prog.days_count} />
                    {!prog.enrolled && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busyKey === prog.program_id}
                        onClick={() => void handleEnroll(prog)}
                      >
                        {busyKey === prog.program_id ? 'Starting…' : 'Start program'}
                      </Button>
                    )}
                  </div>
                </div>

                {/* Schedule days */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-2 border-t border-zinc-800/80">
                  {(prog.schedule || []).map((step) => {
                    const isDone = (prog.completed_days || []).includes(step.day);
                    const locked = prog.is_premium && !hasPremium && step.day > prog.free_preview_days;
                    const busy = busyKey === `${prog.program_id}:${step.day}`;
                    return (
                      <div
                        key={step.day}
                        className={`rounded-xl border p-3 flex flex-col justify-between gap-2.5 ${
                          isDone
                            ? 'border-teal-400/40 bg-teal-500/10'
                            : 'border-zinc-800 bg-zinc-950/60'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono text-teal-300 font-semibold">Day {step.day}</span>
                            {isDone ? (
                              <CheckCircle2 className="w-4 h-4 text-teal-400" />
                            ) : locked ? (
                              <Lock className="w-3.5 h-3.5 text-amber-400" />
                            ) : (
                              <Circle className="w-3.5 h-3.5 text-zinc-600" />
                            )}
                          </div>
                          <p className="text-xs font-semibold text-white">{step.title}</p>
                          <p className="text-[11px] text-zinc-400">{step.activity}</p>
                        </div>

                        {prog.enrolled && !isDone && (
                          <Button
                            type="button"
                            size="sm"
                            variant={locked ? 'secondary' : 'primary'}
                            disabled={busy}
                            onClick={() => void handleCompleteDay(prog, step.day)}
                          >
                            {busy ? 'Saving…' : locked ? 'Unlock Day' : `Complete Day ${step.day}`}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}
    </div>
  );
};
