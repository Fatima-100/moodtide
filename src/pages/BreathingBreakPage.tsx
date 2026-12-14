import React, { useEffect, useState } from 'react';
import { ArrowLeft, HeartHandshake, Music2, Pause, Play, RotateCcw, Wind } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { catalogApi } from '../lib/api';
import { COPY } from '../copy';
import { formatCountdown } from '../lib/timers';
import { Button, GlassCard } from '../components/ui';
import { tapHaptic } from '../lib/haptics';

const SESSION_DURATION_SEC = 120; // 2 minutes (7.5 × 16s cycles)
const CYCLE_SECONDS = 16;

interface BreathingBreakPageProps {
  onBack: () => void;
  onOpenSafety?: () => void;
}

export const BreathingBreakPage: React.FC<BreathingBreakPageProps> = ({ onBack, onOpenSafety }) => {
  const { playSong, pauseSong, isPlaying, currentSong, addToast } = useApp();

  const [running, setRunning] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(SESSION_DURATION_SEC);
  const [loadingAudio, setLoadingAudio] = useState(false);

  useEffect(() => {
    if (!running) return;
    if (secondsLeft <= 0) {
      setRunning(false);
      tapHaptic(20);
      addToast({ type: 'success', title: 'Breathing complete', message: COPY.breathing.completed });
      return;
    }
    const id = window.setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [running, secondsLeft, addToast]);

  const elapsed = SESSION_DURATION_SEC - secondsLeft;
  const cyclePos = elapsed % CYCLE_SECONDS;
  const phaseIndex = Math.min(3, Math.floor(cyclePos / 4));
  const phase = COPY.breathing.phases[phaseIndex];
  const phaseSecRemaining = 4 - (cyclePos % 4);

  const scaleClass = !running
    ? 'scale-100'
    : phase.key === 'inhale' || phase.key === 'hold'
      ? 'scale-125'
      : 'scale-90';

  const handlePlayCalmAudio = async () => {
    setLoadingAudio(true);
    try {
      const tracks = await catalogApi.songs({ source: 'jamendo', limit: 6 });
      const calmPick =
        tracks.find((s) => (s.energy ?? 0.5) <= 0.45) || tracks[0];
      if (calmPick) {
        playSong(calmPick, 'breathing', null);
      } else {
        addToast({ type: 'info', title: 'Calm audio', message: 'No calm Jamendo track available right now.' });
      }
    } catch {
      addToast({ type: 'info', title: 'Offline', message: 'Enjoy the silent breathing timer.' });
    } finally {
      setLoadingAudio(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-6 pb-32">
      <div className="flex items-center justify-between gap-3">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="w-4 h-4 me-1.5 rtl-flip" />
          Back
        </Button>

        <div className="flex items-center gap-2">
          {onOpenSafety && (
            <Button variant="ghost" size="sm" onClick={onOpenSafety}>
              <HeartHandshake className="w-4 h-4 me-1.5 text-teal-400" />
              I need help now
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            disabled={loadingAudio}
            onClick={() => {
              if (isPlaying && currentSong) pauseSong();
              else void handlePlayCalmAudio();
            }}
          >
            <Music2 className="w-4 h-4 me-1.5 text-teal-400" />
            {isPlaying && currentSong ? 'Pause calm music' : 'Play calm music'}
          </Button>
        </div>
      </div>

      <GlassCard glow className="p-6 sm:p-10 text-center space-y-8">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-teal-500/30 bg-teal-500/10 px-3 py-1 text-xs font-medium text-teal-300">
            <Wind className="w-3.5 h-3.5" />
            <span>4-4-4-4 Box Breathing</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white">{COPY.breathing.title}</h1>
          <p className="text-xs sm:text-sm text-zinc-400 max-w-md mx-auto">{COPY.breathing.subtitle}</p>
        </div>

        {/* Breathing circle (reduced motion keeps subtle static ring) */}
        <div className="py-4 flex flex-col items-center justify-center gap-5">
          <div className="relative w-48 h-48 flex items-center justify-center">
            <div
              className={`absolute inset-0 rounded-full bg-teal-400/15 border border-teal-400/40 transition-transform duration-1000 ease-in-out motion-reduce:transition-none motion-reduce:scale-100 ${scaleClass}`}
            />
            <div className="relative w-32 h-32 rounded-full bg-zinc-950/90 border border-teal-400/60 flex flex-col items-center justify-center shadow-xl">
              <span className="text-2xl font-mono font-bold text-white tabular-nums">
                {formatCountdown(secondsLeft)}
              </span>
              <span className="text-[11px] font-mono text-teal-300 mt-1">
                {running ? `${phaseSecRemaining}s` : 'Ready'}
              </span>
            </div>
          </div>

          <p className="text-lg font-semibold text-teal-200 min-h-[1.75rem]" aria-live="polite">
            {secondsLeft <= 0 ? COPY.breathing.completed : running ? phase.label : 'Tap Start whenever you feel ready'}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button
            variant="primary"
            onClick={() => {
              tapHaptic();
              if (secondsLeft <= 0) setSecondsLeft(SESSION_DURATION_SEC);
              setRunning((r) => !r);
            }}
          >
            {running ? (
              <>
                <Pause className="w-4 h-4 me-1.5" /> Pause
              </>
            ) : (
              <>
                <Play className="w-4 h-4 me-1.5 fill-current" /> {secondsLeft < SESSION_DURATION_SEC && secondsLeft > 0 ? 'Resume' : 'Start 2 min'}
              </>
            )}
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setRunning(false);
              setSecondsLeft(SESSION_DURATION_SEC);
            }}
          >
            <RotateCcw className="w-4 h-4 me-1.5" /> Reset
          </Button>
        </div>
      </GlassCard>
    </div>
  );
};
