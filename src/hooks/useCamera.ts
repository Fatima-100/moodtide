import { useCallback, useEffect, useRef, useState } from 'react';

export type CameraErrorCode =
  | 'non_https'
  | 'unsupported'
  | 'denied'
  | 'missing'
  | 'busy'
  | 'unknown';

export const CAMERA_ERROR_MESSAGES: Record<CameraErrorCode, string> = {
  non_https:
    'Camera access needs a secure HTTPS connection (or localhost). You can use Mood Quiz or Voice Check-in instead.',
  unsupported:
    'This browser does not support camera access. Try Mood Quiz or Voice Check-in instead.',
  denied:
    'Camera permission was denied. Allow camera access in your browser bar if you want to retry, or pick a mood below.',
  missing:
    'No front camera was found on this device. You can use Mood Quiz or Voice Check-in instead.',
  busy:
    'Your camera is currently being used by another app or tab. Close it and try again, or pick a mood below.',
  unknown:
    'Could not open the camera right now. Please try again or use Mood Quiz or Voice Check-in.',
};

export function mapCameraError(err: unknown): CameraErrorCode {
  const name = String((err as { name?: string })?.name || '');
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return 'denied';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return 'missing';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return 'busy';
  }
  return 'unknown';
}

export function isSecureCameraContext(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.isSecureContext) return true;
  const host = window.location?.hostname || '';
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

export function isCameraApiSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getUserMedia === 'function'
  );
}

/** FM13: Lower resolution & FPS automatically on lower-core / slower devices. */
export function isLowPowerDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const cores = Number(navigator.hardwareConcurrency || 8);
  const mem = Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory || 8);
  return cores <= 4 || mem <= 2;
}

export interface UseCameraOptions {
  /** Called whenever the camera stops automatically (e.g., tab hidden / page change). */
  onAutoStop?: () => void;
}

/**
 * FM06: Safe front-camera hook.
 * - Requests small front-facing video with audio: false (no recording, no mic).
 * - Automatically stops every track when the tab is hidden, the page unloads, or the component unmounts.
 * - Returns plain-language error messages for denied, missing, busy, or non-HTTPS contexts.
 */
export function useCamera(options: UseCameraOptions = {}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const onAutoStopRef = useRef(options.onAutoStop);
  onAutoStopRef.current = options.onAutoStop;

  const [active, setActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [errorCode, setErrorCode] = useState<CameraErrorCode | null>(null);

  const lowPower = isLowPowerDevice();
  const supported = isCameraApiSupported();

  const stop = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore already-stopped track
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.srcObject = null;
      } catch {
        // ignore detached video element
      }
    }
    setActive(false);
    setStarting(false);
  }, []);

  const start = useCallback(async (): Promise<MediaStream | null> => {
    stop();
    setErrorCode(null);

    if (!isSecureCameraContext()) {
      setErrorCode('non_https');
      return null;
    }
    if (!isCameraApiSupported()) {
      setErrorCode('unsupported');
      return null;
    }

    setStarting(true);
    try {
      const constraints: MediaStreamConstraints = {
        audio: false,
        video: {
          facingMode: { ideal: 'user' },
          width: { ideal: lowPower ? 240 : 320, max: 480 },
          height: { ideal: lowPower ? 180 : 240, max: 360 },
          frameRate: { ideal: lowPower ? 12 : 18, max: 24 },
        },
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.muted = true;
        videoRef.current.playsInline = true;
        await videoRef.current.play().catch(() => {});
      }
      setActive(true);
      setStarting(false);
      return stream;
    } catch (err) {
      stop();
      setErrorCode(mapCameraError(err));
      return null;
    }
  }, [lowPower, stop]);

  // FM06: Turn camera off within 1 second when tab is hidden, page changes, or user leaves
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden' && streamRef.current) {
        stop();
        onAutoStopRef.current?.();
      }
    };
    const handlePageHide = () => {
      if (streamRef.current) {
        stop();
        onAutoStopRef.current?.();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      stop();
    };
  }, [stop]);

  return {
    videoRef,
    stream: streamRef.current,
    active,
    starting,
    errorCode,
    error: errorCode ? CAMERA_ERROR_MESSAGES[errorCode] : null,
    lowPower,
    supported,
    targetFps: lowPower ? 10 : 15,
    start,
    stop,
    clearError: () => setErrorCode(null),
  };
}
