export interface LyricLine {
  timeSec: number;
  text: string;
}

export interface LyricsResult {
  status: 'synced' | 'plain' | 'instrumental' | 'not_found' | 'error';
  syncedLines: LyricLine[];
  plainText: string;
  trackName?: string;
  artistName?: string;
}

const LRCLIB_BASE = 'https://lrclib.net/api';

// In-memory session cache only (never store lyrics in DB or localStorage).
const sessionLyricsCache = new Map<string, LyricsResult>();

export function _clearLyricsCacheForTest(): void {
  sessionLyricsCache.clear();
}

export function parseLrc(lrc: string): LyricLine[] {
  if (!lrc || typeof lrc !== 'string') return [];
  const lines: LyricLine[] = [];
  const tagRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

  for (const rawLine of lrc.split(/\r?\n/)) {
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    tagRegex.lastIndex = 0;
    while ((match = tagRegex.exec(rawLine)) !== null) {
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      const fracStr = match[3] || '0';
      const frac = Number(fracStr) / Math.pow(10, fracStr.length);
      if (Number.isFinite(mins) && Number.isFinite(secs) && Number.isFinite(frac)) {
        timestamps.push(mins * 60 + secs + frac);
      }
    }
    if (timestamps.length === 0) continue;
    const text = rawLine.replace(tagRegex, '').trim();
    if (!text) continue;
    for (const timeSec of timestamps) {
      lines.push({ timeSec, text });
    }
  }

  return lines.sort((a, b) => a.timeSec - b.timeSec);
}

export function findActiveLyricIndex(lines: LyricLine[], currentSec: number): number {
  if (!lines.length || currentSec < lines[0].timeSec) return -1;
  let active = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].timeSec <= currentSec + 0.15) {
      active = i;
    } else {
      break;
    }
  }
  return active;
}

function normalizeLrcRecord(rec: any): LyricsResult | null {
  if (!rec || typeof rec !== 'object') return null;
  if (rec.instrumental) {
    return {
      status: 'instrumental',
      syncedLines: [],
      plainText: '',
      trackName: rec.trackName,
      artistName: rec.artistName,
    };
  }
  if (typeof rec.syncedLyrics === 'string' && rec.syncedLyrics.trim()) {
    const syncedLines = parseLrc(rec.syncedLyrics);
    if (syncedLines.length > 0) {
      return {
        status: 'synced',
        syncedLines,
        plainText: rec.plainLyrics || syncedLines.map((l) => l.text).join('\n'),
        trackName: rec.trackName,
        artistName: rec.artistName,
      };
    }
  }
  if (typeof rec.plainLyrics === 'string' && rec.plainLyrics.trim()) {
    return {
      status: 'plain',
      syncedLines: [],
      plainText: rec.plainLyrics.trim(),
      trackName: rec.trackName,
      artistName: rec.artistName,
    };
  }
  return null;
}

export async function fetchLyrics(params: {
  title: string;
  artist?: string | null;
  durationSec?: number | null;
  signal?: AbortSignal;
}): Promise<LyricsResult> {
  const title = (params.title || '').trim();
  const artist = (params.artist || '').trim();
  if (!title) {
    return { status: 'not_found', syncedLines: [], plainText: '' };
  }

  const cacheKey = `${title.toLowerCase()}::${artist.toLowerCase()}::${Math.round(params.durationSec || 0)}`;
  const cached = sessionLyricsCache.get(cacheKey);
  if (cached) return cached;

  try {
    if (artist) {
      const qs = new URLSearchParams({ track_name: title, artist_name: artist });
      if (params.durationSec && params.durationSec > 0) {
        qs.set('duration', String(Math.round(params.durationSec)));
      }
      const getRes = await fetch(`${LRCLIB_BASE}/get?${qs.toString()}`, {
        headers: { Accept: 'application/json' },
        signal: params.signal,
      });
      if (getRes.ok) {
        const json = await getRes.json().catch(() => null);
        const normalized = normalizeLrcRecord(json);
        if (normalized) {
          sessionLyricsCache.set(cacheKey, normalized);
          return normalized;
        }
      }
    }

    const searchQs = new URLSearchParams({ track_name: title });
    if (artist) searchQs.set('artist_name', artist);
    const searchRes = await fetch(`${LRCLIB_BASE}/search?${searchQs.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: params.signal,
    });
    if (searchRes.ok) {
      const list = await searchRes.json().catch(() => []);
      if (Array.isArray(list)) {
        const candidates = list.map(normalizeLrcRecord).filter((x): x is LyricsResult => Boolean(x));
        const best =
          candidates.find((c) => c.status === 'synced') ||
          candidates.find((c) => c.status === 'plain') ||
          candidates[0];
        if (best) {
          sessionLyricsCache.set(cacheKey, best);
          return best;
        }
      }
    }

    const notFound: LyricsResult = { status: 'not_found', syncedLines: [], plainText: '' };
    sessionLyricsCache.set(cacheKey, notFound);
    return notFound;
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
    return { status: 'error', syncedLines: [], plainText: '' };
  }
}
