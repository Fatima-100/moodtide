/**
 * Helpers for shareable public playlist URLs (/p/:slug).
 */

export function parsePublicPlaylistSlug(pathname: string): string | null {
  const match = String(pathname || '').match(/^\/p\/([^/?#]+)/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export function buildPublicPlaylistUrl(slug: string, origin?: string): string {
  const base =
    origin ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://moodtide.app');
  return `${base.replace(/\/$/, '')}/p/${encodeURIComponent(slug)}`;
}
