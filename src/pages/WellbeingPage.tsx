import React, { useEffect, useState } from 'react';
import {
  HeartHandshake, ShieldCheck, Users, Trash2, Plus, Wind, Lock, ClipboardCheck, Download,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  ApiError,
  profileApi,
  wellbeingApi,
  type GentleCheckResult,
  type KindnessSuggestion,
  type QuestionnaireResult,
  type WellbeingAssessResponse,
  type WellbeingCheckSummary,
  type WellbeingConsent,
} from '../lib/api';
import { SupportPathwayCard } from '../components/SupportPathwayCard';
import {
  loadMyPeople,
  MAX_MY_PEOPLE,
  saveMyPeople,
  type TrustedPerson,
} from '../lib/safetyOffline';
import {
  FREQ_OPTIONS,
  GAD2_QUESTIONS,
  GAD7_QUESTIONS,
  GENTLE_QUESTIONS,
  PHQ2_QUESTIONS,
  PHQ9_QUESTIONS,
  WELLBEING_DISCLAIMER,
} from '../lib/wellbeingQuestions';
import { isUnder18AgeBand } from '../lib/passwordStrength';
import { useI18n } from '../i18n';
import { Badge, Button, EmptyState, GlassCard, SkeletonCard } from '../components/ui';
import { COPY } from '../copy';

interface WellbeingPageProps {
  onNavigateTab: (tab: string) => void;
}

type Level2Kind = 'phq2' | 'phq9' | 'gad2' | 'gad7';

export const WellbeingPage: React.FC<WellbeingPageProps> = ({ onNavigateTab }) => {
  const { isAuthenticated, addToast, pauseSong, setListeningGoal } = useApp();
  const { language } = useI18n();

  // Guided Support Pathways (B7)
  const [assessSafety, setAssessSafety] = useState<'safe' | 'unsure' | 'unsafe'>('safe');
  const [assessPref, setAssessPref] = useState<'self' | 'friend' | 'professional'>('self');
  const [assessDailyImpact, setAssessDailyImpact] = useState(false);
  const [assessIsolated, setAssessIsolated] = useState(false);
  const [assessNote, setAssessNote] = useState('');
  const [assessBusy, setAssessBusy] = useState(false);
  const [assessRes, setAssessRes] = useState<WellbeingAssessResponse | null>(null);
  const [assessConsentMissing, setAssessConsentMissing] = useState(false);
  const [assessOffline, setAssessOffline] = useState(false);

  const [loading, setLoading] = useState(true);
  const [isUnder18, setIsUnder18] = useState(false);
  const [consent, setConsent] = useState<WellbeingConsent | null>(null);
  const [age18Checked, setAge18Checked] = useState(false);
  const [keepRaw, setKeepRaw] = useState(false);
  const [calmerMusic, setCalmerMusic] = useState(false);
  const [savingConsent, setSavingConsent] = useState(false);

  // On-device "My People" (never sent to backend)
  const [myPeople, setMyPeople] = useState<TrustedPerson[]>(() => loadMyPeople());
  const [personName, setPersonName] = useState('');
  const [personPhone, setPersonPhone] = useState('');

  // Level 1 Gentle Check (4 questions, 1..5)
  const [gentleVals, setGentleVals] = useState({ sleep: 3, energy: 3, connection: 3, overwhelmed: 2 });
  const [gentleRes, setGentleRes] = useState<GentleCheckResult | null>(null);
  const [submittingGentle, setSubmittingGentle] = useState(false);

  // Level 2 Opt-in PHQ/GAD (18+ only)
  const [activeL2, setActiveL2] = useState<Level2Kind | null>(null);
  const [l2Answers, setL2Answers] = useState<number[]>([]);
  const [l2Res, setL2Res] = useState<QuestionnaireResult | null>(null);
  const [submittingL2, setSubmittingL2] = useState(false);

  // History & Suggestions
  const [history, setHistory] = useState<WellbeingCheckSummary[]>([]);
  const [suggestions, setSuggestions] = useState<KindnessSuggestion[]>([]);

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
      wellbeingApi.history().catch(() => ({ count: 0, checks: [], disclaimer: '' })),
      wellbeingApi.suggestions().catch(() => ({ count: 0, suggestions: [] })),
    ])
      .then(([prof, c, h, s]) => {
        if (!active) return;
        const under = Boolean(prof?.is_under_18 || isUnder18AgeBand(prof?.age_band));
        setIsUnder18(under);
        if (c) {
          setConsent(c);
          setAge18Checked(under ? false : Boolean(c.age_18_confirmed));
          setKeepRaw(Boolean(c.keep_raw_answers));
          setCalmerMusic(Boolean(c.use_for_calmer_music));
        }
        setHistory(Array.isArray(h?.checks) ? h.checks : []);
        setSuggestions(Array.isArray(s?.suggestions) ? s.suggestions : []);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isAuthenticated]);

  const handleSaveConsent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingConsent) return;
    setSavingConsent(true);
    try {
      const saved = await wellbeingApi.saveConsent({
        age_18_confirmed: isUnder18 ? false : age18Checked,
        keep_raw_answers: keepRaw,
        use_for_calmer_music: calmerMusic,
      });
      setConsent({ ...saved, consented: true });
      setAssessConsentMissing(false);
      addToast({ type: 'success', title: 'Preferences saved', message: 'Your wellbeing consent settings are active.' });
    } catch {
      addToast({ type: 'error', title: 'Could not save', message: COPY.errors.friendlySave });
    } finally {
      setSavingConsent(false);
    }
  };

  const runSupportAssessment = async (overrideSafety?: 'safe' | 'unsure' | 'unsafe', omitText = false) => {
    if (assessBusy) return;
    const safetyChoice = overrideSafety ?? assessSafety;
    const noteText = omitText ? '' : assessNote.trim();
    setAssessConsentMissing(false);
    setAssessOffline(false);

    // Immediate client safeguard when user explicitly selects urgent danger
    if (safetyChoice === 'unsafe') {
      pauseSong();
      setAssessNote('');
      setAssessRes(null);
      onNavigateTab('safety');
      return;
    }

    setAssessBusy(true);
    try {
      const res = await wellbeingApi.assess({
        safety: safetyChoice,
        country: 'PK',
        preference: assessPref,
        daily_life_affected: assessDailyImpact || undefined,
        isolated: assessIsolated || undefined,
        text: noteText ? noteText : undefined,
      });

      if (res.route === 'URGENT_SUPPORT' || (res.safety_triggered && res.route !== 'CLARIFY_SAFETY')) {
        pauseSong();
        setAssessNote('');
        setAssessRes(null);
        onNavigateTab('safety');
        return;
      }

      if (res.route === 'CLARIFY_SAFETY') {
        pauseSong();
      }
      setAssessRes(res);
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 403) {
        setAssessConsentMissing(true);
        setAssessRes(null);
      } else {
        setAssessOffline(true);
        setAssessRes(null);
      }
    } finally {
      setAssessBusy(false);
    }
  };

  const handleAssessSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runSupportAssessment();
  };

  const handleExportWellbeing = async () => {
    try {
      const data = await wellbeingApi.exportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `moodtide-wellbeing-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      addToast({ type: 'success', title: 'Wellbeing export downloaded', message: 'Your private archive was saved.' });
    } catch {
      addToast({ type: 'error', title: 'Export failed', message: COPY.errors.friendlyLoad });
    }
  };

  const handleRevokeWellbeing = async () => {
    try {
      await wellbeingApi.deleteData();
      setConsent({ consented: false, age_18_confirmed: false, keep_raw_answers: false, use_for_calmer_music: false });
      setAge18Checked(false);
      setKeepRaw(false);
      setCalmerMusic(false);
      setHistory([]);
      setSuggestions([]);
      setGentleRes(null);
      setL2Res(null);
      setAssessRes(null);
      addToast({ type: 'info', title: 'Consent revoked & data deleted', message: 'All wellbeing summaries and consent were removed.' });
    } catch {
      addToast({ type: 'error', title: 'Could not delete wellbeing data', message: COPY.errors.friendlySave });
    }
  };

  const handleAddPerson = (e: React.FormEvent) => {
    e.preventDefault();
    if (!personName.trim() || !personPhone.trim() || myPeople.length >= MAX_MY_PEOPLE) return;
    const next = saveMyPeople([
      ...myPeople,
      { id: `mp_${Date.now()}`, name: personName.trim(), phone: personPhone.trim() },
    ]);
    setMyPeople(next);
    setPersonName('');
    setPersonPhone('');
  };

  const handleRemovePerson = (id: string) => {
    const next = saveMyPeople(myPeople.filter((p) => p.id !== id));
    setMyPeople(next);
  };

  const handleSubmitGentle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingGentle) return;
    setSubmittingGentle(true);
    try {
      const res = await wellbeingApi.submitGentle(gentleVals);
      setGentleRes(res);
      const [h, s] = await Promise.all([
        wellbeingApi.history().catch(() => null),
        wellbeingApi.suggestions().catch(() => null),
      ]);
      if (h?.checks) setHistory(h.checks);
      if (s?.suggestions) setSuggestions(s.suggestions);
    } catch {
      addToast({ type: 'error', title: 'Check-in unavailable', message: COPY.errors.friendlySave });
    } finally {
      setSubmittingGentle(false);
    }
  };

  const startLevel2 = (kind: Level2Kind) => {
    if (isUnder18 || !consent?.age_18_confirmed) return;
    const count = kind === 'phq9' ? 9 : kind === 'gad7' ? 7 : 2;
    setActiveL2(kind);
    setL2Answers(Array.from({ length: count }, () => 0));
    setL2Res(null);
  };

  const handleSubmitLevel2 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeL2 || submittingL2) return;
    // Hard client-side safety intercept for PHQ-9 Q9 (index 8) > 0
    if (activeL2 === 'phq9' && Number(l2Answers[8] || 0) > 0) {
      onNavigateTab('safety');
      return;
    }
    setSubmittingL2(true);
    try {
      const res = await wellbeingApi.submitQuestionnaire({
        level: activeL2,
        answers: l2Answers,
        country: 'PK',
      });
      if (res.safety_triggered) {
        onNavigateTab('safety');
        return;
      }
      setL2Res(res);
      setActiveL2(null);
      const [h, s] = await Promise.all([
        wellbeingApi.history().catch(() => null),
        wellbeingApi.suggestions().catch(() => null),
      ]);
      if (h?.checks) setHistory(h.checks);
      if (s?.suggestions) setSuggestions(s.suggestions);
    } catch {
      addToast({ type: 'error', title: 'Could not save check-in', message: COPY.errors.friendlySave });
    } finally {
      setSubmittingL2(false);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12">
        <EmptyState
          icon={HeartHandshake}
          title="Sign in to access Wellbeing Check"
          body="Your reflections, My People contacts, and check-ins stay private and optional."
        />
      </div>
    );
  }

  const l2Questions =
    activeL2 === 'phq2'
      ? PHQ2_QUESTIONS
      : activeL2 === 'phq9'
      ? PHQ9_QUESTIONS
      : activeL2 === 'gad2'
      ? GAD2_QUESTIONS
      : activeL2 === 'gad7'
      ? GAD7_QUESTIONS
      : [];

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6 pb-28">
      {/* Header + Immediate Help button */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Wellbeing Check</h1>
          <p className="text-xs text-zinc-400 mt-1">
            Opt-in weekly reflection &amp; gentle support tools — strictly private to you.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={() => onNavigateTab('support-chat')}>
            Support Companion
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => onNavigateTab('directory')}>
            Directory
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => onNavigateTab('breathing')}>
            <Wind className="w-3.5 h-3.5 text-teal-400" /> 2-Min Breathing
          </Button>
          <Button type="button" size="sm" variant="primary" onClick={() => onNavigateTab('safety')}>
            <HeartHandshake className="w-3.5 h-3.5" /> I need help now
          </Button>
        </div>
      </div>

      {/* Persistent Non-Diagnosis Disclaimer */}
      <GlassCard className="p-3.5 border-amber-400/30 bg-amber-500/10 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100">
        <span>{WELLBEING_DISCLAIMER[language]}</span>
        <Badge tone="neutral">Non-diagnostic</Badge>
      </GlassCard>

      {/* B7: Guided Support Pathway Routing (No assessment stored) */}
      <GlassCard className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white">Check What Support Fits Right Now</h2>
            <p className="text-xs text-zinc-400">
              Guides you toward self-care, someone you trust, or professional support without diagnosing or saving notes.
            </p>
          </div>
          <Badge tone="neutral">Private · Not stored</Badge>
        </div>

        <form onSubmit={handleAssessSubmit} className="space-y-3 text-xs text-zinc-200">
          <div role="radiogroup" aria-label="Safety status" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(
              [
                { id: 'safe', label: 'I am safe right now' },
                { id: 'unsure', label: "I'm not sure" },
                { id: 'unsafe', label: 'I need urgent help right now' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={assessSafety === opt.id}
                onClick={() => setAssessSafety(opt.id)}
                className={`rounded-xl border px-3 py-2 text-xs font-medium text-start transition ${
                  assessSafety === opt.id
                    ? opt.id === 'unsafe'
                      ? 'border-rose-400 bg-rose-500/20 text-rose-100'
                      : 'border-teal-400 bg-teal-500/20 text-teal-100'
                    : 'border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:border-zinc-600'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div role="radiogroup" aria-label="Preferred support type" className="flex flex-wrap gap-2">
            {(
              [
                { id: 'self', label: 'Self-care & grounding' },
                { id: 'friend', label: 'Talk to someone I trust' },
                { id: 'professional', label: 'Professional support' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={assessPref === opt.id}
                onClick={() => setAssessPref(opt.id)}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  assessPref === opt.id
                    ? 'border-teal-400 bg-teal-500/20 text-teal-100'
                    : 'border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:border-zinc-600'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={assessDailyImpact}
                onChange={(e) => setAssessDailyImpact(e.target.checked)}
                className="accent-teal-400"
              />
              <span>Day-to-day routines feel affected</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={assessIsolated}
                onChange={(e) => setAssessIsolated(e.target.checked)}
                className="accent-teal-400"
              />
              <span>Feeling disconnected or alone</span>
            </label>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              maxLength={500}
              value={assessNote}
              onChange={(e) => setAssessNote(e.target.value)}
              aria-label="Optional context (English, Urdu, or Roman Urdu — never saved)"
              placeholder="Optional note (English / Urdu / Roman Urdu) — never saved to your account"
              dir="auto"
              className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-teal-400"
            />
            <Button type="submit" size="sm" disabled={assessBusy}>
              {assessBusy ? 'Checking…' : 'Find support pathway'}
            </Button>
          </div>
        </form>

        {assessConsentMissing && (
          <div
            data-testid="missing-consent-notice"
            role="status"
            className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100"
          >
            <span>Please review and save your wellbeing consent below before running a personalized pathway check. You can still reach help anytime.</span>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => document.getElementById('wellbeing-consent-section')?.scrollIntoView({ behavior: 'smooth' })}
              >
                Review consent settings
              </Button>
              <Button type="button" size="sm" variant="primary" onClick={() => onNavigateTab('safety')}>
                I need help now
              </Button>
            </div>
          </div>
        )}

        {assessOffline && (
          <div
            role="status"
            className="rounded-xl border border-zinc-700 bg-zinc-900/80 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-200"
          >
            <span>Could not reach support routing online right now. Verified offline helplines are always available.</span>
            <Button type="button" size="sm" variant="primary" onClick={() => onNavigateTab('safety')}>
              Open Offline Safety Help
            </Button>
          </div>
        )}

        {assessRes && (
          <SupportPathwayCard
            result={assessRes}
            myPeople={myPeople}
            language={language}
            onOpenSafety={() => onNavigateTab('safety')}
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
            onConfirmSafeFollowUp={() => void runSupportAssessment('safe', true)}
            onConfirmUrgentFollowUp={() => {
              pauseSong();
              setAssessNote('');
              setAssessRes(null);
              onNavigateTab('safety');
            }}
            onDismiss={() => setAssessRes(null)}
          />
        )}
      </GlassCard>

      {loading ? (
        <SkeletonCard />
      ) : (
        <>
          {/* B80: Opt-In Consent & 18+ Gate */}
          <GlassCard id="wellbeing-consent-section" className="p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-teal-400" />
                <h2 className="text-sm font-semibold text-white">Your Privacy &amp; Consent</h2>
              </div>
              {consent?.consented && <Badge tone="teal">Consent saved</Badge>}
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Only you can see your check-in results. Summaries are private, optional, and you can delete everything in one tap anytime from Privacy &amp; Data.
            </p>

            {isUnder18 && (
              <p className="rounded-xl border border-teal-400/30 bg-teal-500/10 px-3 py-2 text-xs text-teal-100">
                Lighter mode active: Level 1 Gentle Check &amp; Breathing Break are open to you; Level 2 questionnaires stay hidden for listeners under 18.
              </p>
            )}

            <form onSubmit={handleSaveConsent} className="space-y-2.5 text-xs text-zinc-200">
              {!isUnder18 && (
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={age18Checked}
                    onChange={(e) => setAge18Checked(e.target.checked)}
                    className="mt-0.5 accent-teal-400"
                  />
                  <span>I confirm I am 18 or older (unlocks optional Level 2 PHQ/GAD check-ins)</span>
                </label>
              )}

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={keepRaw}
                  onChange={(e) => setKeepRaw(e.target.checked)}
                  className="mt-0.5 accent-teal-400"
                />
                <span>Keep my raw answers (off by default — when unchecked, only your band/score summary is saved)</span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={calmerMusic}
                  onChange={(e) => setCalmerMusic(e.target.checked)}
                  className="mt-0.5 accent-teal-400"
                />
                <span>Use check-ins to bias my Home mix toward calmer music when things feel heavy</span>
              </label>

              <div className="pt-1 flex flex-wrap items-center gap-2">
                <Button type="submit" size="sm" disabled={savingConsent}>
                  {savingConsent ? 'Saving…' : consent?.consented ? 'Update consent settings' : 'Accept & continue'}
                </Button>
                {consent?.consented && (
                  <>
                    <Button type="button" size="sm" variant="secondary" onClick={() => void handleExportWellbeing()}>
                      <Download className="w-3.5 h-3.5" /> Export my wellbeing data (JSON)
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => void handleRevokeWellbeing()}>
                      <Trash2 className="w-3.5 h-3.5" /> Revoke consent &amp; delete data
                    </Button>
                  </>
                )}
              </div>
            </form>
          </GlassCard>

          {/* B80: On-device "My People" Contacts (max 3) */}
          <GlassCard className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-teal-400" />
                <h2 className="text-sm font-semibold text-white">My People (Up to 3 trusted contacts)</h2>
              </div>
              <Badge tone="neutral" className="inline-flex items-center gap-1">
                <Lock className="w-3 h-3" /> Stored only on this device
              </Badge>
            </div>
            <p className="text-xs text-zinc-400">
              Never uploaded to MoodTide servers. Used only when you choose to message someone you trust on the Safety page.
            </p>

            {myPeople.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {myPeople.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/60 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white truncate">{p.name}</p>
                      <p className="text-[11px] font-mono text-zinc-400 truncate">{p.phone}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemovePerson(p.id)}
                      aria-label={`Remove ${p.name}`}
                      className="p-1 text-zinc-500 hover:text-rose-300"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {myPeople.length < MAX_MY_PEOPLE && (
              <form onSubmit={handleAddPerson} className="flex flex-col sm:flex-row gap-2">
                <input
                  value={personName}
                  onChange={(e) => setPersonName(e.target.value)}
                  maxLength={60}
                  placeholder="Name (e.g. Amna / Bhai)"
                  aria-label="Trusted contact name"
                  className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-teal-400"
                />
                <input
                  value={personPhone}
                  onChange={(e) => setPersonPhone(e.target.value)}
                  maxLength={30}
                  placeholder="Phone / WhatsApp (e.g. +923001234567)"
                  aria-label="Trusted contact phone"
                  className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-teal-400"
                />
                <Button type="submit" size="sm" variant="secondary" disabled={!personName.trim() || !personPhone.trim()}>
                  <Plus className="w-3.5 h-3.5" /> Add
                </Button>
              </form>
            )}
          </GlassCard>

          {/* B81: Level 1 Gentle Weekly Check (unlocked once consented) */}
          {consent?.consented && (
            <GlassCard className="p-5 space-y-4">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-teal-400" />
                <h2 className="text-sm font-semibold text-white">Level 1: Weekly Gentle Check</h2>
              </div>

              <form onSubmit={handleSubmitGentle} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {GENTLE_QUESTIONS.map((q) => (
                    <div key={q.key} className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5 space-y-2">
                      <p className="text-xs font-medium text-zinc-100 ct-urdu-leading" dir="auto">
                        {language === 'ur' ? q.ur : q.en}
                      </p>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                        <span>{q.lowLabel}</span>
                        <span className="font-mono text-teal-300">{gentleVals[q.key]} / 5</span>
                        <span>{q.highLabel}</span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={5}
                        step={1}
                        aria-label={q.en}
                        value={gentleVals[q.key]}
                        onChange={(e) => setGentleVals((v) => ({ ...v, [q.key]: Number(e.target.value) }))}
                        className="w-full accent-teal-400 cursor-pointer"
                      />
                    </div>
                  ))}
                </div>
                <Button type="submit" size="sm" disabled={submittingGentle}>
                  {submittingGentle ? 'Saving…' : 'Save gentle check'}
                </Button>
              </form>

              {gentleRes && (
                <div className="rounded-2xl border border-teal-400/35 bg-teal-500/10 p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-bold text-white">{gentleRes.label}</p>
                    <Badge tone="teal">Score {gentleRes.score} / 16</Badge>
                  </div>
                  <p className="text-xs text-zinc-200">{gentleRes.summary}</p>
                  {gentleRes.offer_level_2 && !isUnder18 && consent.age_18_confirmed && (
                    <p className="text-xs text-teal-200">
                      Since recent weeks felt heavier, the optional Level 2 check-in below is available whenever you wish.
                    </p>
                  )}
                </div>
              )}
            </GlassCard>
          )}

          {/* B81: Level 2 Opt-In Standard Questionnaires (18+ ONLY) */}
          {!isUnder18 && consent?.consented && consent.age_18_confirmed && (
            <GlassCard className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-white">Level 2: Standard Self-Reflection (18+ Opt-In)</h2>
                  <p className="text-xs text-zinc-400">{WELLBEING_DISCLAIMER[language]}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="secondary" onClick={() => startLevel2('phq2')}>
                    Low-Mood Check (PHQ-2)
                  </Button>
                  <Button type="button" size="sm" variant="secondary" onClick={() => startLevel2('gad2')}>
                    Worry Check (GAD-2)
                  </Button>
                </div>
              </div>

              {activeL2 && (
                <form onSubmit={handleSubmitLevel2} className="space-y-4 pt-2 border-t border-zinc-800">
                  <p className="text-xs font-semibold uppercase tracking-wider text-teal-300">
                    Over the last 2 weeks, how often have you felt bothered by the following?
                  </p>
                  <div className="space-y-3">
                    {l2Questions.map((q, idx) => (
                      <div key={idx} className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5 space-y-2.5">
                        <p className="text-xs font-medium text-white ct-urdu-leading" dir="auto">
                          {idx + 1}. {language === 'ur' ? q.ur : q.en}
                        </p>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          {FREQ_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() =>
                                setL2Answers((prev) => {
                                  const next = [...prev];
                                  next[idx] = opt.value;
                                  return next;
                                })
                              }
                              className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium text-start transition ${
                                l2Answers[idx] === opt.value
                                  ? 'border-teal-400 bg-teal-500/20 text-teal-100'
                                  : 'border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:border-zinc-600'
                              }`}
                              dir="auto"
                            >
                              {language === 'ur' ? opt.ur : opt.en}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Button type="submit" size="sm" disabled={submittingL2}>
                      {submittingL2 ? 'Reviewing…' : 'See reflection summary'}
                    </Button>
                    <Button type="button" size="sm" variant="secondary" onClick={() => setActiveL2(null)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              )}

              {l2Res && !l2Res.safety_triggered && (
                <div className="rounded-2xl border border-zinc-700 bg-zinc-950/70 p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-white">Reflection Summary ({l2Res.level?.toUpperCase()})</p>
                    <Badge tone="teal">Score {l2Res.score}</Badge>
                  </div>
                  <p className="text-xs text-zinc-200">{l2Res.summary}</p>
                  {l2Res.disclaimer && <p className="text-[11px] text-zinc-400">{l2Res.disclaimer}</p>}
                  {l2Res.needs_full_check && l2Res.next_level && (
                    <Button type="button" size="sm" variant="secondary" onClick={() => startLevel2(l2Res.next_level!)}>
                      Continue with fuller {l2Res.next_level.toUpperCase()} reflection
                    </Button>
                  )}
                </div>
              )}
            </GlassCard>
          )}

          {/* B82: Gentle Kindness Suggestion Cards (at most 2) */}
          {suggestions.length > 0 && (
            <section className="space-y-3" aria-label="Kindness suggestions">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">Kindness Suggestions for You</h2>
                <span className="text-[11px] text-zinc-400">Practical, optional ideas</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {suggestions.slice(0, 2).map((card) => {
                  const actionLabel =
                    card.action_type === 'my_people'
                      ? 'Open My People & Safety'
                      : card.action_type === 'breathing'
                      ? 'Start 2-Min Breathing'
                      : card.action_type === 'directory'
                      ? 'Open Directory'
                      : card.action_type === 'sleep_mode'
                      ? 'Open Sleep & Now Playing'
                      : 'Open Mixes';

                  const runCardAction = () => {
                    if (card.action_type === 'my_people') onNavigateTab('safety');
                    else if (card.action_type === 'breathing') onNavigateTab('breathing');
                    else if (card.action_type === 'directory') onNavigateTab('directory');
                    else onNavigateTab('player');
                  };

                  const dismissCard = async (mode: 'snooze' | 'never') => {
                    setSuggestions((prev) => prev.filter((x) => x.key !== card.key));
                    try {
                      await wellbeingApi.dismissSuggestion(card.key, mode);
                    } catch {
                      // keep dismissed visually
                    }
                  };

                  return (
                    <GlassCard key={card.key} className="p-5 flex flex-col justify-between gap-4 border-teal-400/25">
                      <div className="space-y-1.5">
                        <h3 className="text-sm font-bold text-white">{card.title}</h3>
                        <p className="text-xs text-zinc-300 leading-relaxed">{card.body}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button type="button" size="sm" onClick={runCardAction}>
                          {actionLabel}
                        </Button>
                        <Button type="button" size="sm" variant="secondary" onClick={() => void dismissCard('snooze')}>
                          Not now
                        </Button>
                        <button
                          type="button"
                          onClick={() => void dismissCard('never')}
                          className="text-[11px] text-zinc-400 hover:text-zinc-200 underline ms-auto"
                        >
                          Don&apos;t suggest this again
                        </button>
                      </div>
                    </GlassCard>
                  );
                })}
              </div>
            </section>
          )}

          {/* Past Summaries */}
          {history.length > 0 && (
            <GlassCard className="p-5 space-y-3">
              <h2 className="text-sm font-semibold text-white">Recent Private Summaries</h2>
              <div className="space-y-2">
                {history.slice(0, 6).map((c) => (
                  <div
                    key={c.check_id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/50 px-3.5 py-2 text-xs"
                  >
                    <span className="text-zinc-300 font-medium">{c.level.toUpperCase()}</span>
                    <span className="text-zinc-400">{c.band ? c.band.replace(/_/g, ' ') : 'recorded'}</span>
                    <span className="text-zinc-500 font-mono">{new Date(c.created_at).toLocaleDateString()}</span>
                  </div>
                ))}
              </div>
            </GlassCard>
          )}
        </>
      )}
    </div>
  );
};
