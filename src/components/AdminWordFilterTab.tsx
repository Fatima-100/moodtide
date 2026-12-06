import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Filter, Plus, Trash2, Search, ShieldAlert } from 'lucide-react';
import { adminApi, WordFilterEntry } from '../lib/adminApi';
import { useApp } from '../context/AppContext';
import { Button } from './ui';

interface AdminWordFilterTabProps {
  onOpenReview?: () => void;
}

export const AdminWordFilterTab: React.FC<AdminWordFilterTabProps> = ({ onOpenReview }) => {
  const { addToast } = useApp();
  const [words, setWords] = useState<WordFilterEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [newWord, setNewWord] = useState('');
  const [lang, setLang] = useState<'en' | 'ur'>('en');
  const [searchQ, setSearchQ] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.wordFilterList();
      setWords(res.words || []);
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not load word filter', message: e.message });
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newWord.trim().toLowerCase();
    if (cleaned.length < 2) return;
    setBusy(true);
    try {
      await adminApi.wordFilterAdd(cleaned, lang);
      addToast({
        type: 'success',
        title: 'Filter term added',
        message: `"${cleaned}" (${lang.toUpperCase()}) is now blocked across social notes.`,
      });
      setNewWord('');
      await load();
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not add word', message: e.message });
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (word: string) => {
    try {
      await adminApi.wordFilterRemove(word);
      addToast({ type: 'info', title: 'Filter term removed', message: `"${word}" unblocked.` });
      await load();
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not remove word', message: e.message });
    }
  };

  const filtered = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    if (!q) return words;
    return words.filter((w) => w.word.toLowerCase().includes(q));
  }, [words, searchQ]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Filter className="w-4 h-4 text-teal-400" />
            Bilingual Word Filter (English &amp; Urdu)
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Edits take effect immediately on shared notes, song requests, replies, and public playlist metadata.
          </p>
        </div>
        {onOpenReview && (
          <Button variant="secondary" onClick={onOpenReview}>
            <ShieldAlert className="w-3.5 h-3.5 mr-1.5" />
            Open Reports Queue
          </Button>
        )}
      </div>

      <form onSubmit={handleAdd} className="flex flex-col sm:flex-row gap-2.5">
        <input
          type="text"
          minLength={2}
          maxLength={50}
          value={newWord}
          onChange={(e) => setNewWord(e.target.value)}
          placeholder="Add blocked word or phrase (min 2 chars)"
          dir="auto"
          className="flex-1 px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-500"
        />
        <select
          value={lang}
          onChange={(e) => setLang(e.target.value as 'en' | 'ur')}
          aria-label="Filter language"
          className="px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-zinc-200"
        >
          <option value="en">English (EN)</option>
          <option value="ur">Urdu (UR)</option>
        </select>
        <Button type="submit" disabled={busy || newWord.trim().length < 2}>
          <Plus className="w-4 h-4 mr-1" />
          {busy ? 'Saving...' : 'Add term'}
        </Button>
      </form>

      <div className="relative">
        <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchQ}
          onChange={(e) => setSearchQ(e.target.value)}
          placeholder={`Filter ${words.length} blocked terms...`}
          className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
        />
      </div>

      {loading ? (
        <p className="text-xs text-zinc-400">Loading filter terms...</p>
      ) : filtered.length === 0 ? (
        <p className="text-xs text-zinc-500 py-4">No blocked terms match your filter.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {filtered.map((entry) => (
            <span
              key={entry.word}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
            >
              <span dir="auto" className="font-mono">
                {entry.word}
              </span>
              <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
                {entry.lang}
              </span>
              <button
                type="button"
                onClick={() => handleRemove(entry.word)}
                aria-label={`Remove ${entry.word}`}
                className="text-zinc-500 hover:text-rose-300"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
};
