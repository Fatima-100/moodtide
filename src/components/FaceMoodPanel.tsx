import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Check,
  HeartHandshake,
  Loader2,
  MessageCircleHeart,
  Mic,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { useCamera } from '../hooks/useCamera';
import {
  FACE_MOOD_DISCLAIMER,
  FACE_MOOD_PRIVACY_BULLETS_EN,
  FACE_MOOD_PRIVACY_BULLETS_UR,
  FACE_MOOD_SOURCE_BADGE,
  applyBaseline,
  blendshapesToMoodVector,
  computeBaseline,
  evaluateFaceFrames,
  isSustainedLowMood,
  simulateFaceMoodReading,
  type BlendshapeMap,
  type FaceMoodReading,
  type MoodVector4D,
} from '../lib/faceMood';
import { loadFaceLandmarker, type FaceLandmarkerHandle } from '../lib/faceLandmarker';
import { MOOD_META, type MoodType } from '../lib/mood';
import { profileApi } from '../lib/api';

export type FaceMoodPanelState = 'idle' | 'asking_permission' | 'reading' | 'result' | 'error';

export interface FaceMoodPanelProps {
  /** 'checkin' sends confirmed mood to POST /api/checkins (Home/Mood Quiz); 'room' fills guest vote (CR14). */
  mode?: 'checkin' | 'room';
  /** Controlled open flag for modal-style overlay. */
  open: boolean;
  onClose: () => void;
  /** Called with only mood label (5 values) and energy (0..100). Never receives media data. */
  onConfirm: (mood: MoodType, energy: number, simulated?: boolean) => Promise<void> | void;
  /** Optional fallback actions when camera/WebGL/model is unavailable (FM13). */
  onFallbackQuiz?: () => void;
  onFallbackVoice?: () => void;
  /** Optional gentle support path shown if reading stays low (FM14). */
  onOpenSupport?: () => void;
  /** Optional override for account eligibility check in tests or parent components (FM03). */
  under18?: boolean;
  noticeAccepted?: boolean;
  onNoticeAccepted?: () => void;
  /** Optional injected detector loader for deterministic unit/component tests (FM17). */
  loadDetector?: () => Promise<FaceLandmarkerHandle>;
}

const CALIBRATION_MS = 2000; // FM08: 2s neutral face calibration
const READING_MS = 3000; // FM07: ~3s blendshape average
const LIVE_DJ_INTERVAL_MS = 20000; // FM12: re-read every 20s
const LIVE_DJ_HOLD_MS = 10000; // FM12: new mood must hold 10s before suggesting
const LIVE_DJ_COOLDOWN_MS = 60000; // FM12: never switch more than once a minute

/**
 * FM09-FM14, FM21, CR14: On-device Face Mood DJ panel.
 * Strictly zero image/video data ever leaves the browser.
 */
export const FaceMoodPanel: React.FC<FaceMoodPanelProps> = ({
  mode = 'checkin',
  open,
  onClose,
  onConfirm,
  onFallbackQuiz,
  onFallbackVoice,
  onOpenSupport,
  under18 = false,
  noticeAccepted = false,
  onNoticeAccepted,
  loadDetector = loadFaceLandmarker,
}) => {
  const [phase, setPhase] = useState<FaceMoodPanelState>('asking_permission');
  const [subPhase, setSubPhase] = useState<'loading' | 'calibrating' | 'reading'>('loading');
  const [secondsLeft, setSecondsLeft] = useState(5);
  const [liveVector, setLiveVector] = useState<MoodVector4D>({
    pleasantness: 0.5,
    arousal: 0.3,
    stress: 0.2,
    social: 0.38,
  });
  const [faceDetected, setFaceDetected] = useState(false);
  const [reading, setReading] = useState<FaceMoodReading | null>(null);
  const [selectedMood, setSelectedMood] = useState<MoodType | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [recentMoods, setRecentMoods] = useState<MoodType[]>([]);
  const [showUrduNotice, setShowUrduNotice] = useState(false);

  // FM12: Optional Live DJ mode state
  const [liveDjEnabled, setLiveDjEnabled] = useState(false);
  const [liveDjSuggestion, setLiveDjSuggestion] = useState<{ mood: MoodType; energy: number } | null>(null);
  const lastLiveSwitchRef = useRef<number>(0);
  const candidateMoodRef = useRef<{ mood: MoodType; since: number } | null>(null);
  const liveDjTimerRef = useRef<number | null>(null);

  const rafTimerRef = useRef<number | null>(null);
  const detectorRef = useRef<FaceLandmarkerHandle | null>(null);
  const cancelledRef = useRef(false);

  const stopLoops = useCallback(() => {
    cancelledRef.current = true;
    if (rafTimerRef.current !== null) {
      window.clearTimeout(rafTimerRef.current);
      rafTimerRef.current = null;
    }
    if (liveDjTimerRef.current !== null) {
      window.clearInterval(liveDjTimerRef.current);
      liveDjTimerRef.current = null;
    }
  }, []);

  const camera = useCamera({
    onAutoStop: () => {
      stopLoops();
      setLiveDjEnabled(false);
      setPhase('asking_permission');
    },
  });

  const handleStopAndClose = useCallback(() => {
    stopLoops();
    setLiveDjEnabled(false);
    setLiveDjSuggestion(null);
    camera.stop();
    setPhase('asking_permission');
    setReading(null);
    setSelectedMood(null);
    setErrorMessage(null);
    onClose();
  }, [camera, onClose, stopLoops]);

  const handleStopReading = useCallback(() => {
    stopLoops();
    setLiveDjEnabled(false);
    setLiveDjSuggestion(null);
    camera.stop();
    setPhase('asking_permission');
  }, [camera, stopLoops]);

  // Reset when modal opens/closes
  useEffect(() => {
    if (!open) {
      stopLoops();
      setLiveDjEnabled(false);
      camera.stop();
      return;
    }
    setPhase('asking_permission');
    setReading(null);
    setSelectedMood(null);
    setErrorMessage(null);
    setLiveDjSuggestion(null);
    camera.clearError();
  }, [open]);

  // Cleanup on unmount
  useEffect(() => () => stopLoops(), [stopLoops]);

  const runCaptureCycle = useCallback(
    async (keepCameraForLiveDj = false): Promise<FaceMoodReading | null> => {
      cancelledRef.current = false;
      setErrorMessage(null);
      setPhase('reading');
      setSubPhase('loading');
      setSecondsLeft(Math.ceil((CALIBRATION_MS + READING_MS) / 1000));
      setFaceDetected(false);

      const stream = camera.active ? camera.stream : await camera.start();
      if (!stream || cancelledRef.current) {
        if (!cancelledRef.current) {
          setErrorMessage(
            camera.error ||
              'Camera could not be opened. Check permissions or use Mood Quiz / Voice Check-in instead.',
          );
          setPhase('error');
        }
        return null;
      }

      let detector = detectorRef.current;
      if (!detector) {
        try {
          detector = await loadDetector();
          detectorRef.current = detector;
        } catch {
          camera.stop();
          setErrorMessage(
            'Could not load the on-device expression model (WebGL/WASM unavailable). Try Mood Quiz, Voice Check-in, or Demo mode.',
          );
          setPhase('error');
          return null;
        }
      }

      if (cancelledRef.current) {
        camera.stop();
        return null;
      }

      const intervalMs = Math.max(50, Math.round(1000 / camera.targetFps));
      const calibrationFrames: Array<BlendshapeMap | null> = [];
      const readingFrames: Array<BlendshapeMap | null> = [];
      const startTs = performance.now();
      let baseline: MoodVector4D | null = null;
      setSubPhase('calibrating');

      return new Promise<FaceMoodReading | null>((resolve) => {
        const tick = () => {
          if (cancelledRef.current) {
            resolve(null);
            return;
          }
          const now = performance.now();
          const elapsed = now - startTs;
          const totalMs = CALIBRATION_MS + READING_MS;
          setSecondsLeft(Math.max(0, Math.ceil((totalMs - elapsed) / 1000)));

          const video = camera.videoRef.current;
          let shapes: BlendshapeMap | null = null;
          if (video && detector) {
            try {
              shapes = detector.detectVideoFrame(video, now);
            } catch {
              shapes = null;
            }
          }

          setFaceDetected(Boolean(shapes));
          if (shapes) {
            const raw = blendshapesToMoodVector(shapes);
            setLiveVector(baseline ? applyBaseline(raw, baseline) : raw);
          }

          if (elapsed < CALIBRATION_MS) {
            calibrationFrames.push(shapes);
          } else {
            if (!baseline && calibrationFrames.length > 0) {
              baseline = computeBaseline(calibrationFrames);
            }
            setSubPhase('reading');
            readingFrames.push(shapes);
          }

          if (elapsed >= totalMs) {
            const evaluated = evaluateFaceFrames(readingFrames, baseline);
            if (!keepCameraForLiveDj) {
              camera.stop();
            }
            if (!evaluated) {
              setErrorMessage(
                'No face was clearly visible during the scan. Move into brighter light and try again, or pick a mood below.',
              );
              setPhase('error');
              resolve(null);
              return;
            }
            setReading(evaluated);
            setSelectedMood(evaluated.mood);
            setRecentMoods((prev) => [...prev.slice(-3), evaluated.mood]);
            setPhase('result');
            resolve(evaluated);
            return;
          }

          rafTimerRef.current = window.setTimeout(tick, intervalMs);
        };

        rafTimerRef.current = window.setTimeout(tick, intervalMs);
      });
    },
    [camera, loadDetector],
  );

  const handleStartWithConsent = async () => {
    if (mode === 'checkin' && under18) {
      setErrorMessage('Face Mood DJ is turned off for under-18 accounts.');
      setPhase('error');
      return;
    }
    if (mode === 'checkin' && !noticeAccepted) {
      try {
        await profileApi.update({ camera_mood_notice_accepted: true } as any);
        onNoticeAccepted?.();
      } catch {
        // Proceed with local reading; backend will still enforce notice_accepted on POST /api/checkins
      }
    }
    await runCaptureCycle(false);
  };

  // Surface hook error when camera.start() sets errorCode asynchronously
  useEffect(() => {
    if (camera.error && (phase === 'reading' || phase === 'error')) {
      stopLoops();
      setErrorMessage(camera.error);
      setPhase('error');
    }
  }, [camera.error, phase, stopLoops]);

  // FM12: Live DJ periodic re-read loop (every 20s, 10s hold, 60s cooldown)
  useEffect(() => {
    if (!liveDjEnabled || mode !== 'checkin' || !open) {
      if (liveDjTimerRef.current !== null) {
        window.clearInterval(liveDjTimerRef.current);
        liveDjTimerRef.current = null;
      }
      return;
    }
    liveDjTimerRef.current = window.setInterval(async () => {
      const next = await runCaptureCycle(true);
      if (!next) return;
      const now = Date.now();
      const activeMood = selectedMood || reading?.mood;
      if (next.mood === activeMood) {
        candidateMoodRef.current = null;
        return;
      }
      if (!candidateMoodRef.current || candidateMoodRef.current.mood !== next.mood) {
        candidateMoodRef.current = { mood: next.mood, since: now };
        return;
      }
      const heldLongEnough = now - candidateMoodRef.current.since >= LIVE_DJ_HOLD_MS;
      const cooldownClear = now - lastLiveSwitchRef.current >= LIVE_DJ_COOLDOWN_MS;
      if (heldLongEnough && cooldownClear) {
        setLiveDjSuggestion({ mood: next.mood, energy: next.energy });
      }
    }, LIVE_DJ_INTERVAL_MS);

    return () => {
      if (liveDjTimerRef.current !== null) {
        window.clearInterval(liveDjTimerRef.current);
        liveDjTimerRef.current = null;
      }
    };
  }, [liveDjEnabled, mode, open, reading?.mood, runCaptureCycle, selectedMood]);

  const handleConfirm = async () => {
    if (!reading || !selectedMood || saving) return;
    setSaving(true);
    try {
      await onConfirm(selectedMood, reading.energy, reading.simulated);
      if (!liveDjEnabled) {
        handleStopAndClose();
      } else {
        lastLiveSwitchRef.current = Date.now();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAcceptLiveSuggestion = async () => {
    if (!liveDjSuggestion) return;
    const { mood, energy } = liveDjSuggestion;
    setSelectedMood(mood);
    setLiveDjSuggestion(null);
    lastLiveSwitchRef.current = Date.now();
    candidateMoodRef.current = null;
    await onConfirm(mood, energy, false);
  };

  const handleDemoMode = (preset?: MoodType) => {
    stopLoops();
    camera.stop();
    const sim = simulateFaceMoodReading(preset);
    setReading(sim);
    setSelectedMood(sim.mood);
    setLiveVector(sim.vector);
    setRecentMoods((prev) => [...prev.slice(-3), sim.mood]);
    setPhase('result');
  };

  if (!open) return null;

  const finalMood = selectedMood || reading?.mood || 'calm';
  const showSupportOffer = isSustainedLowMood(recentMoods) && Boolean(onOpenSupport);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Face Mood DJ"
      data-testid="face-mood-panel"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/75 backdrop-blur-md p-3 sm:p-6 overflow-y-auto"
    >
      <div className="w-full max-w-md rounded-3xl border border-white/15 bg-zinc-950 text-white shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0">
            <Camera className="w-5 h-5 text-teal-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold truncate">Face Mood DJ</h2>
              <p className="text-[11px] text-zinc-400 truncate">{FACE_MOOD_DISCLAIMER}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {/* FM09: Always-visible Camera on badge while camera runs */}
            {camera.active && (
              <span
                data-testid="camera-on-badge"
                className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/20 border border-rose-400/50 px-2.5 py-1 text-[11px] font-bold text-rose-200"
              >
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                Camera on
              </span>
            )}
            <button
              type="button"
              onClick={handleStopAndClose}
              aria-label="Close Face Mood DJ"
              className="p-2 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 min-w-[36px] min-h-[36px] flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {phase === 'asking_permission' && (
            <div className="space-y-4" data-testid="face-mood-consent">
              <div className="rounded-2xl border border-teal-400/30 bg-teal-500/10 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-300">
                    <ShieldCheck className="w-4 h-4" />
                    On-device privacy rules
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowUrduNotice((v) => !v)}
                    className="text-[11px] font-semibold text-teal-200 underline underline-offset-2"
                  >
                    {showUrduNotice ? 'English' : 'اردو'}
                  </button>
                </div>
                <ul
                  dir={showUrduNotice ? 'rtl' : 'ltr'}
                  className="space-y-1.5 text-xs text-zinc-200 leading-relaxed list-disc ps-4"
                >
                  {(showUrduNotice ? FACE_MOOD_PRIVACY_BULLETS_UR : FACE_MOOD_PRIVACY_BULLETS_EN).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>

              {mode === 'checkin' && under18 ? (
                <div className="rounded-2xl border border-amber-400/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
                  Face Mood DJ is off for under-18 accounts. Use the mood buttons, Mood Quiz, or Voice Check-in instead.
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleStartWithConsent}
                  disabled={camera.starting}
                  data-testid="face-mood-allow-btn"
                  className="w-full min-h-[44px] rounded-full bg-teal-500 hover:bg-teal-400 text-zinc-950 font-extrabold text-sm flex items-center justify-center gap-2 transition disabled:opacity-60"
                >
                  <Camera className="w-4 h-4" />
                  Allow camera &amp; read my mood
                </button>
              )}

              {/* FM21: Clearly labelled Demo mode for classroom fallback */}
              <div className="pt-2 border-t border-white/10 space-y-2">
                <p className="text-[11px] text-zinc-400 text-center">
                  No camera or testing on a projector?
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDemoMode('happy')}
                    data-testid="face-mood-demo-btn"
                    className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/20"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Demo mode (simulated)
                  </button>
                  {onFallbackQuiz && (
                    <button
                      type="button"
                      onClick={() => {
                        handleStopAndClose();
                        onFallbackQuiz();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-white/10"
                    >
                      <MessageCircleHeart className="w-3.5 h-3.5" />
                      Mood Quiz
                    </button>
                  )}
                  {onFallbackVoice && (
                    <button
                      type="button"
                      onClick={() => {
                        handleStopAndClose();
                        onFallbackVoice();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-white/10"
                    >
                      <Mic className="w-3.5 h-3.5" />
                      Voice Check-in
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {phase === 'reading' && (
            <div className="space-y-4" data-testid="face-mood-reading">
              {/* Mirror view with face outline & countdown (FM09) */}
              <div className="relative aspect-[4/3] w-full rounded-2xl overflow-hidden bg-zinc-900 border border-white/15">
                <video
                  ref={camera.videoRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full h-full object-cover -scale-x-100"
                />
                {/* Face oval guide */}
                <svg
                  viewBox="0 0 200 150"
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 w-full h-full"
                >
                  <ellipse
                    cx="100"
                    cy="74"
                    rx="42"
                    ry="54"
                    fill="none"
                    stroke={faceDetected ? '#2dd4bf' : 'rgba(255,255,255,0.55)'}
                    strokeWidth="2.5"
                    strokeDasharray={faceDetected ? undefined : '6 5'}
                  />
                </svg>

                {/* Status pill + countdown */}
                <div className="absolute bottom-3 inset-x-3 flex items-center justify-between gap-2">
                  <span className="rounded-full bg-black/70 backdrop-blur px-3 py-1 text-xs font-semibold text-white">
                    {subPhase === 'loading'
                      ? 'Loading on-device model…'
                      : subPhase === 'calibrating'
                        ? 'Relax your face (calibrating)…'
                        : faceDetected
                          ? 'Reading expression…'
                          : 'Center your face in the oval'}
                  </span>
                  {subPhase !== 'loading' && (
                    <span
                      data-testid="face-mood-countdown"
                      className="rounded-full bg-teal-500 text-zinc-950 font-extrabold text-xs px-2.5 py-1 min-w-[34px] text-center"
                    >
                      {secondsLeft}s
                    </span>
                  )}
                </div>

                {subPhase === 'loading' && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/45">
                    <Loader2 className="w-8 h-8 text-teal-400 animate-spin" />
                  </div>
                )}
              </div>

              {/* Live 4D bars (FM09) */}
              <div className="grid grid-cols-2 gap-2.5 text-[11px]">
                {(
                  [
                    ['Pleasantness', liveVector.pleasantness, 'bg-amber-400'],
                    ['Energy', liveVector.arousal, 'bg-orange-400'],
                    ['Tension', liveVector.stress, 'bg-rose-400'],
                    ['Openness', liveVector.social, 'bg-teal-400'],
                  ] as const
                ).map(([label, val, barColor]) => (
                  <div key={label} className="space-y-1">
                    <div className="flex justify-between text-zinc-300">
                      <span>{label}</span>
                      <span className="font-mono">{Math.round(val * 100)}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-150 ${barColor}`}
                        style={{ width: `${Math.round(val * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={handleStopReading}
                data-testid="face-mood-stop-btn"
                className="w-full min-h-[44px] rounded-full border border-rose-400/50 bg-rose-500/15 hover:bg-rose-500/25 text-rose-100 font-bold text-sm flex items-center justify-center gap-2"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop camera
              </button>
            </div>
          )}

          {phase === 'result' && reading && (
            <div className="space-y-4" data-testid="face-mood-result">
              <div className="rounded-2xl border border-white/15 bg-white/[0.04] p-4 text-center space-y-2">
                {reading.simulated && (
                  <span
                    data-testid="face-mood-simulated-badge"
                    className="inline-block rounded-full bg-amber-500/20 border border-amber-400/40 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-200"
                  >
                    Demo mode · simulated reading
                  </span>
                )}
                <p className="text-lg sm:text-xl font-extrabold text-white">
                  You look: {MOOD_META[reading.mood].label} ({reading.confidence}%)
                </p>
                <p className="text-xs text-teal-300 font-medium">{FACE_MOOD_SOURCE_BADGE}</p>
                <p className="text-[11px] text-zinc-400">
                  Energy {reading.energy}/100 · Your choice always wins.
                </p>
              </div>

              {/* FM10: Three buttons to change it; user's choice always wins */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-zinc-300">Not quite right? Pick your mood:</p>
                <div className="grid grid-cols-3 gap-2">
                  {reading.alternatives.map((alt) => {
                    const active = finalMood === alt;
                    return (
                      <button
                        key={alt}
                        type="button"
                        onClick={() => setSelectedMood(alt)}
                        aria-pressed={active}
                        data-testid={`face-mood-override-${alt}`}
                        className={`min-h-[40px] rounded-xl border px-2 py-2 text-xs font-bold transition ${
                          active
                            ? 'border-teal-400 bg-teal-500/20 text-teal-100'
                            : 'border-white/15 bg-white/5 text-zinc-200 hover:bg-white/10'
                        }`}
                      >
                        {MOOD_META[alt].label}
                      </button>
                    );
                  })}
                </div>
                {finalMood !== reading.mood && (
                  <button
                    type="button"
                    onClick={() => setSelectedMood(reading.mood)}
                    className="text-[11px] text-zinc-400 hover:text-white underline"
                  >
                    Reset back to {MOOD_META[reading.mood].label}
                  </button>
                )}
              </div>

              {/* FM12: Optional Live DJ mode toggle (checkin mode only) */}
              {mode === 'checkin' && !reading.simulated && (
                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white flex items-center gap-1.5">
                      <Radio className="w-3.5 h-3.5 text-teal-400" />
                      Live DJ mode
                    </p>
                    <p className="text-[11px] text-zinc-400">
                      Re-reads every 20s; suggests a shift only after 10s hold (max 1/min).
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={liveDjEnabled}
                    data-testid="face-mood-live-dj-toggle"
                    onClick={() => setLiveDjEnabled((v) => !v)}
                    className={`w-11 h-6 rounded-full p-0.5 transition shrink-0 ${
                      liveDjEnabled ? 'bg-teal-500' : 'bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                        liveDjEnabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              )}

              {liveDjSuggestion && (
                <div className="rounded-2xl border border-teal-400/40 bg-teal-500/15 p-3 flex items-center justify-between gap-2 text-xs">
                  <span>
                    Expression shifted to <strong>{MOOD_META[liveDjSuggestion.mood].label}</strong>. Update mix?
                  </span>
                  <button
                    type="button"
                    onClick={handleAcceptLiveSuggestion}
                    className="rounded-full bg-teal-400 text-zinc-950 font-bold px-3 py-1 shrink-0"
                  >
                    Switch
                  </button>
                </div>
              )}

              {/* FM14: Gentle non-diagnostic support offer when reading stays low */}
              {showSupportOffer && (
                <div className="rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-3 flex items-center justify-between gap-3 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-emerald-100">
                    <HeartHandshake className="w-4 h-4 text-emerald-300 shrink-0" />
                    Want a quiet space to talk?
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      handleStopAndClose();
                      onOpenSupport?.();
                    }}
                    className="rounded-full bg-emerald-400/20 border border-emerald-300/40 px-3 py-1 font-bold text-emerald-100 shrink-0"
                  >
                    Talk it through
                  </button>
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  onClick={handleConfirm}
                  disabled={saving}
                  data-testid="face-mood-confirm-btn"
                  className="flex-1 min-h-[44px] rounded-full bg-teal-500 hover:bg-teal-400 text-zinc-950 font-extrabold text-sm flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  <Check className="w-4 h-4" />
                  {saving
                    ? 'Saving…'
                    : mode === 'room'
                      ? `Vote ${MOOD_META[finalMood].label}`
                      : `Play ${MOOD_META[finalMood].label} mix`}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (reading.simulated) {
                      handleDemoMode();
                    } else {
                      void runCaptureCycle(false);
                    }
                  }}
                  className="min-h-[44px] rounded-full border border-white/15 bg-white/5 hover:bg-white/10 px-4 text-xs font-bold text-zinc-100 flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Try again
                </button>
              </div>
            </div>
          )}

          {phase === 'error' && (
            <div className="space-y-4 text-center" data-testid="face-mood-error">
              <div className="w-12 h-12 rounded-full bg-rose-500/15 border border-rose-400/35 flex items-center justify-center mx-auto">
                <CameraOff className="w-6 h-6 text-rose-300" />
              </div>
              <p className="text-sm text-zinc-200 leading-relaxed">
                {errorMessage || 'Camera is unavailable right now.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {!(mode === 'checkin' && under18) && (
                  <button
                    type="button"
                    onClick={handleStartWithConsent}
                    className="min-h-[40px] rounded-full bg-teal-500 hover:bg-teal-400 text-zinc-950 font-bold text-xs px-4"
                  >
                    Try again
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDemoMode('calm')}
                  className="min-h-[40px] rounded-full border border-amber-400/40 bg-amber-500/10 text-amber-200 font-bold text-xs px-4"
                >
                  Demo mode (simulated)
                </button>
                {onFallbackQuiz && (
                  <button
                    type="button"
                    onClick={() => {
                      handleStopAndClose();
                      onFallbackQuiz();
                    }}
                    className="min-h-[40px] rounded-full border border-white/15 bg-white/5 text-zinc-100 font-bold text-xs px-4"
                  >
                    Use Mood Quiz
                  </button>
                )}
                {onFallbackVoice && (
                  <button
                    type="button"
                    onClick={() => {
                      handleStopAndClose();
                      onFallbackVoice();
                    }}
                    className="min-h-[40px] rounded-full border border-white/15 bg-white/5 text-zinc-100 font-bold text-xs px-4"
                  >
                    Voice Check-in
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
