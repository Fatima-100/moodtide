import React, { useState } from 'react';
import {
  HeartHandshake,
  MessageSquare,
  Pause,
  Phone,
  ShieldAlert,
  Sparkles,
  UserCheck,
  Wind,
  X,
} from 'lucide-react';
import type { WellbeingAssessResponse } from '../lib/api';
import { describeSupportPathway } from '../lib/supportPathways';
import { buildSmsUrl, buildWhatsAppUrl, type TrustedPerson } from '../lib/safetyOffline';
import { Badge, Button, GlassCard } from './ui';

interface SupportPathwayCardProps {
  result: WellbeingAssessResponse;
  myPeople: TrustedPerson[];
  language?: 'en' | 'ur';
  onOpenSafety: () => void;
  onOpenBreathing: () => void;
  onOpenDirectory: () => void;
  onPauseMusic: () => void;
  onConfirmSafeFollowUp?: () => void;
  onConfirmUrgentFollowUp?: () => void;
  onAcceptMusicHandoff?: (goal: 'settle') => Promise<boolean> | void;
  onApplyGoal?: (goal: 'settle') => void;
  onDismiss?: () => void;
}

export const SupportPathwayCard: React.FC<SupportPathwayCardProps> = ({
  result,
  myPeople,
  language = 'en',
  onOpenSafety,
  onOpenBreathing,
  onOpenDirectory,
  onPauseMusic,
  onConfirmSafeFollowUp,
  onConfirmUrgentFollowUp,
  onAcceptMusicHandoff,
  onApplyGoal,
  onDismiss,
}) => {
  const copy = describeSupportPathway(result, language);
  const [confirmingHandoff, setConfirmingHandoff] = useState(false);
  const [handoffState, setHandoffState] = useState<'idle' | 'busy' | 'accepted' | 'declined'>('idle');

  const canOfferMusic =
    !copy.urgent &&
    result.actions.includes('OFFER_MUSIC') &&
    Boolean(onAcceptMusicHandoff || onApplyGoal);

  const handleConfirmHandoff = async () => {
    setHandoffState('busy');
    try {
      const ok = onAcceptMusicHandoff
        ? await onAcceptMusicHandoff('settle')
        : (onApplyGoal?.('settle'), true);
      setHandoffState(ok === false ? 'idle' : 'accepted');
      if (ok !== false) setConfirmingHandoff(false);
    } catch {
      setHandoffState('idle');
    }
  };

  return (
    <GlassCard
      role={copy.urgent ? 'alert' : 'region'}
      aria-live={copy.urgent ? 'assertive' : 'polite'}
      data-testid={`pathway-card-${result.route}`}
      className={`p-5 space-y-4 ${
        copy.urgent
          ? 'border-rose-400/50 bg-rose-950/20'
          : 'border-teal-400/35'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Badge tone={copy.urgent ? 'amber' : 'teal'}>{copy.badge}</Badge>
            <span className="text-[11px] font-mono text-zinc-400">{result.reason_code}</span>
          </div>
          <h3 className="text-base font-bold text-white" dir="auto">
            {copy.title}
          </h3>
        </div>

        {copy.dismissible && onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss support pathway"
            className="rounded-lg p-1.5 text-zinc-400 hover:text-white hover:bg-zinc-800/70 transition"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <p className="text-sm text-zinc-200 leading-relaxed" dir="auto">
        {copy.subtitle}
      </p>

      {/* Route-specific actions */}
      {result.route === 'URGENT_SUPPORT' && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="primary" onClick={onOpenSafety}>
            <HeartHandshake className="w-4 h-4" /> Open Safety &amp; Helplines now
          </Button>
          {result.emergency_number && (
            <a
              href={`tel:${result.emergency_number}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-teal-400/50 bg-teal-500/20 px-3 py-1.5 text-xs font-bold text-teal-100 hover:bg-teal-500/30"
            >
              <Phone className="w-3.5 h-3.5" /> Call {result.emergency_number}
            </a>
          )}
        </div>
      )}

      {result.route === 'CLARIFY_SAFETY' && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="primary"
            onClick={onConfirmUrgentFollowUp || onOpenSafety}
          >
            <HeartHandshake className="w-4 h-4" /> Yes, show urgent support now
          </Button>
          {onConfirmSafeFollowUp && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={onConfirmSafeFollowUp}
            >
              No, I am safe right now
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" onClick={onOpenSafety}>
            Open Verified Helplines
          </Button>
        </div>
      )}

      {result.route === 'SELF_CARE' && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="primary" onClick={onOpenBreathing}>
            <Wind className="w-3.5 h-3.5" /> Start 2-Min Breathing
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={onPauseMusic}>
            <Pause className="w-3.5 h-3.5" /> Pause music for quiet time
          </Button>
          {canOfferMusic && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={handoffState === 'busy'}
              onClick={() => {
                setHandoffState('idle');
                setConfirmingHandoff(true);
              }}
            >
              <Sparkles className="w-3.5 h-3.5 text-teal-300" /> Play a settling mix
            </Button>
          )}
          {onDismiss && (
            <Button type="button" size="sm" variant="ghost" onClick={onDismiss}>
              Dismiss
            </Button>
          )}
        </div>
      )}

      {result.route === 'TALK_TO_FRIEND' && (
        <div className="space-y-3">
          {myPeople.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs text-zinc-400">
                Your on-device My People contacts (review any draft before sending):
              </p>
              <div className="space-y-2">
                {myPeople.map((person) => (
                  <div
                    key={person.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/60 px-3 py-2"
                  >
                    <span className="text-xs font-medium text-white">{person.name}</span>
                    <div className="flex flex-wrap gap-1.5">
                      <a
                        href={`tel:${person.phone.replace(/[^\d+]/g, '')}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-800"
                      >
                        <Phone className="w-3 h-3" /> Call
                      </a>
                      <a
                        href={buildSmsUrl(person.phone)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-800"
                      >
                        <MessageSquare className="w-3 h-3" /> SMS
                      </a>
                      <a
                        href={buildWhatsAppUrl(person.phone)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-xs text-emerald-200 hover:bg-emerald-500/25"
                      >
                        WhatsApp
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-zinc-400">
              Add someone you trust in My People below or open Safety Help for immediate contacts.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="primary" onClick={onOpenSafety}>
              <HeartHandshake className="w-3.5 h-3.5" /> Open Safety &amp; My People
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={onOpenBreathing}>
              <Wind className="w-3.5 h-3.5" /> Start 2-Min Breathing
            </Button>
            {canOfferMusic && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={handoffState === 'busy'}
                onClick={() => {
                  setHandoffState('idle');
                  setConfirmingHandoff(true);
                }}
              >
                <Sparkles className="w-3.5 h-3.5 text-teal-300" /> Play a settling mix
              </Button>
            )}
            {onDismiss && (
              <Button type="button" size="sm" variant="ghost" onClick={onDismiss}>
                Dismiss
              </Button>
            )}
          </div>
        </div>
      )}

      {result.route === 'PROFESSIONAL_SUPPORT' && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="primary" onClick={onOpenDirectory}>
            <UserCheck className="w-3.5 h-3.5" /> Open Professional Directory
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={onOpenSafety}>
            <HeartHandshake className="w-3.5 h-3.5" /> Open Verified Helplines
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={onOpenBreathing}>
            <Wind className="w-3.5 h-3.5" /> Start 2-Min Breathing
          </Button>
          {canOfferMusic && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={handoffState === 'busy'}
              onClick={() => {
                setHandoffState('idle');
                setConfirmingHandoff(true);
              }}
            >
              <Sparkles className="w-3.5 h-3.5 text-teal-300" /> Play a settling mix
            </Button>
          )}
          {onDismiss && (
            <Button type="button" size="sm" variant="ghost" onClick={onDismiss}>
              Dismiss
            </Button>
          )}
        </div>
      )}

      {confirmingHandoff && canOfferMusic && (
        <div
          role="region"
          aria-live="polite"
          data-testid="music-handoff-confirm"
          className="rounded-xl border border-teal-400/40 bg-teal-950/30 p-3.5 space-y-2.5 text-xs text-zinc-200"
        >
          <p>
            Confirm goal: <strong className="text-white">Help me settle</strong>. Only this listening goal is sent to update your upcoming queue — no chat text, scores, or wellbeing history is shared.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="primary"
              disabled={handoffState === 'busy'}
              onClick={() => void handleConfirmHandoff()}
            >
              {handoffState === 'busy' ? 'Updating queue…' : 'Confirm & update queue'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setConfirmingHandoff(false);
                setHandoffState('declined');
              }}
            >
              No thanks, keep current queue
            </Button>
          </div>
        </div>
      )}

      {handoffState === 'accepted' && !confirmingHandoff && (
        <p role="status" aria-live="polite" className="text-xs text-teal-300 font-medium">
          Upcoming queue updated to Help me settle.
        </p>
      )}
      {handoffState === 'declined' && !confirmingHandoff && (
        <p role="status" aria-live="polite" className="text-xs text-zinc-400">
          Music queue left unchanged.
        </p>
      )}

      <p className="text-[11px] text-zinc-400 inline-flex items-center gap-1.5" dir="auto">
        <ShieldAlert className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
        <span>{copy.disclaimer}</span>
      </p>
    </GlassCard>
  );
};
