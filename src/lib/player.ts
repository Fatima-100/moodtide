// Unified player facade for every audio source (task B11).
// Picks YouTube IFrame for 'youtube', HTML5 audioEngine for 'jamendo'/'audius'/'creator',
// and audioSynthesizer as the last fallback. Guarantees only one engine plays at a time.
import { audioEngine } from './audioEngine';
import { ytPlayer } from './youtubePlayer';
import { audioSynth } from './audioSynthesizer';
import { catalogApi } from './api';

export type PlayerEngine = 'youtube' | 'html5' | 'synth' | null;

export interface PlayerHandlers {
  onPlayingChange?: (playing: boolean) => void;
  onBuffering?: (buffering: boolean) => void;
  onEnded?: () => void;
  onError?: (title: string, message: string, shouldAdvance?: boolean, errorCode?: string | number) => void;
}

export function engineForSong(song: any): PlayerEngine {
  if (!song) return null;
  const src = String(song.source || '').toLowerCase();
  if (src === 'youtube') return song.external_id ? 'youtube' : 'synth';
  if (src === 'jamendo' || src === 'audius' || src === 'creator') {
    return song.audio_url || src === 'creator' || src === 'audius' ? 'html5' : 'synth';
  }
  if (song.audio_url) return 'html5';
  if (song.external_id) return 'youtube';
  return 'synth';
}

let activeEngine: PlayerEngine = null;
let playSeq = 0; // guards against stale async callbacks when switching tracks rapidly
let handlers: PlayerHandlers = {};

function wireEngines() {
  ytPlayer.setHandlers({
    onState: (s) => {
      if (activeEngine !== 'youtube') return;
      if (s === 1) {
        handlers.onBuffering?.(false);
        handlers.onPlayingChange?.(true);
      } else if (s === 2) {
        handlers.onPlayingChange?.(false);
      } else if (s === 3) {
        handlers.onBuffering?.(true);
      }
    },
    onEnded: () => {
      if (activeEngine !== 'youtube') return;
      handlers.onBuffering?.(false);
      handlers.onEnded?.();
    },
    onError: (code) => {
      if (activeEngine !== 'youtube') return;
      handlers.onBuffering?.(false);
      const msg = code === 101 || code === 150
        ? 'The owner does not allow it outside YouTube. Trying the next song.'
        : 'YouTube could not play it. Trying the next song.';
      handlers.onError?.("Can't play this video", msg, true, `YT_${code}`);
    },
  });

  audioEngine.setHandlers({
    onBuffering: (b) => {
      if (activeEngine !== 'html5') return;
      handlers.onBuffering?.(b);
    },
    onEnded: () => {
      if (activeEngine !== 'html5') return;
      handlers.onBuffering?.(false);
      handlers.onEnded?.();
    },
    onError: (message) => {
      if (activeEngine !== 'html5') return;
      handlers.onBuffering?.(false);
      handlers.onError?.("Can't play this song", `${message}. Trying the next song.`, true, 'AUDIO_ERROR');
    },
  });
}

export const player = {
  setHandlers(h: PlayerHandlers) {
    handlers = h;
    wireEngines();
  },

  getEngine(): PlayerEngine {
    return activeEngine;
  },

  stop() {
    playSeq++;
    activeEngine = null;
    audioSynth.stop();
    ytPlayer.stop();
    audioEngine.stop();
    handlers.onBuffering?.(false);
  },

  async play(song: any): Promise<PlayerEngine> {
    this.stop();
    const mySeq = playSeq;
    const engine = engineForSong(song);
    activeEngine = engine;

    if (engine === 'youtube') {
      handlers.onBuffering?.(true);
      try {
        await ytPlayer.play(String(song.external_id));
      } catch (e: any) {
        if (mySeq !== playSeq) return engine;
        handlers.onBuffering?.(false);
        handlers.onPlayingChange?.(false);
        handlers.onError?.('Player failed', e?.message || 'Could not start the YouTube player', false, 'YT_INIT_FAILED');
      }
      return engine;
    }

    if (engine === 'html5') {
      handlers.onBuffering?.(true);
      let url = song.audio_url ? String(song.audio_url) : '';
      const src = String(song.source || '').toLowerCase();
      // Creator uploads need a signed read URL; Audius stream URLs can expire so refresh via API
      if ((src === 'creator' || src === 'audius') && song.song_id) {
        try {
          const res = await catalogApi.stream(song.song_id);
          if (res?.stream_url) url = res.stream_url;
        } catch {
          // fall back to stored audio_url when available
        }
      }
      if (mySeq !== playSeq) return engine;
      if (!url) {
        handlers.onBuffering?.(false);
        handlers.onPlayingChange?.(false);
        handlers.onError?.("Can't play this song", 'No stream URL available. Trying the next song.', true, 'NO_STREAM_URL');
        return engine;
      }
      audioEngine.load(url);
      try {
        await audioEngine.play();
      } catch (e: any) {
        if (mySeq !== playSeq) return engine;
        handlers.onBuffering?.(false);
        handlers.onPlayingChange?.(false);
        handlers.onError?.('Player failed', e?.message || 'Could not play this audio', false, 'AUDIO_PLAY_FAILED');
      }
      return engine;
    }

    // Fallback tone synthesizer
    if (song?.energy != null) {
      audioSynth.playTrack({ energy: song.energy, happiness: song.happiness, tempo: song.tempo });
    }
    return engine;
  },

  pause() {
    audioSynth.pause();
    ytPlayer.pause();
    audioEngine.pause();
  },

  resume(song: any) {
    if (activeEngine === 'youtube') {
      ytPlayer.resume();
    } else if (activeEngine === 'html5') {
      audioEngine.play().catch(() => handlers.onPlayingChange?.(false));
    } else if (song?.energy != null) {
      audioSynth.playTrack({ energy: song.energy, happiness: song.happiness, tempo: song.tempo });
    }
  },

  seek(sec: number) {
    if (activeEngine === 'youtube') ytPlayer.seek(sec);
    else if (activeEngine === 'html5') audioEngine.seek(sec);
  },

  setVolume(v: number) {
    audioSynth.setVolume(v);
    ytPlayer.setVolume(v);
    audioEngine.setVolume(v);
  },

  getTime(): number {
    if (activeEngine === 'html5') return audioEngine.getTime();
    if (activeEngine === 'youtube') return ytPlayer.getTime();
    return 0;
  },

  getDuration(): number {
    if (activeEngine === 'html5') return audioEngine.getDuration();
    return 0;
  },

  preloadNext(song: any) {
    if (!song) return;
    if (engineForSong(song) === 'html5' && song.audio_url && song.source === 'jamendo') {
      audioEngine.preload(String(song.audio_url));
    }
  },
};
