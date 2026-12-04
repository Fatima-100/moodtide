import { metaOf } from './mood';

export interface JourneyStop {
  song_id?: string;
  title: string;
  artist: string;
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Linearly interpolate between two hex colours (t in [0, 1]). */
export function interpolateHex(fromHex: string, toHex: string, t: number): string {
  const ratio = Math.min(1, Math.max(0, t));
  const [r1, g1, b1] = parseHex(fromHex);
  const [r2, g2, b2] = parseHex(toHex);
  const r = Math.round(r1 + (r2 - r1) * ratio);
  const g = Math.round(g1 + (g2 - g1) * ratio);
  const b = Math.round(b1 + (b2 - b1) * ratio);
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** Returns 8 colour-interpolated stops for the Mood Journey SVG & share card (B31). */
export function buildJourneyStops(
  startMood: string | null | undefined,
  targetMood: string | null | undefined,
  songs: JourneyStop[] = [],
  count = 8,
): Array<{ index: number; color: string; song: JourneyStop | null }> {
  const startHex = metaOf(startMood).color;
  const endHex = metaOf(targetMood).color;
  const denom = Math.max(1, count - 1);
  return Array.from({ length: count }, (_, i) => ({
    index: i,
    color: interpolateHex(startHex, endHex, i / denom),
    song: songs[i] ?? null,
  }));
}

/** Draws a 1080x1920 Mood Journey story card onto a canvas and exports it via toBlob. */
export async function shareJourneyImage(opts: {
  name: string;
  startMood: string | null | undefined;
  targetMood: string | null | undefined;
  songs: JourneyStop[];
}): Promise<'shared' | 'downloaded'> {
  const W = 1080;
  const H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is not available');

  const startMeta = metaOf(opts.startMood);
  const endMeta = metaOf(opts.targetMood);
  const stops = buildJourneyStops(opts.startMood, opts.targetMood, opts.songs, 8);

  // Dark gradient backdrop infused with start -> end mood colours
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, W, H);
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, `${startMeta.color}44`);
  grad.addColorStop(0.5, '#18181b88');
  grad.addColorStop(1, `${endMeta.color}44`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Header
  ctx.fillStyle = '#2dd4bf';
  ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
  ctx.fillText('MOODTIDE JOURNEY', 96, 130);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 64px system-ui, -apple-system, sans-serif';
  const titleText = opts.name.length > 26 ? `${opts.name.slice(0, 25)}…` : opts.name;
  ctx.fillText(titleText, 96, 225);

  ctx.fillStyle = '#a1a1aa';
  ctx.font = '500 38px system-ui, -apple-system, sans-serif';
  ctx.fillText(`${startMeta.label}  →  ${endMeta.label}`, 96, 295);

  // Connecting vertical path line + 8 stops
  const startY = 420;
  const stepY = 165;
  const lineX = 148;

  const lineGrad = ctx.createLinearGradient(0, startY, 0, startY + stepY * 7);
  lineGrad.addColorStop(0, startMeta.color);
  lineGrad.addColorStop(1, endMeta.color);
  ctx.strokeStyle = lineGrad;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(lineX, startY);
  ctx.lineTo(lineX, startY + stepY * 7);
  ctx.stroke();

  stops.forEach((stop, i) => {
    const cy = startY + i * stepY;
    // Outer ring
    ctx.fillStyle = '#09090b';
    ctx.beginPath();
    ctx.arc(lineX, cy, 32, 0, Math.PI * 2);
    ctx.fill();

    // Mood dot
    ctx.fillStyle = stop.color;
    ctx.beginPath();
    ctx.arc(lineX, cy, 22, 0, Math.PI * 2);
    ctx.fill();

    const trackTitle = stop.song?.title || `Step ${i + 1}`;
    const trackArtist = stop.song?.artist || (i === 0 ? startMeta.label : i === 7 ? endMeta.label : 'Transition');

    ctx.fillStyle = '#f4f4f5';
    ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
    const trimmedTitle = trackTitle.length > 34 ? `${trackTitle.slice(0, 33)}…` : trackTitle;
    ctx.fillText(trimmedTitle, 215, cy - 6);

    ctx.fillStyle = '#a1a1aa';
    ctx.font = 'normal 26px system-ui, -apple-system, sans-serif';
    const trimmedArtist = trackArtist.length > 42 ? `${trackArtist.slice(0, 41)}…` : trackArtist;
    ctx.fillText(trimmedArtist, 215, cy + 32);
  });

  // Footer
  ctx.fillStyle = '#71717a';
  ctx.font = '500 28px system-ui, -apple-system, sans-serif';
  ctx.fillText('Generated with MoodTide · Mood-Aware Music Journey', 96, 1810);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not export image'))), 'image/png');
  });

  const fileName = `${opts.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'moodtide-journey'}.png`;
  const file = new File([blob], fileName, { type: 'image/png' });

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({
        title: opts.name,
        text: `My MoodTide journey from ${startMeta.label} to ${endMeta.label}`,
        files: [file],
      });
      return 'shared';
    } catch (e: any) {
      if (e?.name === 'AbortError') return 'shared';
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}
