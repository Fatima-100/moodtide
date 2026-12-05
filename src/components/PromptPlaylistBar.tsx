import React, { useState } from 'react';
import { Sparkles, Play, Pause, BookmarkPlus, Check, Wand2, Music2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { promptPlaylistApi, type PromptPlaylistResponse } from '../lib/api';
import { PROMPT_EXAMPLES } from '../lib/conversationUtils';
import { isLimitReachedError } from '../lib/planLimits';
import { useI18n } from '../i18n';
import { Badge, Button, GlassCard, SkeletonCard } from './ui';
import { COPY } from '../copy';

export const PromptPlaylistBar: React.FC = () => {
  const { isAuthenticated, playSong, currentSong, isPlaying, pauseSong, resumeSong, addToast } = useApp();
  const { t } = useI18n();

  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<PromptPlaylistResponse | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);

  if (!isAuthenticated) return null;

  const generate = async (text: string) => {
    const clean = text.trim();
    if (clean.length < 3 || loading) return;
    setPrompt(clean);
    setLoading(true);
    setSavedId(null);
    try {
      const res = await promptPlaylistApi.generate({ prompt: clean, limit: 12, save_as_playlist: false });
      setResult(res);
    } catch (e: any) {
      if (!isLimitReachedError(e)) {
        addToast({ type: 'error', title: 'Could not generate mix', message: e?.message || COPY.errors.friendlyLoad });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSavePlaylist = async () => {
    const clean = prompt.trim();
    if (!clean || saving || savedId) return;
    setSaving(true);
    try {
      const res = await promptPlaylistApi.generate({ prompt: clean, limit: 12, save_as_playlist: true });
      setResult(res);
      setSavedId(res.playlist_id || 'saved');
      addToast({ type: 'success', title: t('prompt.saved'), message: `"${res.title}" is now in your Playlists.` });
    } catch (e: any) {
      if (!isLimitReachedError(e)) {
        addToast({ type: 'error', title: 'Could not save playlist', message: e?.message || COPY.errors.friendlySave });
      }
    } finally {
      setSaving(false);
    }
  };

  const playTrack = (song: any) => {
    if (currentSong?.song_id === song.song_id) {
      isPlaying ? pauseSong() : resumeSong();
    } else {
      playSong({ ...song, artist: song.artist || song.artist_name }, 'prompt', null);
    }
  };

  return (
    <GlassCard className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Wand2 className="w-4 h-4 text-teal-400" />
          <div>
            <h2 className="text-sm font-semibold text-white">{t('prompt.title')}</h2>
            <p className="text-[11px] text-zinc-400">{t('prompt.subtitle')}</p>
          </div>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void generate(prompt);
        }}
        className="flex flex-col sm:flex-row gap-2"
      >
        <input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          maxLength={200}
          placeholder={t('prompt.placeholder')}
          aria-label={t('prompt.title')}
          className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3.5 py-2 text-sm text-zinc-100 outline-none focus:border-teal-400"
        />
        <Button type="submit" size="sm" disabled={prompt.trim().length < 3 || loading}>
          {loading ? 'Building mix…' : t('prompt.generate')}
        </Button>
      </form>

      <div className="flex flex-wrap gap-1.5">
        {PROMPT_EXAMPLES.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={loading}
            onClick={() => void generate(chip)}
            className="rounded-full border border-zinc-800 bg-zinc-950/60 hover:border-teal-400/50 px-3 py-1 text-[11px] text-zinc-300 transition disabled:opacity-50"
          >
            {chip}
          </button>
        ))}
      </div>

      {loading && <SkeletonCard />}

      {!loading && result && (
        <div className="space-y-3 pt-2 border-t border-zinc-800/80">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <h3 className="text-sm font-bold text-white truncate">{result.title}</h3>
              {result.ai_assisted && (
                <Badge tone="amber" className="inline-flex items-center gap-1 shrink-0">
                  <Sparkles className="w-3 h-3" /> {t('conv.aiAssisted')}
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {result.songs?.length > 0 && (
                <Button type="button" size="sm" onClick={() => playTrack(result.songs[0])}>
                  <Play className="w-3.5 h-3.5" />
                  <span>{t('prompt.playAll')}</span>
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={saving || Boolean(savedId)}
                onClick={() => void handleSavePlaylist()}
              >
                {savedId ? <Check className="w-3.5 h-3.5 text-teal-400" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
                <span>{savedId ? t('prompt.saved') : t('prompt.save')}</span>
              </Button>
            </div>
          </div>

          {result.songs?.length === 0 ? (
            <p className="text-xs text-zinc-400">No matching tracks found for that phrase — try another description.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {result.songs.slice(0, 6).map((s) => {
                const playingThis = currentSong?.song_id === s.song_id && isPlaying;
                return (
                  <button
                    key={s.song_id}
                    type="button"
                    onClick={() => playTrack(s)}
                    className="flex items-center gap-2.5 rounded-xl border border-zinc-800/80 bg-zinc-950/60 hover:border-teal-400/50 px-3 py-2 text-start transition"
                  >
                    <div className="w-9 h-9 rounded-lg bg-zinc-800 overflow-hidden shrink-0 flex items-center justify-center">
                      {s.cover_url ? (
                        <img src={s.cover_url} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <Music2 className="w-4 h-4 text-zinc-500" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-zinc-100 truncate" dir="auto">{s.title}</p>
                      <p className="text-[11px] text-zinc-400 truncate" dir="auto">{s.artist_name || s.artist}</p>
                    </div>
                    {playingThis ? (
                      <Pause className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                    ) : (
                      <Play className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </GlassCard>
  );
};
