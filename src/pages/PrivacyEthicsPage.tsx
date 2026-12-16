import React from 'react';
import { ShieldCheck, Lock, HeartHandshake, Cpu, Phone, SlidersHorizontal, Camera, Users } from 'lucide-react';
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

        <GlassCard className="p-5 space-y-3 md:col-span-2" data-testid="face-mood-privacy-rules">
          <div className="flex items-center gap-2 text-cyan-300 font-semibold text-sm">
            <Camera className="w-4 h-4" />
            Face Mood DJ — On-Device Camera Privacy Rules (English &amp; اردو)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs sm:text-sm text-zinc-300 leading-relaxed">
            <ul className="list-disc pl-5 space-y-1.5">
              <li><strong>Asks every time:</strong> Camera access requires your explicit permission before each session.</li>
              <li><strong>No pictures saved or sent:</strong> Expressions are read locally on your device; only a mood label and energy number are sent when you confirm.</li>
              <li><strong>No identifying people &amp; no recording:</strong> Zero face recognition, zero video recording, and the camera turns off immediately when you leave.</li>
              <li><strong>18+ &amp; opt-in only:</strong> Off by default for <code className="text-teal-300">under_18</code> accounts and anyone who has not accepted the camera notice.</li>
            </ul>
            <ul dir="rtl" lang="ur" className="list-disc pr-5 space-y-1.5 text-right text-zinc-200">
              <li><strong>ہر بار اجازت:</strong> کیمرہ صرف آپ کی واضح اجازت کے بعد ہی شروع ہوتا ہے۔</li>
              <li><strong>کوئی تصویر محفوظ یا ارسال نہیں ہوتی:</strong> تاثرات صرف آپ کے آلے پر پڑھے جاتے ہیں؛ تصدیق کے بعد صرف موڈ کا نام اور انرجی نمبر بھیجا جاتا ہے۔</li>
              <li><strong>کوئی شناخت یا ریکارڈنگ نہیں:</strong> چہرے کی شناخت یا ویڈیو ریکارڈنگ نہیں کی جاتی، اور صفحہ چھوڑتے ہی کیمرہ فوراً بند ہو جاتا ہے۔</li>
              <li><strong>صرف 18+ اور اختیاری:</strong> 18 سال سے کم عمر اکاؤنٹس اور کیمرہ نوٹس قبول نہ کرنے والوں کے لیے یہ سہولت خودکار طور پر بند رہتی ہے۔</li>
            </ul>
          </div>
        </GlassCard>

        <GlassCard className="p-5 space-y-2.5 md:col-span-2" data-testid="class-mood-room-privacy-rules">
          <div className="flex items-center gap-2 text-indigo-300 font-semibold text-sm">
            <Users className="w-4 h-4" />
            Class Mood Room — Anonymous Classroom Privacy Rules
          </div>
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            Guests join with a random alias (such as <code className="text-teal-300">Calm Otter</code>) using a
            2-hour room-scoped token with zero cookies and no account required. Group mood totals stay hidden
            until at least <strong>3 participants have voted</strong>, guests cannot type free text (fixed moods
            and safe emojis only), and all room votes are automatically deleted after expiry (max 24 hours).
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
