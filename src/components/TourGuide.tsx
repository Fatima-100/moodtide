import React from 'react';
import { useApp } from '../context/AppContext';
import { Sparkles, ArrowRight, X, ShieldCheck, HeartHandshake, Play, SkipForward, Star, Compass } from 'lucide-react';

interface TourGuideProps {
  onNavigateTab: (tab: string) => void;
}

export const TourGuide: React.FC<TourGuideProps> = ({ onNavigateTab }) => {
  const { tourStep, nextTourStep, exitTour } = useApp();

  if (!tourStep) return null;

  const steps = [
    {
      step: 1,
      title: 'Step 1: Mood Check-in',
      icon: HeartHandshake,
      description:
        'Tap one of the 5 mood cards (Happy, Calm, Sad, Energetic, Stressed) and set your energy slider. Your first matching track starts playing right away.',
      actionText: 'Tap a mood or Next',
    },
    {
      step: 2,
      title: 'Step 2: Play & Now Playing',
      icon: Play,
      description:
        'MoodTide plays Jamendo, YouTube, and Creator tracks with full licence attribution. Tap the bottom player bar to open the waveform view and synced LRCLIB lyrics.',
      actionText: 'Open player or Next',
    },
    {
      step: 3,
      title: 'Step 3: Skip & "Not my mood?"',
      icon: SkipForward,
      description:
        'Skip tracks anytime or click "Not my mood?" to instantly retune your batch. On Free plans, a gentle meter tracks daily skips with an optional Premium mock upgrade.',
      actionText: 'Try skip or Next',
    },
    {
      step: 4,
      title: 'Step 4: Rate, Explanations & Playlists',
      icon: Star,
      description:
        'Give 1–5 stars, tap "Why this song?" to inspect the recommendation reasons, explore similar tracks, and save favourites into playlists.',
      actionText: 'Rate or Next',
    },
    {
      step: 5,
      title: 'Step 5: Clips, Journey & Urdu RTL',
      icon: Compass,
      description:
        'Browse short audio clips, generate an 8-stop Mood Journey share card, or click اردو in the header for full right-to-left Urdu typography.',
      actionText: 'Explore or Next',
    },
    {
      step: 6,
      title: 'Step 6: Creators & Admin Dashboard',
      icon: ShieldCheck,
      description:
        'Submit original MP3/AAC tracks in Creator Studio. Admins can inspect A/B confidence intervals, offline Evaluation charts, Audit logs, and the Review queue.',
      actionText: 'Finish tour',
    },
  ];

  const current = steps[tourStep - 1] || steps[0];
  const Icon = current.icon;

  const handleNext = () => {
    if (tourStep === 6) {
      exitTour();
    } else {
      nextTourStep();
    }
  };

  return (
    <div className="fixed top-24 left-4 right-4 sm:left-auto sm:right-6 z-50 sm:max-w-sm sm:w-full bg-zinc-900 border-2 border-teal-500/80 rounded-2xl shadow-2xl p-5 text-zinc-100 backdrop-blur-md animate-in fade-in slide-in-from-right-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 text-teal-400 font-semibold text-xs tracking-wider uppercase font-mono">
          <Sparkles className="w-4 h-4" />
          <span>Demo Tour · Step {tourStep} of 6</span>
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
