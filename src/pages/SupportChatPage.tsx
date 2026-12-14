import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Eraser,
  HeartHandshake,
  Lock,
  MessageCircleHeart,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Wind,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  profileApi,
  supportChatApi,
  wellbeingApi,
  type SupportChatRequest,
  type SupportChatResponse,
  type WellbeingConsent,
} from '../lib/api';
import { loadMyPeople } from '../lib/safetyOffline';
import { isUnder18AgeBand } from '../lib/passwordStrength';
import { WELLBEING_DISCLAIMER } from '../lib/wellbeingQuestions';
import {
  buildPreviousWindow,
  formatSupportChatError,
  MAX_CHAT_MESSAGE_LEN,
  sanitizeReplyText,
  type SupportChatErrorState,
} from '../lib/supportChat';
import { useI18n } from '../i18n';
import { SupportPathwayCard } from '../components/SupportPathwayCard';
import { Badge, Button, EmptyState, GlassCard, SkeletonCard } from '../components/ui';

interface SupportChatPageProps {
  onNavigateTab: (tab: string) => void;
  onBack?: () => void;
}

interface ChatTurn {
  id: string;
  userText: string;
  response: SupportChatResponse;
}

export const SupportChatPage: React.FC<SupportChatPageProps> = ({ onNavigateTab, onBack }) => {
  const { isAuthenticated, addToast, pauseSong, setListeningGoal } = useApp();
  const { language } = useI18n();

  const [loading, setLoading] = useState(true);
  const [isUnder18, setIsUnder18] = useState(false);
  const [consent, setConsent] = useState<WellbeingConsent | null>(null);
  const [age18Checked, setAge18Checked] = useState(false);
  const [savingConsent, setSavingConsent] = useState(false);

  // Ephemeral in-memory session state (never written to localStorage/sessionStorage)
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [preference, setPreference] = useState<'self' | 'friend' | 'professional'>('self');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [errorState, setErrorState] = useState<SupportChatErrorState | null>(null);
  const [lastFailedPayload, setLastFailedPayload] = useState<SupportChatRequest | null>(null);
  const myPeople = loadMyPeople();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isAuthenticated) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    Promise.all([
      profileApi.get().catch(() => null),
      wellbeingApi.getConsent().catch(() => null),
    ])
      .then(([prof, c]) => {
        if (!active) return;
        const under = Boolean(prof?.is_under_18 || isUnder18AgeBand(prof?.age_band));
        setIsUnder18(under);
        if (c) {
          setConsent(c);
          setAge18Checked(under ? false : Boolean(c.age_18_confirmed));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  const clearSessionDisplay = () => {
    setTurns([]);
    setInput('');
    setErrorState(null);
    setLastFailedPayload(null);
  };

  const handleSaveConsentMode = async (allowExternal: boolean) => {
    if (isUnder18 || !age18Checked || savingConsent) return;
    setSavingConsent(true);
    setErrorState(null);
    try {
      const saved = await wellbeingApi.saveConsent({
        age_18_confirmed: true,
        keep_raw_answers: Boolean(consent?.keep_raw_answers),
        use_for_calmer_music: Boolean(consent?.use_for_calmer_music),
        external_processing: allowExternal,
      });
      if (!mountedRef.current) return;
      setConsent({ ...saved, consented: true, age_18_confirmed: true, external_processing: allowExternal });
      addToast({
        type: 'success',
        title: allowExternal ? 'External AI enabled' : 'Fixed-template mode active',
        message: allowExternal
          ? 'Optional activity selection is enabled for this account.'
          : 'No third-party AI provider will be called.',
      });
    } catch {
      addToast({ type: 'error', title: 'Could not save preferences', message: 'Please try again in a moment.' });
    } finally {
      if (mountedRef.current) setSavingConsent(false);
    }
  };

  const sendPayload = async (payload: SupportChatRequest, displayUserText: string, clearInput: boolean) => {
    if (sending) return;
    setSending(true);
    setErrorState(null);
    try {
      const res = await supportChatApi.send(payload);
      if (!mountedRef.current) return;

      if (res.route === 'URGENT_SUPPORT' || (res.safety_triggered && res.route !== 'CLARIFY_SAFETY')) {
        pauseSong();
        clearSessionDisplay();
        onNavigateTab('safety');
        return;
      }

      if (res.route === 'CLARIFY_SAFETY') {
        pauseSong();
      }

      setTurns((prev) => [
        ...prev,
        {
          id: `turn_${Date.now()}_${prev.length}`,
          userText: displayUserText,
          response: res,
        },
      ]);
      setLastFailedPayload(null);
      if (clearInput) setInput('');
    } catch (err) {
      if (!mountedRef.current) return;
      const mapped = formatSupportChatError(err);
      setErrorState(mapped);
      setLastFailedPayload(mapped.canRetry ? payload : null);
    } finally {
      if (mountedRef.current) setSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim().slice(0, MAX_CHAT_MESSAGE_LEN);
    if (!trimmed || sending) return;
    const previous = buildPreviousWindow(turns.map((t) => t.userText));
    void sendPayload(
      {
        message: trimmed,
        previous,
        country: 'PK',
        preference,
      },
      trimmed,
      true,
    );
  };

  const handleEndChat = () => {
    clearSessionDisplay();
    addToast({ type: 'info', title: 'Chat session cleared', message: 'No chat history was saved.' });
  };

  if (!isAuthenticated) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 space-y-4">
        <EmptyState
          icon={MessageCircleHeart}
          title="Sign in to open Support Companion"
          body="Nothing typed here is saved after your session ends. Urgent helplines stay open anytime."
        />
        <div className="flex justify-center">
          <Button type="button" size="sm" variant="primary" onClick={() => onNavigateTab('safety')}>
            <HeartHandshake className="w-4 h-4" /> I need help now
          </Button>
        </div>
      </div>
    );
  }

  const adultConsented = !isUnder18 && Boolean(consent?.consented && consent.age_18_confirmed);

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-5 pb-28">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => (onBack ? onBack() : onNavigateTab('wellbeing'))}
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5 rtl-flip" /> Back to Wellbeing
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-white tracking-tight">Support Companion</h1>
            <Badge tone="teal">Session only · Never saved</Badge>
            <Badge tone="neutral">Non-diagnostic</Badge>
          </div>
          <p className="text-xs text-zinc-400">
            Selects reviewed grounding, trusted-person, or directory steps in English, Urdu, or Roman Urdu.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={() => onNavigateTab('breathing')}>
            <Wind className="w-3.5 h-3.5 text-teal-400" /> 2-Min Breathing
          </Button>
          <Button type="button" size="sm" variant="primary" onClick={() => onNavigateTab('safety')}>
            <HeartHandshake className="w-3.5 h-3.5" /> I need help now
          </Button>
          {(turns.length > 0 || input.length > 0 || errorState) && (
            <Button type="button" size="sm" variant="ghost" onClick={handleEndChat}>
              <Eraser className="w-3.5 h-3.5" /> End chat &amp; clear session
            </Button>
          )}
        </div>
      </div>

      {/* First-run scope & boundaries */}
      <GlassCard className="p-4 space-y-2 border-teal-400/25">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-teal-200 inline-flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5" /> How Support Companion works
          </span>
          <span className="text-[11px] text-zinc-400">{WELLBEING_DISCLAIMER[language]}</span>
        </div>
        <ul className="text-xs text-zinc-300 space-y-1 list-disc ps-4">
          <li>Messages stay only in this browser tab for up to 3 recent turns and clear when you leave or end the chat.</li>
          <li>Replies never diagnose medical conditions, prescribe medication, or generate outside links.</li>
          <li>You can decline third-party AI processing at any time and stay on fixed reviewed templates.</li>
        </ul>
      </GlassCard>

      {loading ? (
        <SkeletonCard />
      ) : isUnder18 ? (
        <GlassCard className="p-5 space-y-3 border-amber-400/35 bg-amber-500/10">
          <h2 className="text-sm font-bold text-white">18+ Adult Confirmation Required</h2>
          <p className="text-xs text-zinc-200">
            Support Companion is limited to 18+ accounts. You can still use the 2-minute breathing tool or open verified local helplines anytime.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => onNavigateTab('breathing')}>
              Start 2-Min Breathing
            </Button>
            <Button type="button" size="sm" variant="primary" onClick={() => onNavigateTab('safety')}>
              I need help now
            </Button>
          </div>
        </GlassCard>
      ) : !adultConsented ? (
        <GlassCard className="p-5 space-y-4 border-teal-400/35" data-testid="support-chat-consent-card">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-400" />
            <h2 className="text-sm font-semibold text-white">Before You Start (18+ &amp; Processing Choice)</h2>
          </div>
          <p className="text-xs text-zinc-300 leading-relaxed">
            Choose whether Support Companion stays 100% on local fixed templates or can ask an approved external AI model to pick between reviewed grounding steps (PII such as emails, handles, and phone numbers is removed first; crisis text never leaves the app).
          </p>
          <label className="flex items-start gap-2.5 text-xs text-zinc-100 cursor-pointer">
            <input
              type="checkbox"
              checked={age18Checked}
              onChange={(e) => setAge18Checked(e.target.checked)}
              className="mt-0.5 accent-teal-400"
            />
            <span>I confirm I am 18 or older</span>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={!age18Checked || savingConsent}
              onClick={() => void handleSaveConsentMode(false)}
            >
              Continue with fixed templates only (No external AI)
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={!age18Checked || savingConsent}
              onClick={() => void handleSaveConsentMode(true)}
            >
              <Sparkles className="w-3.5 h-3.5 text-teal-300" /> Allow optional external AI activity selection
            </Button>
          </div>
        </GlassCard>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/60 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-zinc-300">
            <ShieldCheck className="w-4 h-4 text-teal-400" />
            <span>
              Mode:{' '}
              <strong className="text-white">
                {consent?.external_processing
                  ? 'Optional external AI enabled'
                  : 'Fixed templates only (external AI off)'}
              </strong>
            </span>
          </div>
          <button
            type="button"
            disabled={savingConsent}
            onClick={() => void handleSaveConsentMode(!consent?.external_processing)}
            className="text-teal-300 hover:text-teal-200 underline underline-offset-2 text-xs"
          >
            {consent?.external_processing ? 'Turn off external AI' : 'Enable external AI'}
          </button>
        </div>
      )}

      {/* Ephemeral session log */}
      <GlassCard className="p-4 sm:p-5 space-y-4">
        <div
          role="log"
          aria-live="polite"
          aria-label="Support Companion session transcript"
          data-testid="support-chat-log"
          className="space-y-4 min-h-[160px]"
        >
          {turns.length === 0 ? (
            <p className="text-xs text-zinc-400 text-center py-8">
              No chat history is kept. Share a short note below, or tap I need help now anytime.
            </p>
          ) : (
            turns.map((turn) => {
              const safeReply = sanitizeReplyText(turn.response.reply);
              return (
                <div key={turn.id} className="space-y-3">
                  <div className="flex justify-end">
                    <div
                      dir="auto"
                      className="max-w-[85%] rounded-2xl bg-teal-500/20 border border-teal-400/40 px-3.5 py-2 text-xs text-zinc-100"
                    >
                      {turn.userText}
                    </div>
                  </div>

                  <div className="space-y-2">
                    {safeReply && (
                      <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 px-4 py-3 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                          <Badge tone="neutral">
                            {turn.response.ai_assisted ? 'AI-selected activity' : 'Fixed template'}
                          </Badge>
                          {turn.response.activity_id && (
                            <span className="font-mono">{turn.response.activity_id}</span>
                          )}
                        </div>
                        <p dir="auto" className="text-sm text-zinc-100 leading-relaxed">
                          {safeReply}
                        </p>
                      </div>
                    )}

                    <SupportPathwayCard
                      result={turn.response}
                      myPeople={myPeople}
                      language={language}
                      onOpenSafety={() => {
                        clearSessionDisplay();
                        onNavigateTab('safety');
                      }}
                      onOpenBreathing={() => onNavigateTab('breathing')}
                      onOpenDirectory={() => onNavigateTab('directory')}
                      onPauseMusic={() => {
                        pauseSong();
                        addToast({ type: 'info', title: 'Music paused', message: 'Take your time.' });
                      }}
                      onApplyGoal={(g) => {
                        setListeningGoal(g);
                        addToast({ type: 'info', title: 'Queue updated', message: 'Switched upcoming tracks to Help me settle.' });
                      }}
                      onConfirmSafeFollowUp={() =>
                        void sendPayload(
                          {
                            message: 'I am safe right now',
                            previous: [],
                            country: 'PK',
                            safety: 'safe',
                            preference,
                          },
                          'I am safe right now',
                          false,
                        )
                      }
                      onConfirmUrgentFollowUp={() => {
                        pauseSong();
                        clearSessionDisplay();
                        onNavigateTab('safety');
                      }}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Accessible error / retry banner */}
        {errorState && (
          <div
            role="alert"
            data-testid={`support-chat-error-${errorState.kind}`}
            className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100"
          >
            <span>{errorState.message}</span>
            <div className="flex flex-wrap gap-2">
              {errorState.canRetry && lastFailedPayload && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => void sendPayload(lastFailedPayload, lastFailedPayload.message, true)}
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Retry last message
                </Button>
              )}
              <Button type="button" size="sm" variant="primary" onClick={() => onNavigateTab('safety')}>
                Open Safety Help
              </Button>
            </div>
          </div>
        )}

        {/* Composer */}
        <form onSubmit={handleSubmit} className="space-y-3 pt-2 border-t border-zinc-800/80">
          <div role="radiogroup" aria-label="Preferred support focus" className="flex flex-wrap gap-2">
            {(
              [
                { id: 'self', label: 'Self-care' },
                { id: 'friend', label: 'Trusted person' },
                { id: 'professional', label: 'Professional' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={preference === opt.id}
                onClick={() => setPreference(opt.id)}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                  preference === opt.id
                    ? 'border-teal-400 bg-teal-500/20 text-teal-100'
                    : 'border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:border-zinc-600'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            <textarea
              rows={2}
              maxLength={MAX_CHAT_MESSAGE_LEN}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  const trimmed = input.trim().slice(0, MAX_CHAT_MESSAGE_LEN);
                  if (trimmed && !sending) {
                    const previous = buildPreviousWindow(turns.map((t) => t.userText));
                    void sendPayload(
                      { message: trimmed, previous, country: 'PK', preference },
                      trimmed,
                      true,
                    );
                  }
                }
              }}
              dir="auto"
              aria-label="Message Support Companion"
              placeholder="Write a brief thought in English, Urdu, or Roman Urdu (session only, never stored)…"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 py-2.5 text-sm text-zinc-100 outline-none focus:border-teal-400"
            />
            <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
              <span>{input.length}/{MAX_CHAT_MESSAGE_LEN} · Press Enter to send</span>
              <Button type="submit" size="sm" disabled={!input.trim() || sending}>
                <Send className="w-3.5 h-3.5" /> {sending ? 'Sending…' : 'Send'}
              </Button>
            </div>
          </div>
        </form>
      </GlassCard>
    </div>
  );
};
