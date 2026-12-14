import React, { useEffect, useState } from 'react';
import { Phone, MessageSquare, ExternalLink, HeartHandshake, ArrowLeft, ShieldAlert, Globe } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useI18n } from '../i18n';
import {
  buildSmsUrl,
  buildWhatsAppUrl,
  getOfflineSafetyResources,
  loadMyPeople,
  type TrustedPerson,
} from '../lib/safetyOffline';
import { Badge, Button, GlassCard } from '../components/ui';

interface SafetyHelpPageProps {
  onReturnHome: () => void;
}

const SERVICE_TYPE_LABELS: Record<string, { en: string; ur: string }> = {
  emergency: { en: 'Emergency', ur: 'ایمرجنسی' },
  crisis_support: { en: 'Crisis support', ur: 'بحرانی سہارا' },
  counseling: { en: 'Counseling', ur: 'کاؤنسلنگ' },
  directory: { en: 'Directory', ur: 'ڈائریکٹری' },
};

/**
 * Offline-first Crisis Safety Screen (B79 / B8 — precached statically in main bundle).
 * Immediately pauses playback on open and NEVER logs events or analytics.
 */
export const SafetyHelpPage: React.FC<SafetyHelpPageProps> = ({ onReturnHome }) => {
  const { pauseSong, setSafetyBlocked } = useApp();
  const { language: globalLanguage, setLanguage } = useI18n();
  const [localLang, setLocalLang] = useState<'en' | 'ur'>(globalLanguage);
  const [country, setCountry] = useState<'PK' | 'INTL' | 'UNKNOWN'>('PK');
  const [myPeople, setMyPeople] = useState<TrustedPerson[]>(() => loadMyPeople());

  useEffect(() => {
    setLocalLang(globalLanguage);
  }, [globalLanguage]);

  useEffect(() => {
    pauseSong();
    setSafetyBlocked(true);
    setMyPeople(loadMyPeople());
  }, [pauseSong, setSafetyBlocked]);

  const isUr = localLang === 'ur';
  const resources = getOfflineSafetyResources(country);

  const switchLang = (next: 'en' | 'ur') => {
    setLocalLang(next);
    setLanguage(next);
  };

  const handleReturn = () => {
    setSafetyBlocked(false);
    onReturnHome();
  };

  return (
    <div
      data-testid="safety-help-root"
      dir={isUr ? 'rtl' : 'ltr'}
      className="max-w-2xl mx-auto px-4 sm:px-6 py-8 space-y-6 pb-28"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-teal-300">
            <HeartHandshake className="w-6 h-6" />
            <h1 className="text-2xl font-bold text-white tracking-tight">
              {isUr ? 'سہارا اور حفاظتی وسائل' : 'Support & Safety Resources'}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="teal">Registry v{resources.resource_version} · Offline-ready</Badge>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-900 p-1 text-xs" role="group" aria-label="Language toggle">
            <button
              type="button"
              onClick={() => switchLang('en')}
              aria-pressed={!isUr}
              className={`px-2.5 py-1 rounded-lg font-medium transition ${
                !isUr ? 'bg-teal-500 text-zinc-950' : 'text-zinc-300 hover:text-white'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => switchLang('ur')}
              aria-pressed={isUr}
              className={`px-2.5 py-1 rounded-lg font-medium transition ${
                isUr ? 'bg-teal-500 text-zinc-950' : 'text-zinc-300 hover:text-white'
              }`}
            >
              اردو
            </button>
          </div>

          <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-900 p-1 text-xs" role="group" aria-label="Region selector">
            <button
              type="button"
              onClick={() => setCountry('PK')}
              className={`px-2.5 py-1 rounded-lg font-medium transition ${
                country === 'PK' ? 'bg-teal-500 text-zinc-950' : 'text-zinc-300 hover:text-white'
              }`}
            >
              {isUr ? 'پاکستان' : 'Pakistan'}
            </button>
            <button
              type="button"
              onClick={() => setCountry('INTL')}
              className={`px-2.5 py-1 rounded-lg font-medium transition ${
                country === 'INTL' ? 'bg-teal-500 text-zinc-950' : 'text-zinc-300 hover:text-white'
              }`}
            >
              {isUr ? 'عالمی' : 'International'}
            </button>
            <button
              type="button"
              onClick={() => setCountry('UNKNOWN')}
              className={`px-2.5 py-1 rounded-lg font-medium transition ${
                country === 'UNKNOWN' ? 'bg-teal-500 text-zinc-950' : 'text-zinc-300 hover:text-white'
              }`}
            >
              {isUr ? 'مقام نامعلوم' : 'Location unknown'}
            </button>
          </div>
        </div>
      </div>

      <GlassCard className="p-5 space-y-3 border-teal-400/35">
        <p className="text-sm text-zinc-100 leading-relaxed">
          {isUr
            ? 'آپ اس مشکل میں اکیلے نہیں ہیں۔ براہِ کرم ابھی کسی قابلِ اعتماد فرد یا مقامی ہیلپ لائن سے رابطہ کریں۔'
            : resources.message}
        </p>
        {country === 'PK' && (
          <p className="text-xs text-teal-200/90 bg-teal-500/10 border border-teal-400/25 rounded-xl px-3 py-2">
            Aap akele nahi hain — fori madad ke liye 1122 ya neeche diye gaye verified helpline par call karein.
          </p>
        )}
        <p className="text-xs text-zinc-400">
          {isUr
            ? 'موسیقی خاموشی سے روک دی گئی ہے۔ اس صفحے پر کوئی سرگرمی یا تفصیل محفوظ یا ٹریک نہیں کی جاتی۔'
            : 'Music has been paused quietly. Nothing on this screen is ever recorded or tracked.'}
        </p>

        {country === 'PK' ? (
          <a
            href={`tel:${resources.emergency_number}`}
            className="flex items-center justify-between rounded-2xl border border-teal-400/50 bg-teal-500/20 hover:bg-teal-500/30 px-4 py-3.5 text-teal-50 transition"
          >
            <div>
              <p className="text-sm font-bold">
                {isUr ? `مقامی ایمرجنسی پر کال کریں (${resources.country_name})` : `Call Local Emergency (${resources.country_name})`}
              </p>
              <p className="text-xs text-teal-200/80">
                {isUr ? 'فوری 24/7 ایمرجنسی سروس' : 'Immediate 24/7 emergency response'}
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-teal-400 text-zinc-950 px-3 py-1.5 text-sm font-bold">
              <Phone className="w-4 h-4" /> {resources.emergency_number}
            </span>
          </a>
        ) : (
          <div className="rounded-2xl border border-zinc-700 bg-zinc-900/70 px-4 py-3 text-xs text-zinc-200 space-y-1">
            {country === 'UNKNOWN' && (
              <p className="font-semibold text-teal-200 inline-flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5" />
                {isUr
                  ? 'مقام کی تصدیق نہیں ہو سکی — عالمی ہیلپ لائن ڈائریکٹری دکھائی جا رہی ہے۔'
                  : 'Location not confirmed — showing the global Find A Helpline directory.'}
              </p>
            )}
            <p>
              {isUr
                ? 'فوری خطرے کی صورت میں اپنے مقامی ایمرجنسی نمبر (مثلاً 1122، 999، 911 یا 112) پر کال کریں۔'
                : 'Emergency services: call your local emergency number (e.g., 1122, 999, 911, or 112).'}
            </p>
          </div>
        )}
      </GlassCard>

      {/* Verified Helplines */}
      <GlassCard className="p-5 space-y-3">
        <h2 className="text-sm font-semibold text-white">
          {isUr ? `مستند ہیلپ لائنز (${resources.country_name})` : `Verified Helplines (${resources.country_name})`}
        </h2>
        <div className="space-y-3">
          {resources.helplines.map((h) => {
            const typeLabel = h.service_type ? SERVICE_TYPE_LABELS[h.service_type]?.[localLang] || h.service_type : null;
            return (
              <div
                key={h.name}
                className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-2"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-white">{h.name}</p>
                      {typeLabel && <Badge tone="neutral">{typeLabel}</Badge>}
                    </div>
                    <p className="text-xs text-zinc-400">
                      {h.hours} · {h.languages.join(', ')} · Verified {h.last_verified_date}
                    </p>
                    {h.coverage && (
                      <p className="text-[11px] text-zinc-400">
                        {isUr ? 'دائرہ کار: ' : 'Coverage: '}{h.coverage}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {h.phone && (
                      <a
                        href={`tel:${h.phone.replace(/[^\d+]/g, '')}`}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-500 text-zinc-950 hover:bg-teal-400 px-3 py-1.5 text-xs font-bold"
                      >
                        <Phone className="w-3.5 h-3.5" /> {h.phone}
                      </a>
                    )}
                    <a
                      href={h.source_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-xl border border-zinc-700 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
                    >
                      {isUr ? 'ویب سائٹ' : 'Website'} <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
                {h.note && <p className="text-[11px] text-zinc-400">{h.note}</p>}
              </div>
            );
          })}
        </div>
      </GlassCard>

      {/* Message someone I trust ("My People", stored only on device) */}
      <GlassCard className="p-5 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-white">
            {isUr ? 'اپنے کسی قابلِ اعتماد فرد کو پیغام بھیجیں' : 'Message someone I trust'}
          </h2>
          <p className="text-xs text-zinc-400">
            {isUr
              ? 'My People میں محفوظ رابطے صرف اسی ڈیوائس پر رہتے ہیں۔ بھیجنے سے پہلے پیغام خود دیکھ لیں۔'
              : 'Contacts you saved in My People live only on this device. Review any draft before sending.'}
          </p>
        </div>

        {myPeople.length === 0 ? (
          <p className="text-xs text-zinc-400">
            {isUr
              ? 'ابھی کوئی رابطہ محفوظ نہیں ہے۔ آپ Wellbeing Check کے اندر 3 قریبی افراد شامل کر سکتے ہیں۔'
              : 'No contacts saved on this device yet. You can add up to 3 trusted people inside Wellbeing Check.'}
          </p>
        ) : (
          <div className="space-y-2.5">
            {myPeople.map((person) => (
              <div
                key={person.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-3"
              >
                <div>
                  <p className="text-sm font-medium text-white">{person.name}</p>
                  <p className="text-xs font-mono text-zinc-400">{person.phone}</p>
                </div>
                <div className="flex flex-wrap gap-2">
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
                    WhatsApp <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-400">
        <span className="inline-flex items-center gap-1.5">
          <ShieldAlert className="w-3.5 h-3.5 text-zinc-500" />
          {isUr
            ? 'یہ ایپ طبی یا ہنگامی علاج کا متبادل نہیں ہے۔ فوری خطرے میں مقامی ایمرجنسی نمبر پر کال کریں۔'
            : resources.disclaimer}
        </span>
        <Button type="button" variant="secondary" size="sm" onClick={handleReturn}>
          <ArrowLeft className="w-3.5 h-3.5 rtl-flip" /> {isUr ? 'ہوم پر واپس جائیں' : 'Return to Home'}
        </Button>
      </div>
    </div>
  );
};
