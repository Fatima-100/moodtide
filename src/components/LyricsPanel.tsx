import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlignLeft, ExternalLink, Loader2, Music } from 'lucide-react';
import { fetchLyrics, findActiveLyricIndex, LyricsResult } from '../lib/lyrics';
import { useI18n } from '../i18n';

interface LyricsPanelProps {
  title: string;
  artist?: string | null;
  durationSec?: number | null;
  progressSec: number;
  onSeek: (sec: number) => void;
}

export const LyricsPanel: React.FC<LyricsPanelProps> = ({
  title,
  artist,
  durationSec,
  progressSec,
  onSeek,
}) => {
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<LyricsResult | null>(null);
  const activeLineRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    fetchLyrics({
      title,
      artist,
      durationSec,
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted) {
          setResult(res);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setResult({ status: 'error', syncedLines: [], plainText: '' });
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [title, artist, durationSec]);

  const activeIdx = useMemo(() => {
    if (!result || result.status !== 'synced') return -1;
    return findActiveLyricIndex(result.syncedLines, progressSec);
  }, [result, progressSec]);

  useEffect(() => {
    if (activeIdx < 0 || !activeLineRef.current) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    activeLineRef.current.scrollIntoView({
      block: 'nearest',
      behavior: prefersReduced ? 'auto' : 'smooth',
    });
  }, [activeIdx]);

  return (
    <section
      aria-label={t('player.lyrics')}
      className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4 space-y-3"
    >
      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-zinc-200">
        <div className="flex items-center gap-2">
          <AlignLeft className="w-4 h-4 text-teal-400" />
          <span>{t('player.lyrics')}</span>
        </div>
        {result?.status === 'synced' && (
          <span className="text-[10px] font-mono uppercase text-teal-400">Synced</span>
        )}
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-6 justify-center text-xs text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin text-teal-400" />
          <span>{t('player.lyricsLoading')}</span>
        </div>
      ) : result?.status === 'synced' ? (
        <div className="max-h-64 overflow-y-auto space-y-1.5 pe-1">
          {result.syncedLines.map((line, i) => {
            const active = i === activeIdx;
            return (
              <button
                key={`${line.timeSec}-${i}`}
                ref={active ? activeLineRef : undefined}
                type="button"
                onClick={() => onSeek(line.timeSec)}
                dir="auto"
                className={`block w-full text-start px-2.5 py-1 rounded-lg text-sm transition ${
                  active
                    ? 'bg-teal-500/15 text-teal-200 font-semibold'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
                }`}
              >
                {line.text}
              </button>
            );
          })}
        </div>
      ) : result?.status === 'plain' ? (
        <pre
          dir="auto"
          className="max-h-64 overflow-y-auto whitespace-pre-wrap font-sans text-sm text-zinc-300 leading-relaxed pe-1"
        >
          {result.plainText}
        </pre>
      ) : result?.status === 'instrumental' ? (
        <div className="py-5 text-center text-xs text-zinc-400 flex items-center justify-center gap-2">
          <Music className="w-4 h-4 text-zinc-500" />
          <span>{t('player.lyricsInstrumental')}</span>
        </div>
      ) : (
        <p className="py-5 text-center text-xs text-zinc-400">
          {t('player.lyricsUnavailable')}
        </p>
      )}

      <div className="pt-2 border-t border-zinc-800/70 flex items-center justify-end">
        <a
          href="https://lrclib.net"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-teal-300"
        >
          <span>{t('player.lyricsCredit')}</span>
          <ExternalLink className="w-3 h-3" />
        </a>
      </div>
    </section>
  );
};
