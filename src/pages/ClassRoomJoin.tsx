import React, { useEffect, useState } from 'react';
import {
  Camera,
  Check,
  Loader2,
  ShieldCheck,
  Users,
  VolumeX,
} from 'lucide-react';
import {
  CLASS_ROOM_EMOJIS,
  classRoomsApi,
  type ClassRoomEmoji,
  type ClassRoomJoinResult,
} from '../lib/api';
import { MOOD_KEYS, MOOD_META, type MoodType } from '../lib/mood';
import { useFeatureFlags } from '../hooks/useFeatureFlags';
import { FaceMoodPanel } from '../components/FaceMoodPanel';

const GUEST_STORAGE_PREFIX = 'moodtide_class_guest_v1_';

const LABELS = {
  en: {
    title: 'Class Mood Room',
    noSignIn: 'Anonymous · No sign-in required',
    yourName: 'You joined as',
    pickMood: 'How are you feeling right now?',
    energy: 'Energy',
    emoji: 'Optional vibe',
    submit: 'Send mood vote',
    update: 'Update mood vote',
    sent: 'Vote saved! You can change it anytime.',
    wait: 'Please wait a moment before updating again.',
    cameraBtn: 'Read my mood with camera',
    privacyNote: 'Group totals only appear once at least 3 people have voted. No names or text are stored.',
    silentNote: 'Your phone stays silent — music plays on the host screen only.',
    joining: 'Joining room…',
    notFound: 'This class room was not found, has ended, or is locked.',
    retry: 'Try again',
    toggleLang: 'اردو',
    moods: {
      happy: 'Happy',
      calm: 'Calm',
      sad: 'Sad',
      energetic: 'Energetic',
      stressed: 'Stressed',
    } as Record<MoodType, string>,
  },
  ur: {
    title: 'کلاس موڈ روم',
    noSignIn: 'گمنام · سائن ان کی ضرورت نہیں',
    yourName: 'آپ کا عارضی نام',
    pickMood: 'ابھی آپ کیسا محسوس کر رہے ہیں؟',
    energy: 'توانائی',
    emoji: 'اختیاری تاثر',
    submit: 'موڈ ووٹ بھیجیں',
    update: 'ووٹ تبدیل کریں',
    sent: 'ووٹ محفوظ ہو گیا! آپ کسی بھی وقت بدل سکتے ہیں۔',
    wait: 'دوبارہ بدلنے سے پہلے براہ کرم 2 سیکنڈ انتظار کریں۔',
    cameraBtn: 'کیمرے سے میرا موڈ پڑھیں',
    privacyNote: 'کم از کم 3 ووٹ آنے کے بعد ہی مجموعی نتیجہ دکھایا جاتا ہے۔ کوئی نام یا تحریر محفوظ نہیں ہوتی۔',
    silentNote: 'آپ کا فون خاموش رہے گا — موسیقی صرف میزبان کی اسکرین پر چلے گی۔',
    joining: 'روم میں شامل ہو رہے ہیں…',
    notFound: 'یہ کلاس روم نہیں ملا، ختم ہو چکا ہے، یا لاک ہے۔',
    retry: 'دوبارہ کوشش کریں',
    toggleLang: 'English',
    moods: {
      happy: 'خوش',
      calm: 'پُرسکون',
      sad: 'اداس',
      energetic: 'پُرجوش',
      stressed: 'تناؤ کا شکار',
    } as Record<MoodType, string>,
  },
};

interface ClassRoomJoinProps {
  code: string;
}

/**
 * CR13, CR14: Anonymous guest phone page at /join/CODE.
 * - No sign-in, zero cookies, zero free-text inputs (CR03).
 * - Five big mood buttons + energy slider (0-100) + 6 fixed emojis.
 * - Full English & Urdu (RTL) toggle, crisp at 360px width.
 * - Optional Face Mood DJ camera check-in (only mood label & energy sent).
 */
export const ClassRoomJoin: React.FC<ClassRoomJoinProps> = ({ code }) => {
  const normalizedCode = code.trim().toUpperCase();
  const { flags: featureFlags } = useFeatureFlags();
  const [lang, setLang] = useState<'en' | 'ur'>('en');
  const [guest, setGuest] = useState<ClassRoomJoinResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedMood, setSelectedMood] = useState<MoodType | null>(null);
  const [energy, setEnergy] = useState(55);
  const [emoji, setEmoji] = useState<ClassRoomEmoji | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [hasVoted, setHasVoted] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [faceOpen, setFaceOpen] = useState(false);

  const copy = LABELS[lang];

  const joinRoom = async () => {
    setLoading(true);
    setError(null);
    try {
      const storageKey = `${GUEST_STORAGE_PREFIX}${normalizedCode}`;
      const cached = sessionStorage.getItem(storageKey);
      if (cached) {
        const parsed = JSON.parse(cached) as ClassRoomJoinResult;
        if (parsed?.room_id && parsed?.guest_token) {
          setGuest(parsed);
          setLoading(false);
          return;
        }
      }
      const joined = await classRoomsApi.joinByCode(normalizedCode);
      setGuest(joined);
      sessionStorage.setItem(storageKey, JSON.stringify(joined));
    } catch (err: any) {
      setError(err?.message || copy.notFound);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void joinRoom();
  }, [normalizedCode]);

  const submitVote = async (moodToSend: MoodType, energyToSend: number, emojiToSend: ClassRoomEmoji | null) => {
    if (!guest || submitting) return;
    if (Date.now() < cooldownUntil) {
      setStatusMsg(copy.wait);
      return;
    }
    setSubmitting(true);
    setStatusMsg(null);
    try {
      await classRoomsApi.vote(guest.room_id, guest.guest_token, {
        mood: moodToSend,
        energy: Math.max(0, Math.min(100, Math.round(energyToSend))),
        emoji: emojiToSend,
      });
      setHasVoted(true);
      setStatusMsg(copy.sent);
      setCooldownUntil(Date.now() + 2000);
    } catch (err: any) {
      if (err?.status === 429) {
        setStatusMsg(copy.wait);
        setCooldownUntil(Date.now() + 2000);
      } else if (err?.status === 403 || err?.status === 404) {
        sessionStorage.removeItem(`${GUEST_STORAGE_PREFIX}${normalizedCode}`);
        setError(err?.message || copy.notFound);
      } else {
        setStatusMsg(err?.message || 'Could not send vote.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      dir={lang === 'ur' ? 'rtl' : 'ltr'}
      data-testid="class-room-join"
      className="min-h-screen lg-cosmic-bg text-white px-4 py-6 flex flex-col items-center justify-center"
    >
      <div className="w-full max-w-md rounded-3xl border border-white/15 bg-zinc-950/90 backdrop-blur-xl p-5 sm:p-6 space-y-5 shadow-2xl">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Users className="w-5 h-5 text-teal-400 shrink-0" />
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold truncate">{copy.title}</h1>
              <p className="text-[11px] text-zinc-400 truncate">
                {normalizedCode} · {copy.noSignIn}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setLang((l) => (l === 'en' ? 'ur' : 'en'))}
            data-testid="guest-lang-toggle"
            className="min-h-[36px] rounded-full border border-white/15 bg-white/5 hover:bg-white/10 px-3 text-xs font-bold text-white shrink-0"
          >
            {copy.toggleLang}
          </button>
        </div>

        {loading ? (
          <div className="py-12 flex flex-col items-center gap-3 text-zinc-300">
            <Loader2 className="w-7 h-7 text-teal-400 animate-spin" />
            <p className="text-sm">{copy.joining}</p>
          </div>
        ) : error ? (
          <div className="py-8 text-center space-y-4" data-testid="guest-join-error">
            <p className="text-sm text-rose-200">{error}</p>
            <button
              type="button"
              onClick={() => void joinRoom()}
              className="min-h-[44px] rounded-full bg-teal-500 hover:bg-teal-400 text-zinc-950 font-extrabold px-5 text-sm"
            >
              {copy.retry}
            </button>
          </div>
        ) : guest ? (
          <div className="space-y-5">
            {/* Random alias badge */}
            <div className="rounded-2xl border border-teal-400/30 bg-teal-500/10 px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
              <span className="text-teal-200">{copy.yourName}</span>
              <strong className="text-white font-extrabold" data-testid="guest-alias">
                {guest.guest_name}
              </strong>
            </div>

            {/* Five big mood buttons (CR13) */}
            <div className="space-y-2.5">
              <p className="text-sm font-bold text-zinc-100">{copy.pickMood}</p>
              <div className="grid grid-cols-1 gap-2.5">
                {MOOD_KEYS.map((mood) => {
                  const active = selectedMood === mood;
                  const meta = MOOD_META[mood];
                  return (
                    <button
                      key={mood}
                      type="button"
                      aria-pressed={active}
                      data-testid={`guest-mood-${mood}`}
                      onClick={() => setSelectedMood(mood)}
                      className={`min-h-[54px] w-full rounded-2xl border-2 px-4 py-3 flex items-center justify-between text-start font-extrabold text-sm sm:text-base transition active:scale-[0.98] ${
                        active ? 'text-white shadow-lg' : 'border-white/10 bg-white/[0.04] text-zinc-200 hover:bg-white/10'
                      }`}
                      style={
                        active
                          ? { borderColor: meta.color, backgroundColor: `${meta.color}28` }
                          : undefined
                      }
                    >
                      <span className="flex items-center gap-3">
                        <span className="w-3.5 h-3.5 rounded-full" style={{ backgroundColor: meta.color }} />
                        {copy.moods[mood]}
                      </span>
                      {active && <Check className="w-5 h-5" style={{ color: meta.color }} />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Energy slider 0-100 */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-zinc-300">
                <label htmlFor="guest-energy" className="font-semibold">
                  {copy.energy}
                </label>
                <span className="font-mono font-bold text-white">{energy}%</span>
              </div>
              <input
                id="guest-energy"
                type="range"
                min={0}
                max={100}
                value={energy}
                onChange={(e) => setEnergy(Number(e.target.value))}
                className="w-full accent-teal-400 cursor-pointer"
              />
            </div>

            {/* 6 fixed emojis (CR03: zero free text) */}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-zinc-300">{copy.emoji}</p>
              <div className="grid grid-cols-6 gap-2">
                {CLASS_ROOM_EMOJIS.map((em) => {
                  const active = emoji === em;
                  return (
                    <button
                      key={em}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setEmoji((prev) => (prev === em ? null : em))}
                      className={`min-h-[44px] rounded-xl border text-lg flex items-center justify-center transition ${
                        active ? 'border-teal-400 bg-teal-500/20' : 'border-white/10 bg-white/5 hover:bg-white/10'
                      }`}
                    >
                      {em}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Submit button */}
            <button
              type="button"
              disabled={!selectedMood || submitting}
              data-testid="guest-submit-vote-btn"
              onClick={() => {
                if (selectedMood) void submitVote(selectedMood, energy, emoji);
              }}
              className="w-full min-h-[48px] rounded-full bg-teal-500 hover:bg-teal-400 text-zinc-950 font-extrabold text-sm sm:text-base disabled:opacity-50 transition"
            >
              {submitting ? '…' : hasVoted ? copy.update : copy.submit}
            </button>

            {statusMsg && (
              <p
                role="status"
                data-testid="guest-vote-status"
                className="text-center text-xs font-semibold text-emerald-300"
              >
                {statusMsg}
              </p>
            )}

            {/* CR14: Face Mood DJ inside the room (only mood label + energy sent) */}
            {featureFlags.face_mood_dj && (
              <button
                type="button"
                onClick={() => setFaceOpen(true)}
                data-testid="guest-camera-mood-btn"
                className="w-full min-h-[44px] rounded-full border border-teal-400/40 bg-teal-500/10 hover:bg-teal-500/20 text-teal-100 font-bold text-xs flex items-center justify-center gap-2"
              >
                <Camera className="w-4 h-4" />
                {copy.cameraBtn}
              </button>
            )}

            {/* Privacy & silence notes */}
            <div className="pt-2 border-t border-white/10 space-y-1.5 text-[11px] text-zinc-400 leading-relaxed">
              <p className="flex items-start gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-teal-400 shrink-0 mt-0.5" />
                <span>{copy.privacyNote}</span>
              </p>
              <p className="flex items-start gap-1.5">
                <VolumeX className="w-3.5 h-3.5 text-zinc-400 shrink-0 mt-0.5" />
                <span>{copy.silentNote}</span>
              </p>
            </div>
          </div>
        ) : null}
      </div>

      <FaceMoodPanel
        mode="room"
        open={faceOpen}
        onClose={() => setFaceOpen(false)}
        onConfirm={async (mood, energy100) => {
          setSelectedMood(mood);
          setEnergy(energy100);
          await submitVote(mood, energy100, emoji);
        }}
      />
    </div>
  );
};
