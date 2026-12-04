import type { SignedUploadSpec } from './api';

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB
export const ALLOWED_AUDIO_MIMES = new Set(['audio/mpeg', 'audio/aac']);

/** Map browser File metadata into canonical backend MIME ('audio/mpeg' | 'audio/aac'), or null if unsupported. */
export function resolveAudioContentType(file: { name?: string; type?: string }): 'audio/mpeg' | 'audio/aac' | null {
  const mime = (file.type || '').split(';')[0].trim().toLowerCase();
  if (mime === 'audio/mpeg' || mime === 'audio/mp3') return 'audio/mpeg';
  if (mime === 'audio/aac' || mime === 'audio/x-aac') return 'audio/aac';
  const ext = (file.name || '').split('.').pop()?.toLowerCase();
  if (ext === 'mp3') return 'audio/mpeg';
  if (ext === 'aac') return 'audio/aac';
  return null;
}

export interface AudioFileValidation {
  ok: boolean;
  contentType?: 'audio/mpeg' | 'audio/aac';
  error?: string;
}

/** Validate audio file format (MP3/AAC) and size (<= 15 MB) client-side before requesting a signed upload. */
export function validateAudioFile(file: { name: string; size: number; type: string } | null): AudioFileValidation {
  if (!file) return { ok: false, error: 'Please select an MP3 or AAC audio file.' };
  const contentType = resolveAudioContentType(file);
  if (!contentType || !ALLOWED_AUDIO_MIMES.has(contentType)) {
    return { ok: false, error: 'Only MP3 (.mp3) and AAC (.aac) audio files are supported.' };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: 'Selected audio file is empty.' };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return { ok: false, error: `File exceeds the 15 MB limit (${formatBytes(file.size)}).` };
  }
  return { ok: true, contentType };
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Upload a File to a signed PUT URL with real upload progress via XMLHttpRequest. */
export function putSignedUpload(
  spec: SignedUploadSpec,
  file: File,
  onProgress: (percent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(spec.method || 'PUT', spec.url, true);
    for (const [k, v] of Object.entries(spec.headers || {})) {
      xhr.setRequestHeader(k, v);
    }
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error(`Storage upload failed (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error('Network error during audio upload.'));
    xhr.onabort = () => reject(new Error('Upload was cancelled.'));
    xhr.send(file);
  });
}

export function artistInitials(name: string): string {
  const parts = (name || '?').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function buildArtistShareUrl(origin: string, artist: { artist_id?: string | null; name: string }): string {
  const base = origin.replace(/\/$/, '');
  const qs = new URLSearchParams({ page: 'artist' });
  if (artist.artist_id) qs.set('artist', artist.artist_id);
  if (artist.name) qs.set('artistName', artist.name);
  return `${base}/?${qs.toString()}`;
}

export interface ArtistTarget {
  artistId: string | null;
  artistName: string | null;
}

export function parseArtistTargetFromSearch(search: string): ArtistTarget | null {
  const qs = new URLSearchParams(search || '');
  if (qs.get('page') !== 'artist') return null;
  const artistId = qs.get('artist')?.trim() || null;
  const artistName = qs.get('artistName')?.trim() || null;
  if (!artistId && !artistName) return null;
  return { artistId, artistName };
}

export function openArtistPage(target: { artistId?: string | null; artistName: string }): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('moodtide:open-artist', {
      detail: { artistId: target.artistId || null, artistName: target.artistName },
    })
  );
}
