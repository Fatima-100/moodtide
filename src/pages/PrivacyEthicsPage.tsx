import React from 'react';
import { ShieldCheck, Lock, HeartHandshake, Cpu, Phone, SlidersHorizontal } from 'lucide-react';
import { GlassCard, Button } from '../components/ui';

interface PrivacyEthicsPageProps {
  onOpenPrivacy: () => void;
  onOpenSafety: () => void;
}

export const PrivacyEthicsPage: React.FC<PrivacyEthicsPageProps> = ({
  onOpenPrivacy,
  onOpenSafety,
}) => {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl sm:text-3xl font-bold text-white flex items-center gap-2.5">
          <ShieldCheck className="w-7 h-7 text-teal-400" />
          Privacy, Safety &amp; Ethics
        </h1>
        <p className="text-sm text-zinc-400">
          Plain-language commitments for how MoodTide protects listeners under 18, handles wellbeing
          reflections, explains AI choices, and puts your data under your control.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <GlassCard className="p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-teal-300 font-semibold text-sm">
            <Lock className="w-4 h-4" />
            Under-18 Protections
          </div>
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            Accounts in the <code className="text-teal-300">under_18</code> age band cannot be looked
            up by strangers, cannot publish public playlists, and are automatically gated out of
            Level 2 PHQ/GAD wellbeing questionnaires while keeping full access to calming audio and
            crisis helplines.
          </p>
        </GlassCard>

        <GlassCard className="p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-emerald-300 font-semibold text-sm">
            <HeartHandshake className="w-4 h-4" />
            Non-Diagnostic Wellbeing Policy
          </div>
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            MoodTide check-ins, reflections, and optional self-checks are gentle mindfulness tools
            — never a clinical or medical diagnosis. Raw questionnaire answers are not stored unless
            you explicitly opt in, and all wellbeing history can be erased in one tap.
          </p>
        </GlassCard>

        <GlassCard className="p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-amber-300 font-semibold text-sm">
            <Phone className="w-4 h-4" />
            Zero-Analytics Crisis Safety Screen
          </div>
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            The Crisis Safety Screen (Rescue 1122, Umang Pakistan 0311-7786264, Rozan, Taskeen, and
            on-device My People contacts) is statically precached inside the PWA so it opens offline
            immediately, pauses music playback, and sends zero analytics or tracking events.
          </p>
        </GlassCard>

        <GlassCard className="p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-sky-300 font-semibold text-sm">
            <Cpu className="w-4 h-4" />
            AI Transparency &amp; Control
          </div>
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            Every recommendation carries a plain-language reason chip and <strong>More / Less like this</strong>{' '}
            controls. Voice check-ins transcribe speech on-device first, only optional text is sent to
            detect mood, and you can export all your JSON data or delete your account anytime.
          </p>
        </GlassCard>
      </div>

      <GlassCard className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-teal-400" />
            Manage your data or reach immediate help
          </h2>
          <p className="text-xs text-zinc-400">
            Pause history, hide inferred styles, download JSON, or open offline emergency resources.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button variant="secondary" onClick={onOpenPrivacy}>
            Privacy &amp; Data Dashboard
          </Button>
          <Button onClick={onOpenSafety}>I need help now</Button>
        </div>
      </GlassCard>
    </div>
  );
};
