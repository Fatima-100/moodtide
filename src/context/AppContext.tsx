import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  authApi, clearCsrfToken, purgeLegacyToken, moodApi, suggestionsApi, activityApi, prefsApi, billingApi, catalogApi,
  profileApi, feedbackApi, nextBrainApi, NextBrainResponse, PlanStateResponse,
} from '../lib/api';
import { clearBrowseCache } from '../lib/browseCache';
import { clearFeatureFlagsCache } from '../hooks/useFeatureFlags';
import { MOOD_COORDINATES, MoodType } from '../lib/mood';
import type { ListeningGoal } from '../lib/goals';
import { player } from '../lib/player';
import { track, trackImpressionOnce, setEventsAuthenticated } from '../lib/events';
import { isLimitReachedError } from '../lib/planLimits';
import { isIdleTimeoutReached, shouldPreloadNext } from '../lib/autoplay';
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
  register: (username: string, email: string, password: string, inviteCode?: string) => Promise<boolean>;
  logout: () => Promise<void>;
  // Playback
  currentSong: any | null;
  isPlaying: boolean;
  isBuffering: boolean;
  progressSec: number;
  volume: number;
  playSong: (song: any, source?: string, suggestionId?: string | null, decisionId?: string | null) => void;
  pauseSong: () => void;
  resumeSong: () => void;
  seekSong: (sec: number) => void;
  skipSong: () => void;
  previousSong: () => void;
  replaySong: () => void;
  stopSong: () => void;
  setVolume: (v: number) => void;
  // Autoplay & Next Song Brain (B63)
  autoplayEnabled: boolean;
  setAutoplayEnabled: (enabled: boolean) => void;
  upNext: NextBrainResponse | null;
  stillListeningOpen: boolean;
  confirmStillListening: () => void;
  dismissStillListening: () => void;
  playUpNextNow: () => void;
  dismissUpNext: (notForMe?: boolean) => Promise<void>;
  setSafetyBlocked: (blocked: boolean) => void;
  // Mood & Suggestions
  currentMood: MoodType;
  listeningGoal: ListeningGoal | null;
  goalRefreshing: boolean;
  setListeningGoal: (goal: ListeningGoal | null) => void;
  acceptSupportMusicHandoff: (goal?: ListeningGoal) => Promise<boolean>;
  accentColor: string;
  latestMoodScore: any | null;
  suggestions: any[];
  batch: any | null;
  checkinMood: (
    mood: MoodType,
    energy?: number,
    goal?: ListeningGoal | null,
    source?: 'manual' | 'voice' | 'camera',
  ) => Promise<any[]>;
  correctMood: (mood: MoodType) => Promise<void>;
  refreshSuggestions: () => Promise<void>;
  reloadMoodAndSuggestions: (overrideMood?: MoodType) => Promise<any[]>;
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
  const [listeningGoal, setListeningGoalState] = useState<ListeningGoal | null>(null);
  const [goalRefreshing, setGoalRefreshing] = useState(false);
  const listeningGoalRef = useRef<ListeningGoal | null>(null);
  const goalSeqRef = useRef(0);
  const [latestMoodScore, setLatestMoodScore] = useState<any | null>(null);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [batch, setBatch] = useState<any | null>(null);
  const [regionPref, setRegionPrefState] = useState('all');
  const [planInfo, setPlanInfo] = useState<PlanStateResponse | null>(null);
  const [limitReached, setLimitReached] = useState<{ metric?: string; limit?: number; used?: number; message: string } | null>(null);
  const skipBusy = useRef(false);
  const tabChannel = useRef<BroadcastChannel | null>(null);
  const isPlayingRef = useRef(false);
  const currentSongRef = useRef<any | null>(null);
  const progressSecRef = useRef<number>(0);
  const currentSourceRef = useRef<string>('suggestion');
  const currentSuggestionIdRef = useRef<string | null>(null);
  const sessionIdRef = useRef<string>(`sess_${Date.now()}`);
  const currentDecisionIdRef = useRef<string | null>(null);
  const preloadedForSongRef = useRef<string | null>(null);
  const excludedUpNextRef = useRef<Set<string>>(new Set());
  const lastInteractionRef = useRef<number>(Date.now());
  const safetyBlockedRef = useRef(false);

  // Playback
  const [currentSong, setCurrentSong] = useState<any | null>(null);
  const [autoplayEnabled, setAutoplayEnabled] = useState(true);
  const [upNext, setUpNext] = useState<NextBrainResponse | null>(null);
  const [stillListeningOpen, setStillListeningOpen] = useState(false);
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

  // SEC-06: Restore active session from HttpOnly cookie via /auth/me (purge any legacy localStorage token).
  useEffect(() => {
    (async () => {
      try {
        purgeLegacyToken();
        const user = await authApi.me();
        if (user && user.user_id) {
          setEventsAuthenticated(true);
          setCurrentUser(user);
          await loadUserData();
        }
      } catch {
        setEventsAuthenticated(false);
        clearCsrfToken();
        purgeLegacyToken();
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
      const [mood, sug, prefs, plan, prof] = await Promise.all([
        moodApi.current().catch(() => null),
        suggestionsApi.list().catch(() => ({ batch: null, suggestions: [] })),
        prefsApi.get().catch(() => ({ region: 'all' })),
        billingApi.myPlan().catch(() => null),
        profileApi.get().catch(() => null),
      ]);
      if (mood?.detected_mood) {
        setCurrentMood(mood.detected_mood);
        setLatestMoodScore(mood);
      }
      setBatch(sug.batch);
      setSuggestions(sug.suggestions || []);
      setRegionPrefState(prefs?.region ?? 'all');
      if (plan) setPlanInfo(plan);
      if (prof && typeof prof.autoplay_enabled === 'boolean') {
        setAutoplayEnabled(prof.autoplay_enabled);
      }
    } catch (e) {
      console.error('Failed to load user data', e);
    }
  }

  const login = async (email: string, password: string, staySignedIn = true) => {
    try {
      const { user } = await authApi.login(email, password, staySignedIn);
      purgeLegacyToken();
      setEventsAuthenticated(true);
      setCurrentUser(user);
      await loadUserData();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('moodtide:signed-in', { detail: { userId: user.user_id } }));
      }
      addToast({ type: 'success', title: 'Signed in', message: `Welcome back, ${user.username}` });
      return true;
    } catch (e: any) {
      addToast({ type: 'error', title: 'Login failed', message: e.message });
      return false;
    }
  };

  const register = async (username: string, email: string, password: string, inviteCode?: string) => {
    try {
      const { user } = await authApi.register(username, email, password, inviteCode);
      purgeLegacyToken();
      setEventsAuthenticated(true);
      setCurrentUser(user);
      await loadUserData();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('moodtide:signed-in', { detail: { userId: user.user_id } }));
      }
      addToast({ type: 'success', title: 'Account created', message: `Welcome, ${user.username}` });
      return true;
    } catch (e: any) {
      addToast({ type: 'error', title: 'Registration failed', message: e.message });
      return false;
    }
  };

  const logout = async () => {
    try { await authApi.logout(); } catch {}
    // SEC-23: Clear all account-scoped caches, sessionStorage room pointers, and CSRF state on logout.
    setEventsAuthenticated(false);
    clearCsrfToken();
    purgeLegacyToken();
    clearBrowseCache();
    clearFeatureFlagsCache();
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem('moodtide_host_class_room_v1');
      }
    } catch {
      // ignore storage errors
    }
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
    listeningGoalRef.current = null;
    setListeningGoalState(null);
    setGoalRefreshing(false);
    setRegionPrefState('all');
    setPlanInfo(null);
    setLimitReached(null);
    setUpNext(null);
    setStillListeningOpen(false);
    setAutoplayEnabled(true);
    currentDecisionIdRef.current = null;
    preloadedForSongRef.current = null;
    excludedUpNextRef.current.clear();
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

  const checkinMood = async (
    mood: MoodType,
    energy = 3,
    goal?: ListeningGoal | null,
    source?: 'manual' | 'voice' | 'camera',
  ): Promise<any[]> => {
    try {
      const nextGoal = goal !== undefined ? goal : listeningGoalRef.current;
      if (goal !== undefined) {
        listeningGoalRef.current = nextGoal ?? null;
        setListeningGoalState(nextGoal ?? null);
      }
      const out = await moodApi.createCheckin(mood, energy, nextGoal, source);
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
      track('checkin', { value: energy, context: { mood, goal: nextGoal ?? undefined, source: source || 'manual' } });
      addToast({
        type: 'success',
        title: source === 'camera' ? 'Mood checked in (on-device)' : 'Mood checked in',
        message:
          source === 'camera'
            ? `Chosen from your expression, on this device: "${mood}" (energy ${Math.round(energy)}/100).`
            : `Logged "${mood}" (energy ${energy}/5). Suggestions refreshed.`,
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

  const reloadMoodAndSuggestions = useCallback(async (overrideMood?: MoodType): Promise<any[]> => {
    try {
      const [moodRes, sug] = await Promise.all([
        moodApi.current().catch(() => null),
        suggestionsApi.list().catch(() => ({ batch: null, suggestions: [] })),
      ]);
      if (overrideMood) {
        setCurrentMood(overrideMood);
      } else if (moodRes?.detected_mood) {
        setCurrentMood(moodRes.detected_mood);
      }
      if (moodRes) setLatestMoodScore(moodRes);
      const nextList = sug.suggestions || [];
      setBatch(sug.batch);
      setSuggestions(nextList);
      return nextList;
    } catch {
      return [];
    }
  }, []);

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
    lastInteractionRef.current = Date.now();
    try {
      await activityApi.rate(songId, stars, suggestionId);
      if (stars >= 4) {
        track('like', {
          song_id: songId,
          suggestion_id: suggestionId,
          decision_id: currentSongRef.current?.song_id === songId ? currentDecisionIdRef.current : null,
          value: stars,
        });
        if (currentSongRef.current?.song_id === songId && currentDecisionIdRef.current) {
          void nextBrainApi.outcome(currentDecisionIdRef.current, { liked: true }).catch(() => {});
        }
      }
      addToast({ type: 'success', title: `Rated ${stars}★`, message: 'Rating saved' });
      if (tourStep === 4) setTourStep(5);
    } catch (e: any) {
      addToast({ type: 'error', title: 'Rating failed', message: e.message });
    }
  };

  // ---------- Playback (unified player, task B11 + B63) ----------
  const playSong = useCallback((song: any, source = 'suggestion', suggestionId: string | null = null, decisionId: string | null = null) => {
    lastInteractionRef.current = Date.now();
    // Save previous track to listening history if user listened >= 25s before switching tracks directly
    const prevSong = currentSongRef.current;
    const prevSec = progressSecRef.current;
    if (prevSong?.song_id && prevSong.song_id !== song?.song_id && prevSec >= 25) {
      const dur = prevSong.duration_sec || 180;
      activityApi.recordPlay({
        songId: prevSong.song_id,
        listenedSec: Math.round(prevSec),
        completed: prevSec >= dur * 0.85,
        source: currentSourceRef.current,
        suggestionId: currentSuggestionIdRef.current,
        decisionId: currentDecisionIdRef.current,
      }).catch(() => {});
    }
    currentSongRef.current = song;
    currentSourceRef.current = source;
    currentSuggestionIdRef.current = suggestionId;
    progressSecRef.current = 0;
    currentDecisionIdRef.current = decisionId ?? (song?.decision_id || null);
    preloadedForSongRef.current = null;
    setUpNext(null);
    setCurrentSong(song);
    setCurrentSource(source);
    setCurrentSuggestionId(suggestionId);
    setProgressSec(0);
    setIsPlaying(true);
    void player.play(song);
    tabChannel.current?.postMessage('playing');
    if (song?.song_id) {
      track('play_start', {
        song_id: song.song_id,
        suggestion_id: suggestionId,
        decision_id: currentDecisionIdRef.current,
        context: { from: source },
      });
    }

    // Preload the next suggestion track when possible
    const idx = suggestions.findIndex((s) => s.song_id === song.song_id);
    if (idx >= 0 && idx < suggestions.length - 1) {
      player.preloadNext(suggestions[idx + 1]);
    }
    if (tourStep === 2) setTourStep(3);
  }, [suggestions, tourStep]);

  const pauseSong = () => {
    lastInteractionRef.current = Date.now();
    setIsPlaying(false);
    player.pause();
  };

  const resumeSong = () => {
    if (!currentSong) return;
    lastInteractionRef.current = Date.now();
    setIsPlaying(true);
    player.resume(currentSong);
  };

  // Cross button: stop everything and close the player. Not recorded as a skip,
  // so it does not affect mood detection.
  const stopSong = () => {
    player.stop();
    currentSongRef.current = null;
    currentDecisionIdRef.current = null;
    preloadedForSongRef.current = null;
    setUpNext(null);
    setStillListeningOpen(false);
    setIsPlaying(false);
    setIsBuffering(false);
    setProgressSec(0);
    setCurrentSong(null);
    setCurrentSuggestionId(null);
  };

  const seekSong = (sec: number) => {
    lastInteractionRef.current = Date.now();
    setProgressSec(sec);
    player.seek(sec);
  };

  const setVolume = (v: number) => {
    lastInteractionRef.current = Date.now();
    setVolumeState(v);
    player.setVolume(v);
  };

  const skipSong = async () => {
    if (!currentSong || skipBusy.current) return;
    lastInteractionRef.current = Date.now();
    skipBusy.current = true;
    const decId = currentDecisionIdRef.current;
    try {
      // B22: record skip FIRST so if 402 LIMIT_REACHED is returned, the current song keeps playing
      try {
        await activityApi.recordPlay({
          songId: currentSong.song_id,
          listenedSec: progressSec,
          completed: false,
          source: currentSource,
          suggestionId: currentSuggestionId,
          decisionId: decId,
        });
      } catch (e: any) {
        if (isLimitReachedError(e)) {
          void refreshPlan();
          return;
        }
      }
      if (decId) {
        void nextBrainApi.outcome(decId, {
          completed: false,
          listened_sec: progressSec,
          liked: false,
        }).catch(() => {});
      }
      player.stop();
      currentSongRef.current = null;
      progressSecRef.current = 0;
      setIsPlaying(false);
      track('skip', {
        song_id: currentSong.song_id,
        suggestion_id: currentSuggestionId,
        decision_id: decId,
        value: progressSec,
      });
      void refreshPlan();
      if (safetyBlockedRef.current) return;

      const idx = suggestions.findIndex((s) => s.song_id === currentSong.song_id);
      if (idx >= 0 && idx < suggestions.length - 1) {
        playSong(suggestions[idx + 1], 'suggestion', suggestions[idx + 1].suggestion_id);
      } else if (autoplayEnabled && upNext?.next_song) {
        playSong(
          { ...upNext.next_song, artist: upNext.next_song.artist_name },
          'autoplay',
          null,
          upNext.decision_id
        );
      }
      if (tourStep === 3) setTourStep(4);
    } finally {
      skipBusy.current = false;
    }
  };

  const replaySong = useCallback(() => {
    if (!currentSong) return;
    lastInteractionRef.current = Date.now();
    progressSecRef.current = 0;
    setProgressSec(0);
    setIsPlaying(true);
    player.seek(0);
    player.resume(currentSong);
    if (currentSong.song_id) {
      track('replay', {
        song_id: currentSong.song_id,
        suggestion_id: currentSuggestionId,
        decision_id: currentDecisionIdRef.current,
        value: Math.round(progressSecRef.current),
      });
    }
  }, [currentSong, currentSuggestionId]);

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
        const decId = currentDecisionIdRef.current;
        track('play_end', {
          song_id: currentSong.song_id,
          suggestion_id: currentSuggestionId,
          decision_id: decId,
          value: currentSong.duration_sec,
        });
        activityApi.recordPlay({
          songId: currentSong.song_id,
          listenedSec: currentSong.duration_sec,
          completed: true,
          source: currentSource,
          suggestionId: currentSuggestionId,
          decisionId: decId,
        }).then(() => {
          // B110: Notify Home & Browse shelves to refresh immediately and recompute Up Next
          window.dispatchEvent(new CustomEvent('moodtide:play-ended', { detail: { song_id: currentSong.song_id } }));
          nextBrainApi
            .predict({
              current_song_id: currentSong.song_id,
              session_id: sessionIdRef.current,
              goal: listeningGoalRef.current,
            })
            .then((nextRes) => setUpNext(nextRes))
            .catch(() => {});
        }).catch(() => {});
        if (decId) {
          void nextBrainApi.outcome(decId, {
            completed: true,
            listened_sec: currentSong.duration_sec || progressSec,
            liked: false,
          }).catch(() => {});
        }
        setIsPlaying(false);
        setProgressSec(0);
        if (safetyBlockedRef.current) return;
        if (isIdleTimeoutReached(lastInteractionRef.current)) {
          setStillListeningOpen(true);
          return;
        }
        if (autoplayEnabled && upNext?.next_song) {
          playSong(
            { ...upNext.next_song, artist: upNext.next_song.artist_name },
            'autoplay',
            null,
            upNext.decision_id
          );
          return;
        }
        const idx = suggestions.findIndex((s) => s.song_id === currentSong.song_id);
        if (idx >= 0 && idx < suggestions.length - 1) {
          playSong(suggestions[idx + 1], 'suggestion', suggestions[idx + 1].suggestion_id);
        }
      },
      onError: (title, message, shouldAdvance, errorCode) => {
        if (currentSong?.song_id) {
          track('playback_error', {
            song_id: currentSong.song_id,
            suggestion_id: currentSuggestionId,
            decision_id: currentDecisionIdRef.current,
            context: {
              code: errorCode || 'playback_error',
              message,
              shouldAdvance: Boolean(shouldAdvance),
            },
          });
        }
        addToast({ type: 'error', title, message });
        if (shouldAdvance) {
          // Never treat failed streams as a skip/listen in play history
          progressSecRef.current = 0;
          currentSongRef.current = null;
          const idx = suggestions.findIndex((s) => s.song_id === currentSong?.song_id);
          if (idx >= 0 && idx < suggestions.length - 1) {
            playSong(suggestions[idx + 1], 'suggestion', suggestions[idx + 1].suggestion_id);
            return;
          }
          if (autoplayEnabled && upNext?.next_song) {
            playSong(
              { ...upNext.next_song, artist: upNext.next_song.artist_name },
              'autoplay',
              null,
              upNext.decision_id
            );
            return;
          }
        }
        setIsPlaying(false);
      },
    });
  }, [currentSong, currentSource, currentSuggestionId, suggestions, autoplayEnabled, upNext, progressSec, playSong, addToast]);

  // B63: Predict and preload Next Song Brain pick at 70% playback progress
  useEffect(() => {
    if (!isPlaying || !currentUser || !autoplayEnabled || !currentSong?.song_id || safetyBlockedRef.current) {
      return;
    }
    const dur = Number(currentSong.duration_sec || player.getDuration() || 180);
    if (preloadedForSongRef.current === currentSong.song_id || !shouldPreloadNext(progressSec, dur)) {
      return;
    }
    preloadedForSongRef.current = currentSong.song_id;
    const targetId = currentSong.song_id;
    nextBrainApi
      .predict({
        current_song_id: targetId,
        session_id: sessionIdRef.current,
        exclude_song_ids: Array.from(excludedUpNextRef.current).slice(0, 30),
        goal: listeningGoalRef.current,
      })
      .then((res) => {
        if (currentSongRef.current?.song_id !== targetId || !res?.next_song) return;
        setUpNext(res);
        player.preloadNext(res.next_song);
      })
      .catch(() => {});
  }, [isPlaying, currentUser, autoplayEnabled, currentSong?.song_id, currentSong?.duration_sec, progressSec]);

  // B5: Emit deduplicated zero-based impression when an Up Next pick becomes visible
  useEffect(() => {
    if (!currentUser || !upNext?.next_song?.song_id) return;
    trackImpressionOnce(upNext.next_song.song_id, null, 0, upNext.decision_id ?? null);
  }, [currentUser, upNext?.next_song?.song_id, upNext?.decision_id]);

  const playUpNextNow = useCallback(() => {
    if (!upNext?.next_song) return;
    lastInteractionRef.current = Date.now();
    playSong(
      { ...upNext.next_song, artist: upNext.next_song.artist_name },
      'autoplay',
      null,
      upNext.decision_id
    );
  }, [upNext, playSong]);

  const dismissUpNext = useCallback(async (notForMe = false) => {
    if (!upNext?.next_song) return;
    lastInteractionRef.current = Date.now();
    const skippedId = upNext.next_song.song_id;
    excludedUpNextRef.current.add(skippedId);
    if (upNext.decision_id) {
      void nextBrainApi.outcome(upNext.decision_id, { completed: false, listened_sec: 0, liked: false }).catch(() => {});
    }
    if (notForMe) {
      void feedbackApi.taste({ songId: skippedId, direction: 'less' }).catch(() => {});
      addToast({ type: 'info', title: 'Up Next updated', message: 'We will pick something else instead.' });
    }
    const nextAlt = upNext.alternates?.find((a) => !excludedUpNextRef.current.has(a.song_id));
    if (nextAlt) {
      const rest = upNext.alternates.filter((a) => a.song_id !== nextAlt.song_id);
      setUpNext({
        ...upNext,
        next_song: nextAlt,
        alternates: rest,
        reason: `Swapped in (${upNext.content_type_locked === 'islamic' ? 'Devotional' : 'Music'})`,
      });
      player.preloadNext(nextAlt);
      return;
    }
    setUpNext(null);
    if (!currentSongRef.current?.song_id) return;
    try {
      const fresh = await nextBrainApi.predict({
        current_song_id: currentSongRef.current.song_id,
        session_id: sessionIdRef.current,
        exclude_song_ids: Array.from(excludedUpNextRef.current).slice(0, 30),
        goal: listeningGoalRef.current,
      });
      if (fresh?.next_song) {
        setUpNext(fresh);
        player.preloadNext(fresh.next_song);
      }
    } catch {
      // keep cleared
    }
  }, [upNext, addToast]);

  const confirmStillListening = useCallback(() => {
    lastInteractionRef.current = Date.now();
    setStillListeningOpen(false);
    if (autoplayEnabled && upNext?.next_song) {
      playSong(
        { ...upNext.next_song, artist: upNext.next_song.artist_name },
        'autoplay',
        null,
        upNext.decision_id
      );
    } else if (currentSongRef.current) {
      setIsPlaying(true);
      player.resume(currentSongRef.current);
    }
  }, [autoplayEnabled, upNext, playSong]);

  const setListeningGoal = useCallback(
    (goal: ListeningGoal | null) => {
      listeningGoalRef.current = goal;
      setListeningGoalState(goal);
      // Preserve active playback while clearing stale queued picks/cursors
      setUpNext(null);
      preloadedForSongRef.current = null;
      excludedUpNextRef.current.clear();

      const targetId = currentSongRef.current?.song_id;
      if (!targetId || !autoplayEnabled || !currentUser || safetyBlockedRef.current) {
        setGoalRefreshing(false);
        return;
      }

      const seq = ++goalSeqRef.current;
      preloadedForSongRef.current = targetId;
      setGoalRefreshing(true);
      nextBrainApi
        .predict({
          current_song_id: targetId,
          session_id: sessionIdRef.current,
          exclude_song_ids: [],
          goal,
        })
        .then((res) => {
          if (goalSeqRef.current !== seq || currentSongRef.current?.song_id !== targetId) return;
          if (res?.next_song) {
            setUpNext(res);
            player.preloadNext(res.next_song);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (goalSeqRef.current === seq) setGoalRefreshing(false);
        });
    },
    [autoplayEnabled, currentUser],
  );

  // B13: Explicitly confirmed handoff from support/wellbeing screens to a settling queue
  const acceptSupportMusicHandoff = useCallback(
    async (goal: ListeningGoal = 'settle'): Promise<boolean> => {
      if (!currentUser || safetyBlockedRef.current) return false;
      const targetGoal: ListeningGoal = goal === 'settle' ? 'settle' : 'settle';
      const targetId = currentSongRef.current?.song_id ?? null;
      setGoalRefreshing(true);
      try {
        const res = await nextBrainApi.predict({
          current_song_id: targetId,
          session_id: sessionIdRef.current,
          exclude_song_ids: [],
          goal: targetGoal,
          support_handoff: true,
        });
        if (safetyBlockedRef.current) return false;
        listeningGoalRef.current = targetGoal;
        setListeningGoalState(targetGoal);
        excludedUpNextRef.current.clear();
        preloadedForSongRef.current = targetId;
        if (res?.next_song) {
          setUpNext(res);
          player.preloadNext(res.next_song);
        }
        addToast({
          type: 'success',
          title: 'Settling queue ready',
          message: 'Your upcoming queue now uses Help me settle.',
        });
        return true;
      } catch {
        addToast({
          type: 'info',
          title: 'Settling mix unavailable',
          message: 'Enable calmer-music preference in Wellbeing Check (18+) to use this handoff.',
        });
        return false;
      } finally {
        setGoalRefreshing(false);
      }
    },
    [currentUser, addToast],
  );

  const dismissStillListening = useCallback(() => {
    lastInteractionRef.current = Date.now();
    setStillListeningOpen(false);
  }, []);

  const setSafetyBlocked = useCallback((blocked: boolean) => {
    safetyBlockedRef.current = blocked;
    if (blocked) {
      player.pause();
      setIsPlaying(false);
    }
  }, []);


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
        const sec = Math.floor(player.getTime());
        progressSecRef.current = sec;
        setProgressSec(sec);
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
          progressSecRef.current = 0;
          return 0;
        }
        progressSecRef.current = prev + 1;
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
        replaySong,
        stopSong,
        setVolume,
        autoplayEnabled,
        setAutoplayEnabled,
        upNext,
        stillListeningOpen,
        confirmStillListening,
        dismissStillListening,
        playUpNextNow,
        dismissUpNext,
        setSafetyBlocked,
        currentMood,
        listeningGoal,
        goalRefreshing,
        setListeningGoal,
        acceptSupportMusicHandoff,
        accentColor,
        latestMoodScore,
        suggestions,
        batch,
        checkinMood,
        correctMood,
        refreshSuggestions,
        reloadMoodAndSuggestions,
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