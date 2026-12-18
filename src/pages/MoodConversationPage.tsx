import React, { useEffect, useState } from 'react';
import {
  Sparkles, SkipForward, ArrowLeft, Check, Edit3, Phone, ShieldAlert,
  Sun, Cloud, CloudRain, Zap, Wind, Camera,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  moodConversationApi,
  profileApi,
  type ConversationQuestion,
  type ConversationResult,
} from '../lib/api';
import { MOOD_KEYS, MOOD_META, type MoodType } from '../lib/mood';
import { useI18n } from '../i18n';
import { buildMoodProposalLine, pickQuestionText } from '../lib/conversationUtils';
import { Badge, BreathingOrb, Button, GlassCard, ReasonChip, SkeletonCard } from '../components/ui';
import { VoiceCheckinPanel } from '../components/VoiceCheckinPanel';
import { FaceMoodPanel } from '../components/FaceMoodPanel';
import { useFeatureFlags } from '../hooks/useFeatureFlags';
import { COPY } from '../copy';

interface MoodConversationPageProps {
  onDone: () => void;
  onOpenSafety?: () => void;
}

const WEATHER_ICONS = [Sun, Cloud, CloudRain, Zap, Wind];

export const MoodConversationPage: React.FC<MoodConversationPageProps> = ({ onDone, onOpenSafety }) => {
  const {
    isAuthenticated,
    playSong,
    pauseSong,
    setSafetyBlocked,
    reloadMoodAndSuggestions,
    checkinMood,
    addToast,
  } = useApp();
  const { language, t } = useI18n();

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [step, setStep] = useState(1);
  const [maxSteps, setMaxSteps] = useState(5);
  const [question, setQuestion] = useState<ConversationQuestion | null>(null);
  const [sliderValue, setSliderValue] = useState<number>(3);
  const [textValue, setTextValue] = useState('');
  const [result, setResult] = useState<ConversationResult | null>(null);
  const [voiceMode, setVoiceMode] = useState(false);
  const { flags: featureFlags } = useFeatureFlags();
  const [faceMoodOpen, setFaceMoodOpen] = useState(false);
  const [faceEligibility, setFaceEligibility] = useState<{ under18: boolean; noticeAccepted: boolean }>({
    under18: false,
    noticeAccepted: false,
  });

  useEffect(() => {
    if (!isAuthenticated || !featureFlags.face_mood_dj) return;
    let alive = true;
    profileApi
      .get()
      .then((p: any) => {
        if (!alive || !p) return;
        setFaceEligibility({
          under18: Boolean(p.is_under_18 || p.age_band === 'under_18'),
          noticeAccepted: Boolean(p.camera_mood_notice_accepted),
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [isAuthenticated, featureFlags.face_mood_dj]);
  const [correcting, setCorrecting] = useState(false);
  const [safetyOpen, setSafetyOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isAuthenticated) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    moodConversationApi
      .start()
      .then((res) => {
        if (!active) return;
        setSessionId(res.session_id);
        setStep(res.step || 1);
        setMaxSteps(res.max_steps || 5);
        setQuestion(res.question);
        setVoiceMode(false);
      })
      .catch(() => {
        if (active) {
          addToast({ type: 'error', title: 'Could not start check-in', message: COPY.errors.friendlyLoad });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isAuthenticated, addToast]);

  const handleSafetyStop = () => {
    pauseSong();
    setSafetyBlocked(true);
    if (onOpenSafety) {
      onOpenSafety();
      return;
    }
    setSafetyOpen(true);
  };

  const submitAnswer = async (payload: { answer_value?: string | number | null; skipped?: boolean }) => {
    if (!sessionId || !question || submitting) return;
    setSubmitting(true);
    try {
      const res = await moodConversationApi.answer(sessionId, {
        question_id: question.question_id,
        ...payload,
      });
      if (res.safety_triggered) {
        handleSafetyStop();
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
      addToast({ type: 'error', title: 'Could not submit answer', message: COPY.errors.friendlySave });
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirm = async (confirmed: boolean, correctedMood?: MoodType) => {
    if (submitting || !result) return;
    const finalMood = (correctedMood || result.mood || 'calm') as MoodType;
    setSubmitting(true);
    try {
      if (voiceMode || !sessionId) {
        const list = await checkinMood(finalMood, 3);
        if (list.length > 0) {
          playSong(list[0], 'suggestion', list[0].suggestion_id);
        }
        onDone();
        return;
      }
      await moodConversationApi.confirm(sessionId, {
        confirmed,
        ...(correctedMood ? { corrected_mood: correctedMood } : {}),
      });
      const list = await reloadMoodAndSuggestions(finalMood);
      if (list.length > 0) {
        playSong(list[0], 'suggestion', list[0].suggestion_id);
      }
      addToast({
        type: 'success',
        title: 'Mix ready',
        message: `Playing songs for "${finalMood}".`,
      });
      onDone();
    } catch {
      addToast({ type: 'error', title: 'Could not confirm mood', message: COPY.errors.friendlySave });
    } finally {
      setSubmitting(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12 text-center">
        <GlassCard className="p-6 space-y-3">
          <h1 className="text-xl font-bold text-white">Sign in to talk through your mood</h1>
          <p className="text-xs text-zinc-400">Mood Conversation takes 3–5 quick taps to tune a mix that fits right now.</p>
          <Button type="button" onClick={onDone}>Back Home</Button>
        </GlassCard>
      </div>
    );
  }

  if (safetyOpen) {
    return (
      <div className="max-w-xl mx-auto px-4 py-8 pb-28">
        <GlassCard className="p-6 space-y-4 border-teal-400/40">
          <div className="flex items-center gap-2 text-teal-300">
            <ShieldAlert className="w-5 h-5" />
            <h1 className="text-lg font-bold text-white">You do not have to carry this alone</h1>
          </div>
          <p className="text-sm text-zinc-300 leading-relaxed">
            Music was paused quietly. If things feel overwhelming or unsafe right now, free, confidential support is available immediately:
          </p>
          <div className="space-y-2.5 text-sm">
            <a href="tel:1122" className="flex items-center justify-between rounded-xl border border-teal-400/40 bg-teal-500/15 px-4 py-3 text-teal-100 hover:bg-teal-500/25">
              <span>Emergency Services (Pakistan Rescue 1122)</span>
              <span className="inline-flex items-center gap-1 font-mono font-bold"><Phone className="w-3.5 h-3.5" /> 1122</span>
            </a>
            <a href="tel:03117786264" className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-3 text-zinc-200 hover:border-teal-400/40">
              <span>Umang Pakistan Mental Health Helpline</span>
              <span className="font-mono text-xs text-teal-300">0311-7786264</span>
            </a>
            <a href="tel:03168275336" className="flex items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-3 text-zinc-200 hover:border-teal-400/40">
              <span>Taskeen Support Line</span>
              <span className="font-mono text-xs text-teal-300">0316-8275336</span>
            </a>
          </div>
          <div className="pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setSafetyBlocked(false);
                onDone();
              }}
            >
              Return Home
            </Button>
          </div>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-6 space-y-5 pb-28">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onDone}
          className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white"
        >
          <ArrowLeft className="w-4 h-4 rtl-flip" /> {t('conv.backHome')}
        </button>

        {!result && (
          <div className="flex items-center gap-1.5" aria-label={`Step ${step} of ${maxSteps}`}>
            {Array.from({ length: maxSteps }, (_, i) => (
              <span
                key={i}
                className={`h-2 rounded-full transition-all ${
                  i + 1 === step
                    ? 'w-6 bg-teal-400'
                    : i + 1 < step
                    ? 'w-2 bg-teal-400/50'
                    : 'w-2 bg-zinc-700'
                }`}
              />
            ))}
          </div>
        )}
      </div>

      {loading ? (
        <SkeletonCard />
      ) : result ? (
        <GlassCard glow className="p-6 space-y-5">
          <div className="flex flex-col items-center text-center space-y-3">
            <BreathingOrb mood={result.mood} size="md" label={`Detected mood ${result.mood}`} />
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Badge tone="teal">{MOOD_META[result.mood as MoodType]?.label || result.mood}</Badge>
              {result.ai_assisted && (
                <Badge tone="amber" className="inline-flex items-center gap-1">
                  <Sparkles className="w-3 h-3" /> {t('conv.aiAssisted')}
                </Badge>
              )}
            </div>
            <h1 className="ct-urdu-leading text-lg sm:text-xl font-bold text-white" dir="auto">
              {buildMoodProposalLine(result.mood, language)}
            </h1>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-zinc-400">
              <span>{t('conv.confidence')}</span>
              <span>{Math.round((result.confidence || 0.7) * 100)}%</span>
            </div>
            <div className="h-2 rounded-full bg-zinc-800 overflow-hidden">
              <div
                className="h-full bg-teal-400 rounded-full transition-all duration-300"
                style={{ width: `${Math.round((result.confidence || 0.7) * 100)}%` }}
              />
            </div>
          </div>

          {result.reasons && result.reasons.length > 0 && (
            <div className="flex flex-wrap gap-1.5 justify-center">
              {result.reasons.map((r, i) => (
                <ReasonChip key={i} text={r} />
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <Button
              type="button"
              disabled={submitting}
              onClick={() => void handleConfirm(true)}
            >
              <Check className="w-4 h-4" />
              <span>{t('conv.yesPlay')}</span>
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={submitting}
              onClick={() => setCorrecting((c) => !c)}
            >
              <Edit3 className="w-4 h-4" />
              <span>{t('conv.notQuite')}</span>
            </Button>
          </div>

          {correcting && (
            <div className="pt-3 border-t border-zinc-800 space-y-2 text-center">
              <p className="text-xs text-zinc-400 ct-urdu-leading">{t('conv.pickTap')}</p>
              <div className="flex flex-wrap justify-center gap-2">
                {MOOD_KEYS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleConfirm(false, k)}
                    className={`px-3.5 py-2 rounded-full text-xs font-medium border transition ${MOOD_META[k].chip} hover:opacity-90`}
                  >
                    {MOOD_META[k].label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </GlassCard>
      ) : question ? (
        <GlassCard key={question.question_id} glow className="p-6 space-y-5">
          <div className="space-y-1.5">
            <p className="text-[11px] font-mono uppercase tracking-wider text-teal-300">
              {t('conv.questionOf', { step: String(step), max: String(maxSteps) })}
            </p>
            <h1 className="ct-urdu-leading text-xl font-bold text-white" dir="auto">
              {pickQuestionText(question, language)}
            </h1>
          </div>

          {/* 5 answer types: cards | icons | yesno | slider | text */}
          {(question.answer_type === 'cards' || question.answer_type === 'yesno') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(question.options || []).map((opt) => (
                <button
                  key={String(opt.value)}
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitAnswer({ answer_value: opt.value })}
                  className="text-start rounded-2xl border border-zinc-800 bg-zinc-950/70 hover:border-teal-400/60 hover:bg-zinc-900 px-4 py-3.5 text-sm font-medium text-zinc-100 transition active:scale-[0.99] disabled:opacity-50"
                  dir="auto"
                >
                  {language === 'ur' && opt.label_ur ? opt.label_ur : opt.label}
                </button>
              ))}
            </div>
          )}

          {question.answer_type === 'icons' && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {(question.options || []).map((opt, idx) => {
                const Icon = WEATHER_ICONS[idx % WEATHER_ICONS.length];
                return (
                  <button
                    key={String(opt.value)}
                    type="button"
                    disabled={submitting}
                    onClick={() => void submitAnswer({ answer_value: opt.value })}
                    className="flex flex-col items-center gap-2 rounded-2xl border border-zinc-800 bg-zinc-950/70 hover:border-teal-400/60 p-4 text-xs font-medium text-zinc-100 transition disabled:opacity-50"
                    dir="auto"
                  >
                    <Icon className="w-6 h-6 text-teal-300" />
                    <span>{language === 'ur' && opt.label_ur ? opt.label_ur : opt.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {question.answer_type === 'slider' && (
            <div className="space-y-4">
              {(() => {
                const opts = question.options || [];
                const activeOpt = opts.find((o) => Number(o.value) === sliderValue) || opts[Math.min(sliderValue - 1, Math.max(0, opts.length - 1))];
                return (
                  <>
                    <div className="text-center text-sm font-semibold text-teal-300" dir="auto">
                      {activeOpt ? (language === 'ur' && activeOpt.label_ur ? activeOpt.label_ur : activeOpt.label) : sliderValue}
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={Math.max(2, opts.length || 5)}
                      step={1}
                      value={sliderValue}
                      onChange={(e) => setSliderValue(Number(e.target.value))}
                      aria-label="Mood rating slider"
                      className="w-full accent-teal-400 cursor-pointer"
                    />
                    <Button
                      type="button"
                      disabled={submitting}
                      onClick={() => void submitAnswer({ answer_value: activeOpt?.value ?? sliderValue })}
                    >
                      {t('conv.continue')}
                    </Button>
                  </>
                );
              })()}
            </div>
          )}

          {question.answer_type === 'text' && (
            <div className="space-y-3">
              <textarea
                rows={2}
                maxLength={300}
                value={textValue}
                onChange={(e) => setTextValue(e.target.value)}
                placeholder="Write a quick line if you'd like..."
                aria-label="Your thoughts"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 py-2.5 text-sm text-zinc-100 outline-none focus:border-teal-400"
              />
              <Button
                type="button"
                disabled={submitting || !textValue.trim()}
                onClick={() => void submitAnswer({ answer_value: textValue.trim() })}
              >
                {t('conv.continue')}
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-800/80">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submitAnswer({ skipped: true })}
              className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 disabled:opacity-50"
            >
              <SkipForward className="w-3.5 h-3.5" /> {t('conv.skip')}
            </button>
            {question.sensitive && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submitAnswer({ skipped: true })}
                className="text-xs text-zinc-400 hover:text-zinc-200 underline disabled:opacity-50"
              >
                {t('conv.preferNot')}
              </button>
            )}
          </div>
        </GlassCard>
      ) : null}

      {!loading && !result && !safetyOpen && (
        <div className="space-y-3">
          {featureFlags.face_mood_dj && !faceEligibility.under18 && (
            <GlassCard className="p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Camera className="w-4 h-4 text-teal-400 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white">Or read my mood with camera</p>
                  <p className="text-[11px] text-zinc-400">Fun mode, expressions only — runs on this device.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFaceMoodOpen(true)}
                data-testid="quiz-read-my-mood-btn"
                className="rounded-full bg-teal-500/20 border border-teal-400/50 px-3.5 py-1.5 text-xs font-bold text-teal-100 hover:bg-teal-500/30 transition shrink-0"
              >
                Read my mood
              </button>
            </GlassCard>
          )}
          <VoiceCheckinPanel
            onSafetyTriggered={handleSafetyStop}
            onResult={(voiceRes) => {
              setVoiceMode(true);
              setResult(voiceRes);
              setQuestion(null);
            }}
          />
        </div>
      )}

      <FaceMoodPanel
        open={faceMoodOpen}
        onClose={() => setFaceMoodOpen(false)}
        under18={faceEligibility.under18}
        noticeAccepted={faceEligibility.noticeAccepted}
        onNoticeAccepted={() => setFaceEligibility((prev) => ({ ...prev, noticeAccepted: true }))}
        onConfirm={async (mood, energy100) => {
          const list = await checkinMood(mood, energy100, undefined, 'camera');
          if (list.length > 0) {
            playSong(list[0], 'suggestion', list[0].suggestion_id);
          }
          onDone();
        }}
        onFallbackQuiz={() => setFaceMoodOpen(false)}
        onOpenSupport={onOpenSafety}
      />
    </div>
  );
};
