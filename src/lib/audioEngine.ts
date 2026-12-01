// One HTMLAudioElement for Jamendo, Audius and uploaded songs. B10 will extend this file.
type Handlers = {
  onEnded?: () => void;
  onError?: (message: string) => void;
  onBuffering?: (buffering: boolean) => void;
};

let el: HTMLAudioElement | null = null;
let handlers: Handlers = {};
let vol = 0.65;

const get = (): HTMLAudioElement => {
  if (!el) {
    const a = new Audio();
    a.preload = 'auto';
    a.volume = vol;
    a.addEventListener('ended', () => handlers.onEnded?.());
    a.addEventListener('error', () => {
      if (!a.getAttribute('src')) return; // ignore the reset done by stop()
      handlers.onError?.('This audio file could not be played');
    });
    a.addEventListener('waiting', () => handlers.onBuffering?.(true));
    a.addEventListener('playing', () => handlers.onBuffering?.(false));
    el = a;
  }
  return el;
};

export const audioEngine = {
  setHandlers(h: Handlers) { handlers = h; },
  load(url: string) { const a = get(); a.src = url; a.load(); },
  play(): Promise<void> { return get().play(); },
  pause() { el?.pause(); },
  stop() { if (el) { el.pause(); el.removeAttribute('src'); el.load(); } },
  seek(sec: number) { if (el) el.currentTime = sec; },
  setVolume(v: number) { vol = v; if (el) el.volume = v; },
  getTime(): number { return el ? el.currentTime : 0; },
  getDuration(): number { return el && isFinite(el.duration) ? el.duration : 0; },
};