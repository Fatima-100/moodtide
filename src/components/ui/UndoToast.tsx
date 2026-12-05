import React, { useEffect, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';

export interface UndoToastProps {
  open: boolean;
  message: string;
  durationMs?: number;
  onUndo: () => void;
  onDismiss: () => void;
}

export const UndoToast: React.FC<UndoToastProps> = ({
  open,
  message,
  durationMs = 5000,
  onUndo,
  onDismiss,
}) => {
  const [remainingMs, setRemainingMs] = useState(durationMs);

  useEffect(() => {
    if (!open) return;
    setRemainingMs(durationMs);
    const start = Date.now();
    const iv = setInterval(() => {
      const left = Math.max(0, durationMs - (Date.now() - start));
      setRemainingMs(left);
      if (left <= 0) {
        clearInterval(iv);
        onDismiss();
      }
    }, 100);
    return () => clearInterval(iv);
  }, [open, durationMs, onDismiss]);

  if (!open) return null;
  const pct = durationMs > 0 ? Math.max(0, Math.min(100, (remainingMs / durationMs) * 100)) : 0;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-24 sm:bottom-20 start-4 end-4 sm:start-auto sm:end-6 sm:w-80 z-50 rounded-2xl border border-zinc-700 bg-zinc-900/95 text-zinc-100 shadow-2xl overflow-hidden backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-2 px-4 py-3 text-xs">
        <span className="truncate font-medium">{message}</span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              onUndo();
              onDismiss();
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-teal-500 hover:bg-teal-400 text-zinc-950 font-bold px-2.5 py-1 transition"
          >
            <RotateCcw className="w-3 h-3" />
            Undo
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss undo notification"
            className="p-1 rounded text-zinc-400 hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <div className="h-0.5 bg-zinc-800">
        <div className="h-full bg-teal-400 transition-all duration-100" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
};
