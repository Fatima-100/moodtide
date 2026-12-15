import React, { useEffect } from 'react';
import { Waves, HeartHandshake, Sparkles, Play, X } from 'lucide-react';
import { useViewMode } from '../lib/viewMode';

/**
 * Plain-language concise "How it works" guide (U02: fits 390x844 phone screens cleanly).
 */
export const HowItWorks: React.FC = () => {
  const { guideOpen, closeGuide } = useViewMode();

  useEffect(() => {
    if (!guideOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeGuide();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [guideOpen, closeGuide]);

  if (!guideOpen) return null;

  const steps = [
    {
      icon: HeartHandshake,
      title: '1. Pick your mood',
      text: 'Tap Happy, Calm, Sad, Energetic, or Stressed on Home (or use Mood Quiz).',
    },
    {
      icon: Sparkles,
      title: '2. Browse & search',
      text: 'Filter tracks by mood, language, genre, or singer anytime from Browse or Search.',
    },
    {
      icon: Play,
      title: '3. Play, save & adapt',
      text: 'Finish, skip, or thumbs-up songs so MoodTide adjusts smoothly to your taste.',
    },
  ];

  const pages = [
    ['Home', 'Mood cards, energy dial, ranked picks, and Trending in Pakistan.'],
    ['Browse & Islamic Library', 'Category chips, search for songs/artists/moods, and curated Islamic audio.'],
    ['Playlists & Mood Journey', 'Custom playlists and 8-song bridges between moods.'],
    ['Creator Studio & Artists', 'Upload licensed tracks and share artist profiles.'],
    ['Safety & Privacy', 'Offline 1122 helplines, Privacy & Data export, and Urdu RTL mode.'],
  ];

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="how-it-works-title"
      onClick={closeGuide}
    >
      <div
        className="relative w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-2xl bg-zinc-900 border border-zinc-800 shadow-2xl p-4 sm:p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={closeGuide}
          className="absolute top-3.5 right-3.5 p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
          aria-label="Close guide"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-3 pr-8">
          <div className="w-9 h-9 rounded-xl bg-zinc-950 border border-zinc-700/80 flex items-center justify-center shrink-0">
            <Waves className="w-5 h-5 text-teal-400" />
          </div>
          <div>
            <h2 id="how-it-works-title" className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
              Welcome to MoodTide
            </h2>
            <p className="text-xs text-zinc-400">Music matched to how you feel.</p>
          </div>
        </div>

        <div className="space-y-2.5">
          {steps.map((s) => {
            const Icon = s.icon;
            return (
              <div key={s.title} className="p-3 rounded-xl bg-zinc-950/70 border border-zinc-800/80">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Icon className="w-4 h-4 text-teal-400 shrink-0" />
                  <span>{s.title}</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-zinc-400">{s.text}</p>
              </div>
            );
          })}
        </div>

        <details className="rounded-xl bg-zinc-950/60 border border-zinc-800 px-3.5 py-2.5 text-xs text-zinc-300">
          <summary className="cursor-pointer font-semibold text-zinc-200 hover:text-white">
            See all pages &amp; audio notes
          </summary>
          <ul className="mt-2.5 space-y-1.5 text-xs text-zinc-400">
            {pages.map(([name, desc]) => (
              <li key={name}>
                <strong className="text-zinc-200">{name}:</strong> {desc}
              </li>
            ))}
          </ul>
          <p className="mt-2.5 text-[11px] text-amber-200/90 leading-relaxed">
            Jamendo and Creator tracks play reliably in the background; YouTube embeds pause when phone screens lock. Use EN / اردو in the header for Urdu RTL.
          </p>
        </details>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={closeGuide}
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-teal-400 hover:bg-teal-300 text-zinc-950 text-sm font-bold transition-colors"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
