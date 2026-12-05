import React, { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { dismissInstallPrompt, isStandaloneMode, recordVisitAndCheckEligible } from '../lib/pwa';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const InstallPromptBanner: React.FC = () => {
  const [eligible, setEligible] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    if (isStandaloneMode()) return;
    setEligible(recordVisitAndCheckEligible());

    const onBeforeInstall = (ev: Event) => {
      ev.preventDefault();
      setDeferredPrompt(ev as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setDeferredPrompt(null);
      setEligible(false);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (!eligible || !deferredPrompt || isStandaloneMode()) return null;

  const handleInstall = async () => {
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'dismissed') {
        dismissInstallPrompt();
      }
    } finally {
      setDeferredPrompt(null);
      setEligible(false);
    }
  };

  const handleDismiss = () => {
    dismissInstallPrompt();
    setEligible(false);
  };

  return (
    <div
      role="region"
      aria-label="Install MoodTide app"
      className="fixed bottom-24 sm:bottom-20 start-4 end-4 sm:start-auto sm:end-6 sm:max-w-sm z-40 rounded-2xl border border-teal-500/40 bg-zinc-900/95 backdrop-blur-xl shadow-2xl p-4 flex items-center justify-between gap-3"
    >
      <div className="min-w-0">
        <p className="text-sm font-semibold text-white">Install MoodTide app</p>
        <p className="text-xs text-zinc-400 mt-0.5">
          Quick launch and lock-screen controls from your home screen.
        </p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={handleInstall}
          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-xl bg-teal-500 hover:bg-teal-400 text-zinc-950 text-xs font-bold transition"
        >
          <Download className="w-3.5 h-3.5" />
          Install
        </button>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Not now"
          className="p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
