import React, { useCallback, useEffect, useState } from 'react';
import { Sparkles, RefreshCw, Play, Pause, Send, Loader2, ShieldOff, Users } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { centralAiApi, type CentralAiBriefResponse } from '../lib/api';
import { CoverArt } from './CoverArt';

interface CentralAiCardProps {
  onNavigateTab?: (tab: string) => void;
}

const MATCH_SOURCE_LABELS: Record<string, string> = {
  pgvector: 'Live Taste Vector',
  peer_cohort: 'Similar Listeners',
  ai_query: 'AI Pick',
  discovery: 'Discovery',
};

export const CentralAiCard: React.FC<CentralAiCardProps> = ({ onNavigateTab }) => {
  const {
    isAuthenticated,
    currentSong,
    isPlaying,
    playSong,
    pauseSong,
    resumeSong,
    setListeningGoal,
    addToast,
  } = useApp();

  const [data, setData] = useState<CentralAiBriefResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [askReply, setAskReply] = useState<{
    reply: string;
    recommended_goal: 'match' | 'settle' | 'lift' | 'focus' | null;
    recommendations: any[];
  } | null>(null);

  const loadBrief = useCallback(async () => {
    if (!isAuthenticated) {
      setData(null);
      return;
    }
    setLoading(true);
    try {
      const res = await centralAiApi.brief();
      if (res && typeof res.learning_enabled === 'boolean') {
        setData(res);
      }
    } catch {
      // Silently stay hidden if endpoint unavailable (e.g. offline/mocked tests)
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void loadBrief();
    const onHabitsUpdated = () => {
      void loadBrief();
    };
    window.addEventListener('moodtide:habits-updated', onHabitsUpdated);
    return () => window.removeEventListener('moodtide:habits-updated', onHabitsUpdated);
  }, [loadBrief]);

  if (!isAuthenticated || (!loading && !data)) return null;

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const res = await centralAiApi.refresh();
      if (res && typeof res.learning_enabled === 'boolean') {
        setData(res);
        setAskReply(null);
      }
    } catch (err: any) {
      const isLimit = err?.status === 402 || err?.code === 'LIMIT_REACHED';
      addToast({
        type: 'error',
        title: isLimit ? 'Daily AI limit reached' : 'Could not refresh Central AI',
        message: isLimit
          ? err?.message || 'You have reached today’s free plan AI refresh limit. Upgrade to Premium for more.'
          : 'Please try again in a moment.',
      });
    } finally {
      setRefreshing(false);
    }
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (q.length < 2 || asking) return;
    setAsking(true);
    try {
      const res = await centralAiApi.ask(q);
      if (res.safety_triggered || res.route === 'URGENT_SUPPORT') {
        pauseSong();
        onNavigateTab?.('safety');
        return;
      }
      setAskReply({
        reply: res.reply || 'Here are tracks tuned to your request.',
        recommended_goal: res.recommended_goal ?? null,
        recommendations: Array.isArray(res.recommendations) ? res.recommendations : [],
      });
      setQuestion('');
    } catch (err: any) {
      const isLimit = err?.status === 402 || err?.code === 'LIMIT_REACHED';
      addToast({
        type: 'error',
        title: isLimit ? 'Daily AI limit reached' : 'Central AI unavailable',
        message: isLimit
          ? err?.message || 'You have reached today’s free plan AI limit. Upgrade to Premium for more.'
          : 'Try again in a moment.',
      });
    } finally {
      setAsking(false);
    }
  };

  const handleApplyGoal = (goal: 'match' | 'settle' | 'lift' | 'focus') => {
    setListeningGoal(goal);
    addToast({
      type: 'success',
      title: 'Listening goal updated',
      message: `Your upcoming queue is now tuned to "${goal}".`,
    });
  };

  const shownTracks = askReply?.recommendations?.length
    ? askReply.recommendations
    : data?.recommendations || [];

  return (
    <section
      aria-label="MoodTide Central AI Intelligence"
      className="lg-shell rounded-[26px] p-5 sm:p-6 space-y-4 border-teal-400/25"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-teal-300">
            <Sparkles className="w-3.5 h-3.5" />
            <span>MoodTide Central AI · pgvector Intelligence</span>
            {data?.brief?.ai_assisted && (
              <span className="px-2 py-0.5 rounded-full bg-teal-500/20 border border-teal-400/35 text-[10px]">
                Gemini
              </span>
            )}
          </div>
          <h2 className="text-base sm:text-lg font-extrabold text-white">
            {loading && !data
              ? 'Analyzing your listening taste…'
              : data?.learning_enabled === false
                ? 'Central AI Learning is Paused'
                : data?.brief?.headline || 'Your Live Taste Intelligence'}
          </h2>
        </div>

        {data?.learning_enabled && (
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="lg-icon-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-white transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh AI
          </button>
        )}
      </div>

      {data?.learning_enabled === false ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
          <div className="flex items-center gap-2.5 text-xs text-slate-300">
            <ShieldOff className="w-4 h-4 text-amber-300 shrink-0" />
            <span>
              {data.paused_reason === 'history_paused'
                ? 'Listening history is paused, so Central AI does not analyze or store taste vectors.'
                : 'Habit learning is turned off in Privacy & Data. Enable it anytime to unlock live pgvector recommendations.'}
            </span>
          </div>
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('privacy')}
              className="lg-pill-white px-3.5 py-1.5 rounded-full text-xs font-bold shrink-0"
            >
              Privacy Settings
            </button>
          )}
        </div>
      ) : data?.brief ? (
        <>
          <div className="space-y-2">
            <p className="text-sm text-slate-100 leading-relaxed">{data.brief.analysis}</p>
            <p className="text-xs text-slate-300 flex items-start gap-1.5">
              <Users className="w-3.5 h-3.5 text-sky-300 shrink-0 mt-0.5" />
              <span>{data.brief.community_insight}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleApplyGoal(data.brief!.recommended_goal)}
              className="lg-pill-green px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {data.brief.action_label}
            </button>
            {Number(data.brief.taste_vector_samples) > 0 && (
              <span className="px-3 py-1.5 rounded-full lg-icon-btn text-[11px] font-mono text-slate-300">
                Vector trained on {data.brief.taste_vector_samples} plays
              </span>
            )}
          </div>

          {/* Interactive Ask Central AI bar */}
          <form onSubmit={handleAsk} className="flex items-center gap-2 pt-1">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={300}
              placeholder="Ask Central AI (e.g. 'Analyze my week' or 'Find chill late-night acoustic')…"
              aria-label="Ask MoodTide Central AI"
              className="flex-1 rounded-full bg-black/30 border border-white/15 px-4 py-2 text-xs sm:text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-teal-400"
            />
            <button
              type="submit"
              disabled={question.trim().length < 2 || asking}
              className="lg-pill-white px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
            >
              {asking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              Ask AI
            </button>
          </form>

          {askReply && (
            <div className="rounded-2xl border border-teal-400/35 bg-teal-500/10 p-3.5 space-y-2">
              <p className="text-xs sm:text-sm text-white leading-relaxed">{askReply.reply}</p>
              {askReply.recommended_goal && (
                <button
                  type="button"
                  onClick={() => handleApplyGoal(askReply.recommended_goal!)}
                  className="text-xs font-semibold text-teal-300 hover:underline"
                >
                  Apply &ldquo;{askReply.recommended_goal}&rdquo; goal to queue →
                </button>
              )}
            </div>
          )}

          {/* Live pgvector & Peer-Discovered Tracks */}
          {shownTracks.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
              {shownTracks.slice(0, 6).map((song) => {
                const isCurrent = currentSong?.song_id === song.song_id;
                const playingNow = isCurrent && isPlaying;
                return (
                  <div
                    key={song.song_id}
                    className={`lg-card rounded-2xl p-2.5 flex items-center gap-2.5 ${isCurrent ? 'ring-1 ring-emerald-400/70' : ''}`}
                  >
                    <button
                      type="button"
                      onClick={() => (playingNow ? pauseSong() : isCurrent ? resumeSong() : playSong(song, 'browse'))}
                      aria-label={playingNow ? `Pause ${song.title}` : `Play ${song.title}`}
                      className="relative w-10 h-10 rounded-xl overflow-hidden bg-slate-900 border border-white/15 shrink-0 flex items-center justify-center group"
                    >
                      <CoverArt src={song.cover_url} className="w-full h-full object-cover" iconClassName="w-4 h-4 text-slate-400" />
                      <span className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-85 group-hover:opacity-100">
                        {playingNow ? <Pause className="w-3.5 h-3.5 text-white fill-current" /> : <Play className="w-3.5 h-3.5 text-white fill-current" />}
                      </span>
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-white truncate" dir="auto">{song.title}</p>
                      <p className="text-[11px] text-slate-300 truncate" dir="auto">{song.artist}</p>
                      {song.match_source && (
                        <span className="text-[10px] font-mono text-teal-300">
                          {MATCH_SOURCE_LABELS[song.match_source] || song.match_source}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : null}
    </section>
  );
};
