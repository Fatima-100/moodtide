import React, { useEffect, useState } from 'react';
import { Disc3, Headphones, Music2, Radio, Waves } from 'lucide-react';

interface CoverArtProps {
  src?: string | null;
  alt?: string;
  className?: string;
  iconClassName?: string;
  loading?: 'lazy' | 'eager';
}

const COVER_PALETTES = [
  'from-teal-500/85 via-cyan-600/70 to-slate-950',
  'from-sky-500/85 via-indigo-600/70 to-slate-950',
  'from-emerald-500/85 via-teal-700/70 to-slate-950',
  'from-violet-500/85 via-indigo-700/70 to-slate-950',
  'from-amber-500/80 via-orange-700/70 to-slate-950',
  'from-rose-500/80 via-purple-700/70 to-slate-950',
  'from-cyan-500/85 via-blue-700/70 to-slate-950',
  'from-fuchsia-500/75 via-indigo-700/70 to-slate-950',
  'from-teal-400/85 via-emerald-700/70 to-slate-950',
  'from-indigo-400/85 via-sky-700/70 to-slate-950',
];

const ICONS = [Music2, Disc3, Waves, Headphones, Radio];

// Replace third-party music-video / streaming thumbnails with presentation-safe abstract vinyl art
const EXTERNAL_THUMB_RE = /(ytimg\.com|youtube\.com|ggpht\.com|googleusercontent\.com|audius|jamendo\.com|cloudfront\.net|scdn\.co|sndcdn\.com)/i;

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Presentation-safe artwork component:
 * - Replaces raw YouTube / Audius / Jamendo music-video stills with clean, deterministic
 *   Liquid-Glass vinyl & soundwave covers so browsing is always modest, cohesive, and instant.
 * - Falls back cleanly on broken image URLs.
 */
export const CoverArt: React.FC<CoverArtProps> = ({
  src,
  alt = '',
  className = 'w-full h-full object-cover',
  iconClassName = 'w-5 h-5 text-white/85',
  loading,
}) => {
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setBroken(false);
  }, [src]);

  const useSafeAbstract = !src || broken || EXTERNAL_THUMB_RE.test(src);

  if (useSafeAbstract) {
    const seed = hashString(`${src || ''}|${alt || ''}`);
    const palette = COVER_PALETTES[seed % COVER_PALETTES.length];
    const Icon = ICONS[seed % ICONS.length];
    return (
      <div
        aria-hidden="true"
        className={`${className} relative overflow-hidden bg-gradient-to-br ${palette} flex items-center justify-center select-none`}
      >
        <span className="pointer-events-none absolute w-[140%] aspect-square rounded-full border border-white/10" />
        <span className="pointer-events-none absolute w-[92%] aspect-square rounded-full border border-white/15" />
        <span className="pointer-events-none absolute -top-1/3 -right-1/4 w-2/3 aspect-square rounded-full bg-white/15 blur-xl" />
        <Icon className={`${iconClassName} relative z-10 text-white/90 drop-shadow`} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading={loading}
      onError={() => setBroken(true)}
      className={className}
    />
  );
};
