import React from 'react';
import { useApp } from '../context/AppContext';
import { ArrowRight, X, ShieldCheck, HeartHandshake, Compass, Search } from 'lucide-react';

interface TourGuideProps {
  onNavigateTab: (tab: string) => void;
}

export const TourGuide: React.FC<TourGuideProps> = ({ onNavigateTab }) => {
  const { tourStep, nextTourStep, exitTour } = useApp();

  if (!tourStep) return null;

  const steps = [
    {
      step: 1,
      title: '1. Pick your mood',
      icon: HeartHandshake,
      description: 'Tap one of the 5 mood cards on Home or run Mood Quiz for an instant tailored mix.',
      actionText: 'Next',
      tab: 'player',
    },
    {
      step: 2,
      title: '2. Browse & search',
      icon: Search,
      description: 'Search songs, artists, or moods and filter quickly with one-tap chips on Browse.',
      actionText: 'Open Browse',
      tab: 'browse',
    },
    {
      step: 3,
      title: '3. Save & stay safe',
      icon: ShieldCheck,
      description: 'Save mixes to Playlists anytime, or reach offline 1122 helplines from Safety Help.',
      actionText: 'Finish tour',
      tab: 'player',
    },
  ];

  const stepIndex = Math.min(Math.max(1, tourStep), steps.length);
  const current = steps[stepIndex - 1] || steps[0];
  const Icon = current.icon;

  const handleNext = () => {
    if (stepIndex >= steps.length) {
      exitTour();
    } else {
      if (current.tab) onNavigateTab(current.tab);
      nextTourStep();
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Quick tour"
      className="fixed top-20 left-4 right-4 sm:left-auto sm:right-6 z-50 sm:max-w-sm sm:w-full bg-zinc-900 border border-teal-500/70 rounded-2xl shadow-2xl p-4 text-zinc-100"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 text-teal-400 font-semibold text-xs tracking-wider uppercase font-mono">
          <Compass className="w-4 h-4" />
          <span>Quick Tour · Step {stepIndex} of {steps.length}</span>
        </div>
        <button
          type="button"
          onClick={exitTour}
          aria-label="End tour"
          className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex items-center gap-2.5 mt-2.5">
        <div className="w-8 h-8 rounded-xl bg-teal-500/20 text-teal-300 flex items-center justify-center shrink-0 border border-teal-500/30">
          <Icon className="w-4 h-4" />
        </div>
        <h4 className="text-sm font-bold text-white">{current.title}</h4>
      </div>

      <p className="text-xs text-zinc-300 mt-2 leading-relaxed">{current.description}</p>

      <div className="flex items-center gap-1.5 mt-3">
        {steps.map((s) => (
          <span
            key={s.step}
            className={`h-1.5 rounded-full flex-1 transition-all ${
              s.step === stepIndex ? 'bg-teal-400' : s.step < stepIndex ? 'bg-teal-700' : 'bg-zinc-800'
            }`}
          />
        ))}
      </div>

      <div className="flex items-center justify-between gap-3 mt-3 pt-2.5 border-t border-zinc-800">
        <button
          type="button"
          onClick={exitTour}
          className="text-xs text-zinc-400 hover:text-zinc-200 font-medium py-1 px-1"
        >
          Skip tour
        </button>

        <button
          type="button"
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
