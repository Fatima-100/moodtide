import React from 'react';
import { useApp } from '../context/AppContext';
import { Sparkles, ArrowRight, X, ShieldCheck, HeartHandshake, Play, Radio, Compass, Brain } from 'lucide-react';

interface TourGuideProps {
  onNavigateTab: (tab: string) => void;
}

export const TourGuide: React.FC<TourGuideProps> = ({ onNavigateTab }) => {
  const { tourStep, nextTourStep, exitTour } = useApp();

  if (!tourStep) return null;

  const steps = [
    {
      step: 1,
      title: 'Step 1: Calm Tide Home & 5-Step Sign-Up',
      icon: HeartHandshake,
      description:
        'Tap one of the 5 mood cards or run the 5-step Taste Quiz (with under-18 protections & adventurousness slider) to launch a warm, calm mix right away.',
      actionText: 'Next',
      tab: 'player',
    },
    {
      step: 2,
      title: 'Step 2: Smart Browse & Next Song Brain',
      icon: Play,
      description:
        'Explore 7 personalized Browse shelves, steer recommendations with More/Less like this, or let Next Song Brain preload Up Next with transparent reason chips.',
      actionText: 'Open Browse',
      tab: 'browse',
    },
    {
      step: 3,
      title: 'Step 3: Mood Conversation & Prompt Playlists',
      icon: Brain,
      description:
        'Use conversational mood check-ins (English & Urdu RTL), type natural prompts like "Rainy evening in Lahore", or try on-device voice check-in.',
      actionText: 'Try Check-in',
      tab: 'conversation',
    },
    {
      step: 4,
      title: 'Step 4: Wellbeing & Offline Crisis Safety',
      icon: Sparkles,
      description:
        'Opt in to gentle self-reflection, 7-day calming goal programs, and an offline-cached Crisis Safety Screen (1122 & Pakistani helplines) with zero analytics.',
      actionText: 'View Safety',
      tab: 'safety',
    },
    {
      step: 5,
      title: 'Step 5: Safe Social, Inbox & Listening Rooms',
      icon: Radio,
      description:
        'Connect via exact @handle or QR invite, exchange songs/requests in Sharing Inbox, share /p/:slug playlists, and listen in synced Listening Rooms.',
      actionText: 'Privacy & Ethics',
      tab: 'privacy',
    },
    {
      step: 6,
      title: 'Step 6: Privacy Control & Admin Intelligence v2',
      icon: ShieldCheck,
      description:
        'Export JSON or pause history from Privacy & Data. Admins can view 95% CI Phase 2 A/B analytics, Sign-Up Ablation tables, and Bilingual Word Filters.',
      actionText: 'Finish tour',
      tab: 'player',
    },
  ];

  const current = steps[tourStep - 1] || steps[0];
  const Icon = current.icon;

  const handleNext = () => {
    if (tourStep === 6) {
      exitTour();
    } else {
      if (current.tab) onNavigateTab(current.tab);
      nextTourStep();
    }
  };

  return (
    <div className="fixed top-24 left-4 right-4 sm:left-auto sm:right-6 z-50 sm:max-w-sm sm:w-full bg-zinc-900 border-2 border-teal-500/80 rounded-2xl shadow-2xl p-5 text-zinc-100 backdrop-blur-md animate-in fade-in slide-in-from-right-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 text-teal-400 font-semibold text-xs tracking-wider uppercase font-mono">
          <Compass className="w-4 h-4" />
          <span>Phase 2 Tour · Step {tourStep} of 6</span>
        </div>
        <button
          onClick={exitTour}
          aria-label="End tour"
          className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex items-center gap-3 mt-3">
        <div className="w-9 h-9 rounded-xl bg-teal-500/20 text-teal-300 flex items-center justify-center shrink-0 border border-teal-500/30">
          <Icon className="w-5 h-5" />
        </div>
        <h4 className="text-sm font-bold text-white">{current.title}</h4>
      </div>

      <p className="text-xs text-zinc-300 mt-2.5 leading-relaxed">
        {current.description}
      </p>

      {/* Progress indicators */}
      <div className="flex items-center gap-1.5 mt-4">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <span
            key={i}
            className={`h-1.5 rounded-full flex-1 transition-all ${
              i === tourStep ? 'bg-teal-400' : i < tourStep ? 'bg-teal-700' : 'bg-zinc-800'
            }`}
          />
        ))}
      </div>

      <div className="flex items-center justify-between gap-3 mt-4 pt-3 border-t border-zinc-800">
        <button
          onClick={exitTour}
          className="text-xs text-zinc-400 hover:text-zinc-200 font-medium"
        >
          End Tour
        </button>

        <button
          onClick={handleNext}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-500 hover:bg-teal-400 text-zinc-950 font-semibold text-xs transition-colors shadow-sm"
        >
          <span>{current.actionText}</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
