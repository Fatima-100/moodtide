export interface MediaSessionSong {
  title?: string | null;
  artist?: string | null;
  genre?: string | null;
  cover_url?: string | null;
}

export interface MediaSessionHandlers {
  onPlay?: () => void;
  onPause?: () => void;
  onNext?: () => void;
  onPrevious?: () => void;
  onSeekTo?: (sec: number) => void;
  onSeekBackward?: () => void;
  onSeekForward?: () => void;
}

function getMediaSession(): MediaSession | null {
  if (typeof navigator === 'undefined') return null;
  return 'mediaSession' in navigator ? navigator.mediaSession : null;
}

export function updateMediaSessionMetadata(song: MediaSessionSong | null): void {
  const ms = getMediaSession();
  if (!ms) return;
  if (!song) {
    ms.metadata = null;
    return;
  }
  const artwork: MediaImage[] = song.cover_url
    ? [{ src: song.cover_url, sizes: '512x512' }]
    : [
        { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      ];

  const init: MediaMetadataInit = {
    title: song.title || 'MoodTide Track',
    artist: song.artist || 'MoodTide',
    album: song.genre || 'MoodTide',
    artwork,
  };

  ms.metadata =
    typeof MediaMetadata !== 'undefined'
      ? new MediaMetadata(init)
      : (init as unknown as MediaMetadata);
}

export function updateMediaSessionPlaybackState(state: 'none' | 'paused' | 'playing'): void {
  const ms = getMediaSession();
  if (!ms) return;
  try {
    ms.playbackState = state;
  } catch {
    // ignore browser quirks
  }
}

export function updateMediaSessionPosition(opts: { duration: number; position: number }): void {
  const ms = getMediaSession();
  if (!ms || typeof ms.setPositionState !== 'function') return;
  if (!Number.isFinite(opts.duration) || opts.duration <= 0) return;
  const position = Math.max(0, Math.min(opts.position, opts.duration));
  try {
    ms.setPositionState({ duration: opts.duration, playbackRate: 1, position });
  } catch {
    // ignore unsupported state errors
  }
}

export function setMediaSessionHandlers(handlers: MediaSessionHandlers): () => void {
  const ms = getMediaSession();
  if (!ms || typeof ms.setActionHandler !== 'function') return () => {};

  const pairs: Array<[MediaSessionAction, MediaSessionActionHandler | null]> = [
    ['play', handlers.onPlay ? () => handlers.onPlay?.() : null],
    ['pause', handlers.onPause ? () => handlers.onPause?.() : null],
    ['nexttrack', handlers.onNext ? () => handlers.onNext?.() : null],
    ['previoustrack', handlers.onPrevious ? () => handlers.onPrevious?.() : null],
    [
      'seekto',
      handlers.onSeekTo
        ? (details) => {
            if (typeof details.seekTime === 'number') handlers.onSeekTo?.(details.seekTime);
          }
        : null,
    ],
    ['seekbackward', handlers.onSeekBackward ? () => handlers.onSeekBackward?.() : null],
    ['seekforward', handlers.onSeekForward ? () => handlers.onSeekForward?.() : null],
  ];

  for (const [action, fn] of pairs) {
    try {
      ms.setActionHandler(action, fn);
    } catch {
      // action unsupported on this browser
    }
  }

  return () => {
    for (const [action] of pairs) {
      try {
        ms.setActionHandler(action, null);
      } catch {
        // ignore
      }
    }
  };
}
