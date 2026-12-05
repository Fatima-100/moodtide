import { metaOf } from './mood';

export interface RecapInput {
  displayName?: string | null;
  topMood?: string | null;
  topGenre?: string | null;
  topArtist?: string | null;
  topStyle?: string | null;
  minutes?: number | null;
  plays?: number | null;
}

export interface RecapSummary {
  displayName: string;
  topMoodLabel: string;
  topMoodColor: string;
  topGenre: string;
  topArtist: string;
  topStyle: string;
  minutesLabel: string;
  playsLabel: string;
}

export function buildRecapSummary(input: RecapInput): RecapSummary {
  const moodInfo = metaOf(input.topMood || 'calm');
  const mins = Math.max(0, Math.round(Number(input.minutes || 0)));
  const plays = Math.max(0, Math.round(Number(input.plays || 0)));
  return {
    displayName: input.displayName?.trim() || 'Listener',
    topMoodLabel: moodInfo.label,
    topMoodColor: moodInfo.color,
    topGenre: input.topGenre?.trim() || 'Acoustic & Calm',
    topArtist: input.topArtist?.trim() || 'Your Favourites',
    topStyle: input.topStyle?.trim() || 'Balanced Listener',
    minutesLabel: `${mins} min`,
    playsLabel: `${plays} plays`,
  };
}

/** Draws a 1080x1920 Monthly Recap card onto a canvas and exports via Web Share API or PNG download. */
export async function shareMonthlyRecapImage(input: RecapInput): Promise<'shared' | 'downloaded'> {
  const W = 1080;
  const H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is not available');

  const summary = buildRecapSummary(input);

  // Backdrop
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, W, H);
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, `${summary.topMoodColor}44`);
  grad.addColorStop(0.55, '#18181b99');
  grad.addColorStop(1, '#2dd4bf33');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Header
  ctx.fillStyle = '#2dd4bf';
  ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
  ctx.fillText('MOODTIDE MONTHLY RECAP', 96, 140);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 68px system-ui, -apple-system, sans-serif';
  ctx.fillText(summary.displayName.slice(0, 22), 96, 236);

  ctx.fillStyle = '#a1a1aa';
  ctx.font = '500 34px system-ui, -apple-system, sans-serif';
  ctx.fillText('Last 30 days of calm, music, and mood', 96, 300);

  // Ambient orb
  const orbX = W / 2;
  const orbY = 580;
  const radial = ctx.createRadialGradient(orbX, orbY, 20, orbX, orbY, 210);
  radial.addColorStop(0, `${summary.topMoodColor}cc`);
  radial.addColorStop(0.55, `${summary.topMoodColor}44`);
  radial.addColorStop(1, 'rgba(9,9,11,0)');
  ctx.fillStyle = radial;
  ctx.beginPath();
  ctx.arc(orbX, orbY, 210, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.font = 'bold 52px system-ui, -apple-system, sans-serif';
  ctx.fillText(summary.topMoodLabel, orbX, orbY + 18);
  ctx.fillStyle = '#d4d4d8';
  ctx.font = '500 28px system-ui, -apple-system, sans-serif';
  ctx.fillText('Dominant Mood', orbX, orbY + 64);
  ctx.textAlign = 'left';

  // Stat cards
  const rows: Array<[string, string]> = [
    ['TOP GENRE', summary.topGenre],
    ['TOP ARTIST', summary.topArtist],
    ['LISTENING STYLE', summary.topStyle],
    ['TIME TUNED IN', `${summary.minutesLabel} · ${summary.playsLabel}`],
  ];

  rows.forEach(([label, value], i) => {
    const y = 860 + i * 210;
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(96, y, W - 192, 168, 28);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#2dd4bf';
    ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
    ctx.fillText(label, 140, y + 60);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 44px system-ui, -apple-system, sans-serif';
    const trimmed = value.length > 30 ? `${value.slice(0, 29)}…` : value;
    ctx.fillText(trimmed, 140, y + 124);
  });

  // Footer
  ctx.fillStyle = '#71717a';
  ctx.font = '500 28px system-ui, -apple-system, sans-serif';
  ctx.fillText('MoodTide · Music that meets you where you are', 96, 1810);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not export image'))), 'image/png');
  });

  const slug = summary.displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'listener';
  const fileName = `moodtide-recap-${slug}.png`;
  const file = new File([blob], fileName, { type: 'image/png' });

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({
        title: `${summary.displayName}'s MoodTide Recap`,
        text: `Top mood: ${summary.topMoodLabel} · Top genre: ${summary.topGenre}`,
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
