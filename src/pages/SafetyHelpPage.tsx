import React, { useEffect, useState } from 'react';
import { Phone, MessageSquare, ExternalLink, HeartHandshake, ArrowLeft, ShieldAlert } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  buildSmsUrl,
  buildWhatsAppUrl,
  getOfflineSafetyResources,
  loadMyPeople,
  type TrustedPerson,
} from '../lib/safetyOffline';
import { Button, GlassCard } from '../components/ui';

interface SafetyHelpPageProps {
  onReturnHome: () => void;
}

/**
 * Offline-first Crisis Safety Screen (B79 — precached statically in main bundle).
 * Immediately pauses playback on open and NEVER logs events or analytics.
 */
export const SafetyHelpPage: React.FC<SafetyHelpPageProps> = ({ onReturnHome }) => {
  const { pauseSong, setSafetyBlocked } = useApp();
  const [country, setCountry] = useState<'PK' | 'INTL'>('PK');
  const [myPeople, setMyPeople] = useState<TrustedPerson[]>(() => loadMyPeople());

  useEffect(() => {
    pauseSong();
    setSafetyBlocked(true);
    setMyPeople(loadMyPeople());
  }, [pauseSong, setSafetyBlocked]);

  const resources = getOfflineSafetyResources(country);

  const handleReturn = () => {
    setSafetyBlocked(false);
    onReturnHome();
  };

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-8 space-y-6 pb-28">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-teal-300">
          <HeartHandshake className="w-6 h-6" />
          <h1 className="text-2xl font-bold text-white tracking-tight">Support &amp; Safety Resources</h1>
        </div>
        <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-900 p-1 text-xs">
          <button
            type="button"
            onClick={() => setCountry('PK')}
            className={`px-3 py-1 rounded-lg font-medium transition ${
              country === 'PK' ? 'bg-teal-500 text-zinc-950' : 'text-zinc-300 hover:text-white'
            }`}
          >
            Pakistan
          </button>
          <button
            type="button"
            onClick={() => setCountry('INTL')}
            className={`px-3 py-1 rounded-lg font-medium transition ${
              country === 'INTL' ? 'bg-teal-500 text-zinc-950' : 'text-zinc-300 hover:text-white'
            }`}
          >
            International
          </button>
        </div>
      </div>

      <GlassCard className="p-5 space-y-3 border-teal-400/35">
        <p className="text-sm text-zinc-100 leading-relaxed">{resources.message}</p>
        <p className="text-xs text-zinc-400">
          Music has been paused quietly. Nothing on this screen is ever recorded or tracked.
        </p>

        {country === 'PK' ? (
          <a
            href={`tel:${resources.emergency_number}`}
            className="flex items-center justify-between rounded-2xl border border-teal-400/50 bg-teal-500/20 hover:bg-teal-500/30 px-4 py-3.5 text-teal-50 transition"
          >
            <div>
              <p className="text-sm font-bold">Call Local Emergency ({resources.country_name})</p>
              <p className="text-xs text-teal-200/80">Immediate 24/7 emergency response</p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-teal-400 text-zinc-950 px-3 py-1.5 text-sm font-bold">
              <Phone className="w-4 h-4" /> {resources.emergency_number}
            </span>
          </a>
        ) : (
          <div className="rounded-2xl border border-zinc-700 bg-zinc-900/70 px-4 py-3 text-xs text-zinc-200">
            Emergency services: call your local emergency number (e.g., 999, 911, or 112).
          </div>
        )}
      </GlassCard>

      {/* Verified Helplines */}
      <GlassCard className="p-5 space-y-3">
        <h2 className="text-sm font-semibold text-white">Verified Helplines ({resources.country_name})</h2>
        <div className="space-y-3">
          {resources.helplines.map((h) => (
            <div
              key={h.name}
              className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-2"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-white">{h.name}</p>
                  <p className="text-xs text-zinc-400">
                    {h.hours} · {h.languages.join(', ')} · Verified {h.last_verified_date}
                  </p>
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
                    Website <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
              {h.note && <p className="text-[11px] text-zinc-400">{h.note}</p>}
            </div>
          ))}
        </div>
      </GlassCard>

      {/* Message someone I trust ("My People", stored only on device) */}
      <GlassCard className="p-5 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-white">Message someone I trust</h2>
          <p className="text-xs text-zinc-400">
            Contacts you saved in My People live only on this device. Review any draft before sending.
          </p>
        </div>

        {myPeople.length === 0 ? (
          <p className="text-xs text-zinc-400">
            No contacts saved on this device yet. You can add up to 3 trusted people inside Wellbeing Check.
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
          {resources.disclaimer}
        </span>
        <Button type="button" variant="secondary" size="sm" onClick={handleReturn}>
          <ArrowLeft className="w-3.5 h-3.5 rtl-flip" /> Return to Home
        </Button>
      </div>
    </div>
  );
};
