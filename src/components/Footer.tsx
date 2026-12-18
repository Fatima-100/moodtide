import React from 'react';
import { FeedbackWidget } from './FeedbackWidget';

interface FooterProps {
  onNavigateTab?: (tab: string) => void;
  currentPage?: string;
}

export const Footer: React.FC<FooterProps> = ({ onNavigateTab, currentPage }) => {
  return (
    <footer className="w-full border-t border-zinc-800/80 bg-zinc-950/90 py-6 px-6 mt-16 mb-40 sm:mb-24 text-xs text-zinc-500">
      <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4">
        <p className="text-zinc-400 font-medium">
          MoodTide — music recommendations powered by your mood.
        </p>
        <div className="flex flex-wrap items-center gap-4">
          {onNavigateTab && (
            <>
              <button
                type="button"
                onClick={() => onNavigateTab('pricing')}
                className="text-zinc-400 hover:text-teal-300 underline-offset-4 hover:underline"
              >
                Pricing
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('ethics')}
                className="text-zinc-400 hover:text-teal-300 underline-offset-4 hover:underline"
              >
                Privacy &amp; Ethics
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('safety')}
                className="text-emerald-300/90 hover:text-emerald-200 underline-offset-4 hover:underline"
              >
                I need help now
              </button>
            </>
          )}
          {currentPage && <FeedbackWidget page={currentPage} inline />}
          <p className="text-zinc-600">© {new Date().getFullYear()} MoodTide</p>
        </div>
      </div>
    </footer>
  );
};
