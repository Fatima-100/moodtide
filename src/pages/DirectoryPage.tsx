import React, { useEffect, useState } from 'react';
import { ArrowLeft, ExternalLink, Mail, MapPin, ShieldAlert, UserCheck } from 'lucide-react';
import { wellbeingApi, type DirectoryEntry } from '../lib/api';
import { Badge, Button, EmptyState, GlassCard, SkeletonCard } from '../components/ui';
import { useApp } from '../context/AppContext';
import { COPY } from '../copy';

interface DirectoryPageProps {
  onBack: () => void;
  onOpenSafety?: () => void;
}

const CITIES = ['All', 'Lahore', 'Karachi', 'Islamabad'] as const;
const LANGUAGES = ['All', 'Urdu', 'English', 'Punjabi'] as const;

export const DirectoryPage: React.FC<DirectoryPageProps> = ({ onBack, onOpenSafety }) => {
  const { addToast } = useApp();
  const [city, setCity] = useState<string>('All');
  const [language, setLanguage] = useState<string>('All');
  const [notice, setNotice] = useState('');
  const [entries, setEntries] = useState<DirectoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [draftEntry, setDraftEntry] = useState<DirectoryEntry | null>(null);
  const [draftBody, setDraftBody] = useState(
    'Hello, I found your listing through MoodTide and would like to inquire about booking an introductory counselling session.'
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(false);
    wellbeingApi
      .directory({ city, language })
      .then((res) => {
        if (!active) return;
        setNotice(res.notice || '');
        setEntries(Array.isArray(res.entries) ? res.entries : []);
      })
      .catch(() => {
        if (active) {
          setLoadError(true);
          setEntries([]);
          addToast({ type: 'error', title: 'Directory unavailable', message: COPY.errors.friendlyLoad });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [city, language, addToast]);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6 pb-28">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5 rtl-flip" /> Back to Wellbeing
          </button>
          <h1 className="text-2xl font-bold text-white tracking-tight">Support &amp; Professional Directory</h1>
          <p className="text-xs text-zinc-400 mt-1">
            Explore local therapists and counselling contacts. Messages are always reviewed and sent by you.
          </p>
        </div>
      </div>

      {notice && (
        <GlassCard className="p-3.5 border-amber-400/30 bg-amber-500/10 flex items-center gap-2 text-xs text-amber-100">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </GlassCard>
      )}

      {/* Filters */}
      <GlassCard className="p-4 flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-xs text-zinc-300">
          <MapPin className="w-3.5 h-3.5 text-teal-400" />
          <span>City</span>
          <select
            value={city}
            onChange={(e) => setCity(e.target.value)}
            aria-label="Filter by city"
            className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400"
          >
            {CITIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-2 text-xs text-zinc-300">
          <span>Language</span>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            aria-label="Filter by language"
            className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400"
          >
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>{l}</option>
            ))}
          </select>
        </label>
      </GlassCard>

      {loading ? (
        <div className="space-y-3">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : entries.length === 0 ? (
        <div className="space-y-3" data-testid="empty-directory-state">
          <EmptyState
            icon={UserCheck}
            title={loadError ? 'Directory temporarily unavailable' : 'No directory listings match those filters'}
            body={
              loadError
                ? 'Offline verified helplines are always open even when the directory is unreachable.'
                : 'Try switching City or Language back to All, or open verified helplines for immediate support.'
            }
          />
          <div className="flex flex-wrap justify-center gap-2">
            {(city !== 'All' || language !== 'All') && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setCity('All');
                  setLanguage('All');
                }}
              >
                Reset filters
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={() => (onOpenSafety ? onOpenSafety() : onBack())}
            >
              Open Verified Helplines &amp; Safety
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {entries.map((entry) => (
            <GlassCard key={entry.id} className="p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-white">{entry.name}</h2>
                    <p className="text-xs text-teal-300">{entry.role}</p>
                  </div>
                  {entry.is_sample && <Badge tone="amber">Sample Demo Entry</Badge>}
                </div>
                <p className="text-xs text-zinc-400">
                  {entry.city} · {(entry.languages || []).join(', ')} · {(entry.mode || []).join(' / ')}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {entry.booking_url && (
                  <a
                    href={entry.booking_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-teal-500 hover:bg-teal-400 text-zinc-950 px-3 py-1.5 text-xs font-bold transition"
                  >
                    Request a session <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {entry.contact_email && (
                  <Button type="button" size="sm" variant="secondary" onClick={() => setDraftEntry(entry)}>
                    <Mail className="w-3.5 h-3.5" /> Draft email
                  </Button>
                )}
              </div>
            </GlassCard>
          ))}
        </div>
      )}

      {/* User-reviewed draft modal (never auto-sends) */}
      {draftEntry && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Review message draft"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setDraftEntry(null)}
        >
          <GlassCard className="w-full max-w-md p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-bold text-white">Review email draft for {draftEntry.name}</h3>
            <p className="text-xs text-zinc-400">
              MoodTide never sends messages on your behalf. Edit freely below and open in your mail app when ready.
            </p>
            <textarea
              rows={4}
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-teal-400"
            />
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={() => setDraftEntry(null)}>
                Cancel
              </Button>
              <a
                href={`mailto:${encodeURIComponent(draftEntry.contact_email || '')}?subject=${encodeURIComponent('Session Inquiry')}&body=${encodeURIComponent(draftBody)}`}
                onClick={() => setDraftEntry(null)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-500 hover:bg-teal-400 text-zinc-950 px-3.5 py-2 text-xs font-bold"
              >
                Open in Email App
              </a>
            </div>
          </GlassCard>
        </div>
      )}
    </div>
  );
};
