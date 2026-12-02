import React, { useEffect } from 'react';

export interface ToastProps {
  open: boolean;
  message: string;
  tone?: 'info' | 'success' | 'error';
  onClose?: () => void;
  durationMs?: number;
}

const TONES: Record<NonNullable<ToastProps['tone']>, string> = {
  info: 'border-zinc-700 bg-zinc-900 text-zinc-100',
  success: 'border-teal-500/40 bg-teal-950/90 text-teal-100',
  error: 'border-rose-500/40 bg-rose-950/90 text-rose-100',
};

export const Toast: React.FC<ToastProps> = ({
  open,
  message,
  tone = 'info',
  onClose,
  durationMs = 4000,
}) => {
  useEffect(() => {
    if (!open || !onClose || durationMs <= 0) return;
    const t = setTimeout(onClose, durationMs);
    return () => clearTimeout(t);
  }, [open, onClose, durationMs]);

  if (!open) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm shadow-lg ${TONES[tone]}`}
    >
      <span>{message}</span>
      {onClose && (
        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={onClose}
          className="rounded px-1.5 py-0.5 text-xs opacity-75 hover:opacity-100"
        >
          ✕
        </button>
      )}
    </div>
  );
};
