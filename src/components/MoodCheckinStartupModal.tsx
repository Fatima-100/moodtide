import React, { useEffect, useState } from 'react';
import {
  Sparkles,
  SkipForward,
  Check,
  Edit3,
  X,
  MessageCircleHeart,
  Sun,
  Cloud,
  CloudRain,
  Zap,
  Wind,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  moodConversationApi,
  type ConversationQuestion,
  type ConversationResult,
} from '../lib/api';
import { MOOD_KEYS, MOOD_META, metaOf, type MoodType } from '../lib/mood';
import { useI18n } from '../i18n';
import { buildMoodProposalLine, pickQuestionText } from '../lib/conversationUtils';
import { BreathingOrb, ReasonChip } from './ui';

export const STARTUP_QUIZ_SESSION_KEY = 'moodtide_startup_quiz_seen_v1';

interface MoodCheckinStartupModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenSafety?: () => void;
}

interface LocalOption {
  value: string;
  label: string;
  delta: { pleasantness?: number; arousal?: number; stress?: number };
}

interface LocalQuestion {
  question_id: string;
  text_en: string;
  text_ur: string;
  answer_type: 'cards' | 'icons';
  options: LocalOption[];
}

const LOCAL_FALLBACK_QUESTIONS: LocalQuestion[] = [
  {
    question_id: 'local_body',
    text_en: 'How is your body feeling right now?',
    text_ur: 'اس وقت آپ کا جسم کیسا محسوس کر رہا ہے؟',
    answer_type: 'cards',
    options: [
      { value: 'heavy', label: 'Heavy / Low', delta: { arousal: -0.6, pleasantness: -0.3 } },
      { value: 'tired', label: 'Tired', delta: { arousal: -0.5, stress: 0.2 } },
      { value: 'okay', label: 'Steady & okay', delta: { arousal: 0.0, pleasantness: 0.2 } },
      { value: 'light', label: 'Light & relaxed', delta: { arousal: -0.2, pleasantness: 0.5, stress: -0.4 } },
      { value: 'buzzing', label: 'Full of energy', delta: { arousal: 0.85, pleasantness: 0.45 } },
    ],
  },
  {
    question_id: 'local_weather',
    text_en: 'If your mood right now were weather, what would it be?',
    text_ur: 'اگر آپ کا موڈ موسم ہوتا تو کیسا ہوتا؟',
    answer_type: 'icons',
    options: [
      { value: 'sunny', label: 'Sunny', delta: { pleasantness: 0.8, arousal: 0.4, stress: -0.3 } },
      { value: 'breezy', label: 'Gentle breeze', delta: { pleasantness: 0.45, arousal: -0.2, stress: -0.4 } },
      { value: 'cloudy', label: 'Cloudy', delta: { pleasantness: -0.3, arousal: -0.3 } },
      { value: 'rainy', label: 'Rainy', delta: { pleasantness: -0.55, arousal: -0.45 } },
      { value: 'stormy', label: 'Stormy / Rushing', delta: { pleasantness: -0.5, stress: 0.85, arousal: 0.55 } },
    ],
  },
  {
    question_id: 'local_mind',
    text_en: 'What is your mind doing right now?',
    text_ur: 'اس وقت آپ کا ذہن کس کیفیت میں ہے؟',
    answer_type: 'cards',
    options: [
      { value: 'racing', label: 'Racing / Overwhelmed', delta: { stress: 0.75, arousal: 0.45, pleasantness: -0.3 } },
      { value: 'foggy', label: 'Foggy / Nostalgic', delta: { pleasantness: -0.35, arousal: -0.35 } },
      { value: 'quiet', label: 'Quiet & peaceful', delta: { stress: -0.5, arousal: -0.3, pleasantness: 0.35 } },
      { value: 'curious', label: 'Curious & upbeat', delta: { pleasantness: 0.55, arousal: 0.35 } },
    ],
  },
  {
    question_id: 'local_dir',
    text_en: 'What do you want from music right now?',
    text_ur: 'اس وقت آپ میوزک سے کیا چاہتے ہیں؟',
    answer_type: 'cards',
    options: [
      { value: 'calm', label: 'Calm me down', delta: { arousal: -0.5, stress: -0.4, pleasantness: 0.3 } },
      { value: 'lift', label: 'Lift my mood', delta: { pleasantness: 0.7, arousal: 0.35 } },
      { value: 'release', label: 'Sit with my feelings', delta: { pleasantness: -0.5, arousal: -0.4 } },
      { value: 'energise', label: 'Pump me up', delta: { arousal: 0.9, pleasantness: 0.5 } },
    ],
  },
];

const CENTROIDS: Record<MoodType, { pleasantness: number; arousal: number; stress: number }> = {
  happy: { pleasantness: 0.8, arousal: 0.4, stress: -0.4 },
  calm: { pleasantness: 0.4, arousal: -0.5, stress: -0.6 },
  sad: { pleasantness: -0.75, arousal: -0.55, stress: 0.2 },
  energetic: { pleasantness: 0.55, arousal: 0.9, stress: -0.1 },
  stressed: { pleasantness: -0.5, arousal: 0.5, stress: 0.85 },
};

function inferLocalMood(vec: { pleasantness: number; arousal: number; stress: number }): {
  mood: MoodType;
  confidence: number;
} {
  const clamp = (n: number) => Math.max(-1, Math.min(1, n));
  const v = { pleasantness: clamp(vec.pleasantness), arousal: clamp(vec.arousal), stress: clamp(vec.stress) };
  const ranked = (Object.entries(CENTROIDS) as [MoodType, typeof v][])
    .map(([mood, c]) => ({
      mood,
      dist: Math.hypot(v.pleasantness - c.pleasantness, v.arousal - c.arousal, v.stress - c.stress),
    }))
    .sort((a, b) => a.dist - b.dist);
  const gap = Math.max(0, ranked[1].dist - ranked[0].dist);
  const confidence = Math.round(Math.max(0.45, Math.min(0.96, 0.45 + gap * 0.85)) * 100) / 100;
  return { mood: ranked[0].mood, confidence };
}

const WEATHER_ICONS = [Sun, Cloud, CloudRain, Zap, Wind];

export const MoodCheckinStartupModal: React.FC<MoodCheckinStartupModalProps> = ({
  isOpen,
  onClose,
  onOpenSafety,
}) => {
  const {
    isAuthenticated,
    currentUser,
    pauseSong,
    setSafetyBlocked,
    reloadMoodAndSuggestions,
    checkinMood,
    addToast,
  } = useApp();
  const { language } = useI18n();

  const [mode, setMode] = useState<'api' | 'local'>('local');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [step, setStep] = useState(1);
  const [maxSteps, setMaxSteps] = useState(4);
  const [question, setQuestion] = useState<ConversationQuestion | null>(null);
  const [sliderValue, setSliderValue] = useState(3);
  const [textValue, setTextValue] = useState('');
  const [result, setResult] = useState<ConversationResult | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Local fallback accumulator
  const [localIndex, setLocalIndex] = useState(0);
  const [localVec, setLocalVec] = useState({ pleasantness: 0, arousal: 0, stress: 0 });
  const [localReasons, setLocalReasons] = useState<string[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setResult(null);
    setCorrecting(false);
    setTextValue('');
    setSliderValue(3);
    setLocalIndex(0);
    setLocalVec({ pleasantness: 0, arousal: 0, stress: 0 });
    setLocalReasons([]);

    if (!isAuthenticated) {
      setMode('local');
      setSessionId(null);
      setStep(1);
      setMaxSteps(LOCAL_FALLBACK_QUESTIONS.length);
      setQuestion(LOCAL_FALLBACK_QUESTIONS[0] as unknown as ConversationQuestion);
      setLoading(false);
      return;
    }

    setLoading(true);
    moodConversationApi
      .start()
      .then((res) => {
        if (!active) return;
        setMode('api');
        setSessionId(res.session_id);
        setStep(res.step || 1);
        setMaxSteps(res.max_steps || 5);
        setQuestion(res.question);
      })
      .catch(() => {
        if (!active) return;
        // Seamless fallback to local 4-question flow if backend bank is unavailable
        setMode('local');
        setSessionId(null);
        setStep(1);
        setMaxSteps(LOCAL_FALLBACK_QUESTIONS.length);
        setQuestion(LOCAL_FALLBACK_QUESTIONS[0] as unknown as ConversationQuestion);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, isAuthenticated]);

  if (!isOpen) return null;

  const handleAnswer = async (payload: { answer_value?: string | number | null; skipped?: boolean; label?: string }) => {
    if (!question || submitting) return;

    if (mode === 'local') {
      const q = LOCAL_FALLBACK_QUESTIONS[localIndex];
      const nextVec = { ...localVec };
      const nextReasons = [...localReasons];
      if (!payload.skipped && payload.answer_value != null) {
        const opt = q.options.find((o) => o.value === String(payload.answer_value));
        if (opt) {
          nextVec.pleasantness += opt.delta.pleasantness || 0;
          nextVec.arousal += opt.delta.arousal || 0;
          nextVec.stress += opt.delta.stress || 0;
          nextReasons.push(`You said "${opt.label}"`);
        }
      }
      setLocalVec(nextVec);
      setLocalReasons(nextReasons);

      const nextIdx = localIndex + 1;
      if (nextIdx >= LOCAL_FALLBACK_QUESTIONS.length) {
        const inferred = inferLocalMood(nextVec);
        setResult({
          session_id: 'local',
          mood: inferred.mood,
          confidence: inferred.confidence,
          reasons: nextReasons.length ? nextReasons : ['Based on your quick check-in'],
          ai_assisted: false,
          vector: nextVec,
        });
        setQuestion(null);
      } else {
        setLocalIndex(nextIdx);
        setStep(nextIdx + 1);
        setQuestion(LOCAL_FALLBACK_QUESTIONS[nextIdx] as unknown as ConversationQuestion);
      }
      return;
    }

    if (!sessionId) return;
    setSubmitting(true);
    try {
      const res = await moodConversationApi.answer(sessionId, {
        question_id: question.question_id,
        answer_value: payload.answer_value,
        skipped: payload.skipped,
      });
      if (res.safety_triggered) {
        pauseSong();
        setSafetyBlocked(true);
        onClose();
        onOpenSafety?.();
        return;
      }
      if (res.done && res.result) {
        setResult(res.result);
        setQuestion(null);
      } else if (res.question) {
        setStep(res.step ?? step + 1);
        setMaxSteps(res.max_steps ?? maxSteps);
        setQuestion(res.question);
        setSliderValue(3);
        setTextValue('');
      }
    } catch {
      addToast({ type: 'error', title: 'Could not save answer', message: 'You can skip or continue to Home.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirm = async (confirmed: boolean, correctedMood?: MoodType) => {
    if (!result || submitting) return;
    setSubmitting(true);
    const chosenMood = (correctedMood || result.mood) as MoodType;
    try {
      if (mode === 'api' && sessionId) {
        await moodConversationApi.confirm(sessionId, {
          confirmed,
          corrected_mood: correctedMood,
        });
        await reloadMoodAndSuggestions();
      } else {
        const energy = chosenMood === 'energetic' ? 5 : chosenMood === 'happy' ? 4 : chosenMood === 'calm' ? 2 : 3;
        await checkinMood(chosenMood, energy);
      }
      addToast({
        type: 'success',
        title: `Mood set to ${MOOD_META[chosenMood]?.label || chosenMood}`,
        message: 'Your music shelves are tuned to how you feel right now.',
      });
      onClose();
    } catch {
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const options = Array.isArray(question?.options) ? question.options : [];
  const greetingName = currentUser?.username ? `, ${currentUser.username}` : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="startup-mood-quiz-title"
    >
      <div className="w-full max-w-xl rounded-3xl border border-zinc-700/80 bg-zinc-950/95 shadow-2xl p-6 sm:p-7 relative my-auto">
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <BreathingOrb mood={result?.mood || 'calm'} size="sm" />
            <div>
              <p className="text-[11px] font-mono uppercase tracking-wider text-teal-400 flex items-center gap-1.5">
                <MessageCircleHeart className="w-3.5 h-3.5" />
                Quick Mood Check-In
              </p>
              <h2 id="startup-mood-quiz-title" className="text-lg sm:text-xl font-bold text-white">
                How are you feeling{greetingName}?
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Skip questionnaire"
            className="p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800/80 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Progress dots */}
        {!result && (
          <div className="mt-4 flex items-center justify-between text-xs text-zinc-400">
            <div className="flex items-center gap-1.5">
              {Array.from({ length: maxSteps }).map((_, i) => (
                <span
                  key={i}
                  className={`h-1.5 rounded-full transition-all ${
                    i + 1 < step
                      ? 'w-5 bg-teal-400'
                      : i + 1 === step
                        ? 'w-8 bg-teal-300'
                        : 'w-3 bg-zinc-800'
                  }`}
                />
              ))}
            </div>
            <span>
              Question {Math.min(step, maxSteps)} of {maxSteps}
            </span>
          </div>
        )}

        {/* Loading state */}
        {loading && (
          <div className="py-12 text-center text-sm text-zinc-400 animate-pulse">
            Preparing your mood questions...
          </div>
        )}

        {/* Active question */}
        {!loading && question && !result && (
          <div className="mt-6 space-y-4">
            <p className="text-base sm:text-lg font-semibold text-white leading-snug">
              {pickQuestionText(question, language)}
            </p>

            {(question.answer_type === 'cards' || question.answer_type === 'yesno') && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {options.map((opt) => (
                  <button
                    key={String(opt.value)}
                    type="button"
                    disabled={submitting}
                    onClick={() => handleAnswer({ answer_value: opt.value, label: opt.label })}
                    className="text-start px-4 py-3 rounded-2xl border border-zinc-800 bg-zinc-900/80 hover:border-teal-400/60 hover:bg-teal-500/10 text-sm font-medium text-zinc-100 transition disabled:opacity-50"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            {question.answer_type === 'icons' && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {options.map((opt, idx) => {
                  const Icon = WEATHER_ICONS[idx % WEATHER_ICONS.length];
                  return (
                    <button
                      key={String(opt.value)}
                      type="button"
                      disabled={submitting}
                      onClick={() => handleAnswer({ answer_value: opt.value, label: opt.label })}
                      className="flex flex-col items-center gap-2 px-3 py-3.5 rounded-2xl border border-zinc-800 bg-zinc-900/80 hover:border-teal-400/60 hover:bg-teal-500/10 text-xs font-semibold text-zinc-100 transition disabled:opacity-50"
                    >
                      <Icon className="w-5 h-5 text-teal-300" />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {question.answer_type === 'slider' && (
              <div className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
                <input
                  type="range"
                  min={1}
                  max={5}
                  step={1}
                  value={sliderValue}
                  onChange={(e) => setSliderValue(Number(e.target.value))}
                  className="w-full accent-teal-400"
                />
                <div className="flex justify-between text-xs text-zinc-400">
                  <span>1 · Rough</span>
                  <span className="text-teal-300 font-semibold">
                    {options.find((o) => Number(o.value) === sliderValue)?.label || sliderValue}
                  </span>
                  <span>5 · Great</span>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleAnswer({ answer_value: sliderValue })}
                  className="w-full py-2.5 rounded-xl bg-teal-400 hover:bg-teal-300 text-zinc-950 font-semibold text-sm transition"
                >
                  Continue
                </button>
              </div>
            )}

            {question.answer_type === 'text' && (
              <div className="space-y-3">
                <textarea
                  rows={2}
                  maxLength={240}
                  value={textValue}
                  onChange={(e) => setTextValue(e.target.value)}
                  placeholder="Optional: one short line about what's on your mind..."
                  className="w-full rounded-2xl border border-zinc-800 bg-zinc-900/80 px-4 py-3 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-teal-400/60"
                />
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    handleAnswer(textValue.trim() ? { answer_value: textValue.trim() } : { skipped: true })
                  }
                  className="w-full py-2.5 rounded-xl bg-teal-400 hover:bg-teal-300 text-zinc-950 font-semibold text-sm transition"
                >
                  {textValue.trim() ? 'See my detected mood' : 'Skip & finish'}
                </button>
              </div>
            )}

            <div className="pt-2 flex items-center justify-between">
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleAnswer({ skipped: true })}
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 transition"
              >
                <SkipForward className="w-3.5 h-3.5" />
                Skip question
              </button>
              <button
                type="button"
                onClick={onClose}
                className="text-xs text-zinc-500 hover:text-zinc-300 transition"
              >
                Skip to Home
              </button>
            </div>
          </div>
        )}

        {/* Detected mood result */}
        {result && (
          <div className="mt-6 space-y-5">
            <div className="rounded-2xl border border-teal-500/30 bg-teal-500/10 p-5 text-center space-y-3">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-300">
                <Sparkles className="w-3.5 h-3.5" />
                Detected Mood · {Math.round((result.confidence || 0.7) * 100)}% sure
              </div>
              <p className="text-xl font-extrabold text-white">
                {buildMoodProposalLine(result.mood, language)}
              </p>
              {result.reasons.length > 0 && (
                <div className="flex flex-wrap justify-center gap-1.5 pt-1">
                  {result.reasons.slice(0, 3).map((r, idx) => (
                    <ReasonChip key={idx} text={r} />
                  ))}
                </div>
              )}
            </div>

            {!correcting ? (
              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleConfirm(true)}
                  className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-2xl bg-teal-400 hover:bg-teal-300 text-zinc-950 font-bold text-sm transition"
                >
                  <Check className="w-4 h-4" />
                  Yes, play my {metaOf(result.mood).label} mix
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setCorrecting(true)}
                  className="inline-flex items-center justify-center gap-1.5 py-3 px-4 rounded-2xl border border-zinc-700 hover:border-zinc-500 text-zinc-200 text-sm font-semibold transition"
                >
                  <Edit3 className="w-4 h-4" />
                  Pick another mood
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-zinc-400 text-center">Choose the mood that fits you best:</p>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {MOOD_KEYS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      disabled={submitting}
                      onClick={() => handleConfirm(false, m)}
                      className="inline-flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl border border-zinc-800 bg-zinc-900 hover:border-teal-400 text-xs font-semibold text-white transition"
                    >
                      <span className={`w-2 h-2 rounded-full ${MOOD_META[m].dot}`} />
                      {MOOD_META[m].label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
