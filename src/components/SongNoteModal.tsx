import React, { useEffect, useState } from 'react';
import { PenLine, X } from 'lucide-react';
import { journalApi, type JournalNote } from '../lib/api';
import { MOOD_KEYS, MOOD_META } from '../lib/mood';
import { Button, GlassCard } from './ui';
import { COPY } from '../copy';
import { useApp } from '../context/AppContext';

export interface SongNoteModalProps {
  open: boolean;
  song: { song_id: string; title: string; artist?: string } | null;
  defaultMood?: string;
  onClose: () => void;
  onSaved?: (note: JournalNote) => void;
}

export const SongNoteModal: React.FC<SongNoteModalProps> = ({
  open,
  song,
  defaultMood,
  onClose,
  onSaved,
}) => {
  const { addToast } = useApp();
  const [note, setNote] = useState('');
  const [mood, setMood] = useState<string>(defaultMood || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setNote('');
      setMood(defaultMood || '');
    }
  }, [open, song?.song_id, defaultMood]);

  if (!open || !song) return null;

  const trimmed = note.trim();

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      const created = await journalApi.create({
        song_id: song.song_id,
        note: trimmed,
        mood: mood || null,
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('moodtide:journal-updated'));
      }
      addToast({ type: 'success', title: 'Note saved', message: 'Added to your private Mood Diary.' });
      onSaved?.(created);
      onClose();
    } catch {
      addToast({ type: 'error', title: 'Could not save note', message: COPY.errors.friendlySave });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add a song note"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <GlassCard className="w-full max-w-md p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <PenLine className="w-4 h-4 text-teal-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white">Add a private note</h3>
              <p className="text-xs text-zinc-400 truncate" dir="auto">
                {song.title}{song.artist ? ` — ${song.artist}` : ''}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-zinc-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-3">
          <div className="space-y-1">
            <textarea
              rows={2}
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Write one line you want to remember about this moment..."
              aria-label="Song journal note"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950/80 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-teal-400"
            />
            <p className="text-[11px] text-zinc-500 text-end">{note.length} / 200</p>
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] text-zinc-400">Mood tag (optional)</p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setMood('')}
                className={`px-2.5 py-1 rounded-full text-[11px] border ${
                  !mood ? 'border-teal-400 bg-teal-500/15 text-teal-200' : 'border-zinc-800 text-zinc-400 hover:border-zinc-600'
                }`}
              >
                None
              </button>
              {MOOD_KEYS.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setMood(k)}
                  className={`px-2.5 py-1 rounded-full text-[11px] border ${
                    mood === k ? MOOD_META[k].chip : 'border-zinc-800 text-zinc-400 hover:border-zinc-600'
                  }`}
                >
                  {MOOD_META[k].label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!trimmed || saving}>
              {saving ? 'Saving…' : 'Save note'}
            </Button>
          </div>
        </form>
      </GlassCard>
    </div>
  );
};
