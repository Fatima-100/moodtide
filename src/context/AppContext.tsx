import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { authApi, setToken, moodApi, suggestionsApi, activityApi, prefsApi, billingApi, catalogApi, PlanStateResponse } from '../lib/api';
import { MOOD_COORDINATES, MoodType } from '../lib/mood';
import { player } from '../lib/player';
import { track } from '../lib/events';
import { isLimitReachedError } from '../lib/planLimits';
import {
  setMediaSessionHandlers,
  updateMediaSessionMetadata,
  updateMediaSessionPlaybackState,
  updateMediaSessionPosition,
} from '../lib/mediaSession';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'trigger' | 'info';
  title: string;
  message: string;
  details?: string;
}

interface AppContextType {
  currentUser: any | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string, staySignedIn?: boolean) => Promise<boolean>;
  register: (username: string, email: string, password: string) => Promise<boolean>;
  logout: () => Promise<void>;
  // Playback
  currentSong: any | null;
  isPlaying: boolean;
  isBuffering: boolean;
  progressSec: number;
  volume: number;
  playSong: (song: any, source?: string, suggestionId?: string | null) => void;
  pauseSong: () => void;
  resumeSong: () => void;
  seekSong: (sec: number) => void;
  skipSong: () => void;
  previousSong: () => void;
  stopSong: () => void;
  setVolume: (v: number) => void;
  // Mood & Suggestions
  currentMood: MoodType;
  accentColor: string;
  latestMoodScore: any | null;
  suggestions: any[];
  batch: any | null;
  checkinMood: (mood: MoodType, energy?: number) => Promise<any[]>;
  correctMood: (mood: MoodType) => Promise<void>;
  refreshSuggestions: () => Promise<void>;
  regionPref: string;
  setRegionPref: (region: string) => Promise<void>;
  runMoodDetection: () => Promise<void>;
  rateSong: (songId: string, stars: number, suggestionId?: string | null) => Promise<void>;
  // SaaS Plan & Limits (B21-B22)
  planInfo: PlanStateResponse | null;
  refreshPlan: () => Promise<void>;
  limitReached: { metric?: string; limit?: number; used?: number; message: string } | null;
  dismissLimitModal: () => void;
  // UI
  toasts: ToastMessage[];
  addToast: (t: Omit<ToastMessage, 'id'>) => void;
  removeToast: (id: string) => void;
  sqlModal: { isOpen: boolean; title: string; sqlText: string };
  openSqlModal: (title: string, sqlText: string) => void;
  closeSqlModal: () => void;
  tourStep: number | null;
  startTour: () => void;
  nextTourStep: () => void;
  exitTour: () => void;
}

const AppContext = createContext<AppContextType | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [currentMood, setCurrentMood] = useState<MoodType>('calm');
  const [latestMoodScore, setLatestMoodScore] = useState<any | null>(null);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [batch, setBatch] = useState<any | null>(null);
  const [regionPref, setRegionPrefState] = useState('all');
  const [planInfo, setPlanInfo] = useState<PlanStateResponse | null>(null);
  const [limitReached, setLimitReached] = useState<{ metric?: string; limit?: number; used?: number; message: string } | null>(null);
  const skipBusy = useRef(false);
  const tabChannel = useRef<BroadcastChannel | null>(null);
  const isPlayingRef = useRef(false);

  // Playback
  const [currentSong, setCurrentSong] = useState<any | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [progressSec, setProgressSec] = useState(0);
  const [volume, setVolumeState] = useState(0.65);
  const [currentSource, setCurrentSource] = useState('suggestion');
  const [currentSuggestionId, setCurrentSuggestionId] = useState<string | null>(null);

  // UI
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [sqlModal, setSqlModal] = useState({ isOpen: false, title: '', sqlText: '' });
  const [tourStep, setTourStep] = useState<number | null>(null);

  const accentColor = MOOD_COORDINATES[currentMood]?.accentColor || 'teal';

  const addToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `tst_${Date.now()}`;
    setToasts((prev) => [...prev, { ...toast, id }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4500);
  }, []);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Load user + data on mount
  useEffect(() => {
    (async () => {
      try {
        const token = localStorage.getItem('moodtide_token');
        if (token) {
          const user = await authApi.me();
          setCurrentUser(user);
          await loadUserData();
        }
      } catch {
        setToken(null);
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  const refreshPlan = useCallback(async () => {
    try {
      const p = await billingApi.myPlan();
      setPlanInfo(p);
    } catch {
      // ignore if logged out or endpoint unavailable
    }
  }, []);

  async function loadUserData() {
    try {
      const [mood, sug, prefs, plan] = await Promise.all([
        moodApi.current().catch(() => null),
        suggestionsApi.list().catch(() => ({ batch: null, suggestions: [] })),
        prefsApi.get().catch(() => ({ region: 'all' })),
        billingApi.myPlan().catch(() => null),
      ]);
      if (mood?.detected_mood) {
        setCurrentMood(mood.detected_mood);
        setLatestMoodScore(mood);
      }
      setBatch(sug.batch);
      setSuggestions(sug.suggestions || []);
      setRegionPrefState(prefs?.region ?? 'all');
      if (plan) setPlanInfo(plan);
    } catch (e) {
      console.error('Failed to load user data', e);
    }
  }

  const login = async (email: string, password: string, staySignedIn = true) => {
    try {
      const { token, user } = await authApi.login(email, password, staySignedIn);
      setToken(token);
      setCurrentUser(user);
      await loadUserData();
      addToast({ type: 'success', title: 'Signed in', message: `Welcome back, ${user.username}` });
      return true;
    } catch (e: any) {
      addToast({ type: 'error', title: 'Login failed', message: e.message });
      return false;
    }
  };

  const register = async (username: string, email: string, password: string) => {
    try {
      const { token, user } = await authApi.register(username, email, password);
      setToken(token);
      setCurrentUser(user);
      await loadUserData();
      addToast({ type: 'success', title: 'Account created', message: `Welcome, ${user.username}` });
      return true;
    } catch (e: any) {
      addToast({ type: 'error', title: 'Registration failed', message: e.message });
      return false;
    }
  };

  const logout = async () => {
    try { await authApi.logout(); } catch {}
    player.stop();
    setCurrentSong(null);
    setIsPlaying(false);
    setIsBuffering(false);
    setProgressSec(0);
    setCurrentUser(null);
    setSuggestions([]);
    setBatch(null);
    setLatestMoodScore(null);
    setCurrentMood('calm');
    setRegionPrefState('all');
    setPlanInfo(null);
    setLimitReached(null);
    addToast({ type: 'info', title: 'Signed out', message: 'Session closed' });
  };

  useEffect(() => {
    const onUnauthorized = () => { logout(); };
    const onLimitReached = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail) setLimitReached(detail);
    };
    window.addEventListener('moodtide:unauthorized', onUnauthorized);
    window.addEventListener('moodtide:limit_reached', onLimitReached);
    return () => {
      window.removeEventListener('moodtide:unauthorized', onUnauthorized);
      window.removeEventListener('moodtide:limit_reached', onLimitReached);
    };
  }, []);

  const checkinMood = async (mood: MoodType, energy = 3): Promise<any[]> => {
    try {
      const out = await moodApi.createCheckin(mood, energy);
      setCurrentMood(mood);
      if (out.detected) {
        setLatestMoodScore(out.detected);
        if (out.detected.detected_mood) setCurrentMood(out.detected.detected_mood);
      }
      // Refresh suggestions after check-in
      const sug = await suggestionsApi.list();
      const nextList = sug.suggestions || [];
      setBatch(sug.batch);
      setSuggestions(nextList);
      track('checkin', { value: energy, context: { mood } });
      addToast({
        type: 'success',
        title: 'Mood checked in',
        message: `Logged "${mood}" (energy ${energy}/5). Suggestions refreshed.`,
      });
      if (tourStep === 1) setTourStep(2);
      return nextList;
    } catch (e: any) {
      addToast({ type: 'error', title: 'Check-in failed', message: e.message });
      return [];
    }
  };

  const correctMood = async (mood: MoodType) => {
    try {
      const res = await moodApi.correct(mood);
      setCurrentMood(mood);
      setLatestMoodScore((prev: any) => ({ ...(prev || {}), detected_mood: mood, mood_score: 60 }));
      if (res?.batch) setBatch(res.batch);
      if (Array.isArray(res?.suggestions)) setSuggestions(res.suggestions);
      else {
        const sug = await suggestionsApi.list();
        setBatch(sug.batch);
        setSuggestions(sug.suggestions || []);
      }
      addToast({
        type: 'success',
        title: 'Mood updated',
        message: `Switched your mix to "${mood}".`,
      });
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not update mood', message: e.message });
    }
  };

  const refreshSuggestions = async () => {
    try {
      await suggestionsApi.generate();
      const sug = await suggestionsApi.list();
      setBatch(sug.batch);
      setSuggestions(sug.suggestions || []);
      void refreshPlan();
      addToast({ type: 'info', title: 'Suggestions refreshed', message: 'New recommendation batch ready' });
    } catch (e: any) {
      if (!isLimitReachedError(e)) {
        addToast({ type: 'error', title: 'Refresh failed', message: e.message });
      }
    }
  };

  const runMoodDetection = async () => {
    try {
      const result = await moodApi.detect();
      if (result?.detected_mood) {
        setCurrentMood(result.detected_mood);
        setLatestMoodScore(result);
      }
      await refreshSuggestions();
    } catch (e: any) {
      addToast({ type: 'error', title: 'Mood detection failed', message: e.message });
    }
  };

  // which kind of music the user wants: all / pakistani / punjabi / asian / international
  const setRegionPref = async (region: string) => {
    try {
      await prefsApi.setRegion(region);
      setRegionPrefState(region);
      await suggestionsApi.generate();
      const sug = await suggestionsApi.list();
      setBatch(sug.batch);
      setSuggestions(sug.suggestions || []);
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not save your choice', message: e.message });
    }
  };

  const rateSong = async (songId: string, stars: number, suggestionId: string | null = null) => {
    try {
      await activityApi.rate(songId, stars, suggestionId);
      if (stars >= 4) track('like', { song_id: songId, suggestion_id: suggestionId, value: stars });
      addToast({ type: 'success', title: `Rated ${stars}★`, message: 'Rating saved' });
      if (tourStep === 4) setTourStep(5);
    } catch (e: any) {
      addToast({ type: 'error', title: 'Rating failed', message: e.message });
    }
  };

  // ---------- Playback (unified player, task B11) ----------
  const playSong = useCallback((song: any, source = 'suggestion', suggestionId: string | null = null) => {
    setCurrentSong(song);
    setCurrentSource(source);
    setCurrentSuggestionId(suggestionId);
    setProgressSec(0);
    setIsPlaying(true);
    void player.play(song);
    tabChannel.current?.postMessage('playing');
    if (song?.song_id) {
      track('play_start', { song_id: song.song_id, suggestion_id: suggestionId, context: { from: source } });
    }

    // Preload the next suggestion track when possible
    const idx = suggestions.findIndex((s) => s.song_id === song.song_id);
    if (idx >= 0 && idx < suggestions.length - 1) {
      player.preloadNext(suggestions[idx + 1]);
    }
    if (tourStep === 2) setTourStep(3);
  }, [suggestions, tourStep]);

  const pauseSong = () => {
    setIsPlaying(false);
    player.pause();
  };

  const resumeSong = () => {
    if (!currentSong) return;
    setIsPlaying(true);
    player.resume(currentSong);
  };

  // Cross button: stop everything and close the player. Not recorded as a skip,
  // so it does not affect mood detection.
  const stopSong = () => {
    player.stop();
    setIsPlaying(false);
    setIsBuffering(false);
    setProgressSec(0);
    setCurrentSong(null);
    setCurrentSuggestionId(null);
  };

  const seekSong = (sec: number) => {
    setProgressSec(sec);
    player.seek(sec);
  };

  const setVolume = (v: number) => {
    setVolumeState(v);
    player.setVolume(v);
  };

  const skipSong = async () => {
  if (!currentSong || skipBusy.current) return;
  skipBusy.current = true;
  try {
    // B22: record skip FIRST so if 402 LIMIT_REACHED is returned, the current song keeps playing
    try {
      await activityApi.recordPlay({
        songId: currentSong.song_id,
        listenedSec: progressSec,
        completed: false,
        source: currentSource,
        suggestionId: currentSuggestionId,
      });
    } catch (e: any) {
      if (isLimitReachedError(e)) {
        void refreshPlan();
        return;
      }
    }
    player.stop();
    setIsPlaying(false);
    track('skip', { song_id: currentSong.song_id, suggestion_id: currentSuggestionId, value: progressSec });
    void refreshPlan();
    const idx = suggestions.findIndex((s) => s.song_id === currentSong.song_id);
    if (idx >= 0 && idx < suggestions.length - 1) {
      playSong(suggestions[idx + 1], 'suggestion', suggestions[idx + 1].suggestion_id);
    }
    if (tourStep === 3) setTourStep(4);
  } finally {
    skipBusy.current = false;
  }
};

  const previousSong = () => {
    if (!currentSong) return;
    if (progressSec > 5) {
      seekSong(0);
      return;
    }
    const idx = suggestions.findIndex((s) => s.song_id === currentSong.song_id);
    if (idx > 0) {
      playSong(suggestions[idx - 1], 'suggestion', suggestions[idx - 1].suggestion_id);
    } else {
      seekSong(0);
    }
  };

  // Wire unified player callbacks (YouTube + HTML5 + synth)
  useEffect(() => {
    player.setHandlers({
      onPlayingChange: (playing) => setIsPlaying(playing),
      onBuffering: (buffering) => setIsBuffering(buffering),
      onEnded: () => {
        if (!currentSong) return;
        track('play_end', { song_id: currentSong.song_id, suggestion_id: currentSuggestionId, value: currentSong.duration_sec });
        activityApi.recordPlay({
          songId: currentSong.song_id,
          listenedSec: currentSong.duration_sec,
          completed: true,
          source: currentSource,
          suggestionId: currentSuggestionId,
        }).catch(() => {});
        setIsPlaying(false);
        setProgressSec(0);
        const idx = suggestions.findIndex((s) => s.song_id === currentSong.song_id);
        if (idx >= 0 && idx < suggestions.length - 1) {
         playSong(suggestions[idx + 1], 'suggestion', suggestions[idx + 1].suggestion_id);
        }
      },
      onError: (title, message, shouldAdvance) => {
        addToast({ type: 'error', title, message });
        if (shouldAdvance) {
          const idx = suggestions.findIndex((s) => s.song_id === currentSong?.song_id);
          if (idx >= 0 && idx < suggestions.length - 1) {
            playSong(suggestions[idx + 1], 'suggestion', suggestions[idx + 1].suggestion_id);
            return;
          }
        }
        setIsPlaying(false);
      },
    });
  }, [currentSong, currentSource, currentSuggestionId, suggestions, playSong, addToast]);


  // B14: tell the user when the network drops or returns
useEffect(() => {
  const onOffline = () =>
    addToast({ type: 'info', title: 'You are offline', message: 'Playback will resume when you are back online.' });
  const onOnline = () =>
    addToast({ type: 'success', title: 'Back online', message: 'You can keep listening.' });
  window.addEventListener('offline', onOffline);
  window.addEventListener('online', onOnline);
  return () => {
    window.removeEventListener('offline', onOffline);
    window.removeEventListener('online', onOnline);
  };
}, [addToast]);

// B14: keep the rule "one tab plays at a time"
useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
useEffect(() => {
  if (typeof BroadcastChannel === 'undefined') return;
  const ch = new BroadcastChannel('moodtide-player');
  tabChannel.current = ch;
  ch.onmessage = (e) => {
    if (e.data === 'playing' && isPlayingRef.current) {
      player.pause();
      setIsPlaying(false);
      addToast({ type: 'info', title: 'Playing in another tab', message: 'Paused here so only one tab plays at a time.' });
    }
  };
  return () => { ch.close(); tabChannel.current = null; };
}, [addToast]);


// B14: tell the user if loading takes too long instead of a silent spinner
useEffect(() => {
  if (!isBuffering) return;
  const id = window.setTimeout(() => {
    addToast({ type: 'info', title: 'Still loading', message: 'The connection is slow. You can wait or skip to another song.' });
  }, 15000);
  return () => clearTimeout(id);
}, [isBuffering, addToast]);

  // Progress ticker
  useEffect(() => {
    if (!isPlaying || !currentSong) return;
    const id = window.setInterval(() => {
      const eng = player.getEngine();
      if (eng === 'html5' || eng === 'youtube') {
        setProgressSec(Math.floor(player.getTime()));
        return;
      }
      setProgressSec((prev) => {
        if (prev >= (currentSong.duration_sec || 180)) {
          activityApi.recordPlay({
            songId: currentSong.song_id,
            listenedSec: currentSong.duration_sec,
            completed: true,
            source: currentSource,
            suggestionId: currentSuggestionId,
          }).catch(() => {});
          player.stop();
          setIsPlaying(false);
          return 0;
        }
        return prev + 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [isPlaying, currentSong, currentSource, currentSuggestionId]);

  const prefetchedIdsRef = useRef<Set<string>>(new Set());

  // B46: Prefetch metadata & cover art for the next track in suggestions
  useEffect(() => {
    if (!currentSong?.song_id || suggestions.length === 0) return;
    const idx = suggestions.findIndex((s) => s.song_id === currentSong.song_id);
    const next = idx >= 0 && idx + 1 < suggestions.length ? suggestions[idx + 1] : null;
    if (!next?.song_id || prefetchedIdsRef.current.has(next.song_id)) return;
    prefetchedIdsRef.current.add(next.song_id);
    catalogApi.song(next.song_id).catch(() => {});
    if (next.cover_url && typeof Image !== 'undefined') {
      const img = new Image();
      img.src = next.cover_url;
    }
  }, [currentSong?.song_id, suggestions]);

  // B41: Lock-screen Media Session metadata, playback state, handlers & position
  useEffect(() => {
    if (!currentSong) {
      updateMediaSessionMetadata(null);
      updateMediaSessionPlaybackState('none');
      return;
    }
    updateMediaSessionMetadata(currentSong);
    updateMediaSessionPlaybackState(isPlaying ? 'playing' : 'paused');
  }, [currentSong, isPlaying]);

  useEffect(() => {
    if (!currentSong?.duration_sec) return;
    updateMediaSessionPosition({ duration: Number(currentSong.duration_sec), position: progressSec });
  }, [currentSong?.duration_sec, progressSec]);

  useEffect(() => {
    return setMediaSessionHandlers({
      onPlay: resumeSong,
      onPause: pauseSong,
      onNext: skipSong,
      onPrevious: previousSong,
      onSeekTo: (sec) => seekSong(Math.floor(sec)),
      onSeekBackward: () => seekSong(Math.max(0, progressSec - 10)),
      onSeekForward: () => seekSong(Math.min(currentSong?.duration_sec || progressSec + 10, progressSec + 10)),
    });
  }, [resumeSong, pauseSong, skipSong, previousSong, seekSong, progressSec, currentSong?.duration_sec]);

  return (
    <AppContext.Provider
      value={{
        currentUser,
        isAuthenticated: !!currentUser,
        isLoading,
        login,
        register,
        logout,
        currentSong,
        isPlaying,
        isBuffering,
        progressSec,
        volume,
        playSong,
        pauseSong,
        resumeSong,
        seekSong,
        skipSong,
        previousSong,
        stopSong,
        setVolume,
        currentMood,
        accentColor,
        latestMoodScore,
        suggestions,
        batch,
        checkinMood,
        correctMood,
        refreshSuggestions,
        regionPref,
        setRegionPref,
        runMoodDetection,
        rateSong,
        planInfo,
        refreshPlan,
        limitReached,
        dismissLimitModal: () => setLimitReached(null),
        toasts,
        addToast,
        removeToast,
        sqlModal,
        openSqlModal: (title, sqlText) => setSqlModal({ isOpen: true, title, sqlText }),
        closeSqlModal: () => setSqlModal((p) => ({ ...p, isOpen: false })),
        tourStep,
        startTour: () => setTourStep(1),
        nextTourStep: () => setTourStep((p) => (p && p < 6 ? p + 1 : null)),
        exitTour: () => setTourStep(null),
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
};