import { useCallback, useEffect, useMemo, useState } from 'react';
import { PenLine, Search, Trash2 } from 'lucide-react';
import { api, journalApi, type JournalNote } from '../lib/api';
import { fmtDay, fmtTime, metaOf, MOOD_KEYS, MOOD_META, type Mood, type MoodScore } from '../lib/mood';
interface Checkin {
  checkin_id: string;
  mood_label: string;
  energy_level: number;
  checked_at: string;
}

const ENERGY_WORDS = ['Very low', 'Low', 'Medium', 'High', 'Very high'];

function EnergyDots({ level }: { level: number }) {
  return (
    <span className="inline-flex gap-1" aria-label={`Energy ${level} of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={`h-1.5 w-3 rounded-full ${i <= level ? 'bg-zinc-200' : 'bg-zinc-700'}`} />
      ))}
    </span>
  );
}

export const MoodDiaryPage = () => {
  const [checkins, setCheckins] = useState<Checkin[] | null>(null);
  const [current, setCurrent] = useState<MoodScore | null>(null);
  const [mood, setMood] = useState<Mood>('calm');
  const [energy, setEnergy] = useState(3);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [notes, setNotes] = useState<JournalNote[]>([]);
  const [noteQuery, setNoteQuery] = useState('');

  const load = useCallback(async () => {
    try {
      const [c, cur, jRes] = await Promise.all([
        api<Checkin[]>('/mood/checkins'),
        api<MoodScore | null>('/mood/current'),
        journalApi.list({ limit: 50 }).catch(() => ({ count: 0, notes: [] })),
      ]);
      setCheckins(c);
      setCurrent(cur);
      setNotes(Array.isArray(jRes?.notes) ? jRes.notes : []);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your diary.');
      setCheckins([]);
    }
  }, []);

  useEffect(() => {
    load();
    const onJournalUpdated = () => {
      journalApi.list({ limit: 50 }).then((r) => setNotes(Array.isArray(r?.notes) ? r.notes : [])).catch(() => {});
    };
    window.addEventListener('moodtide:journal-updated', onJournalUpdated);
    return () => window.removeEventListener('moodtide:journal-updated', onJournalUpdated);
  }, [load]);

  const filteredNotes = useMemo(() => {
    const q = noteQuery.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter((n) =>
      [n.note, n.song_title, n.artist_name, n.mood].some((f) => String(f || '').toLowerCase().includes(q))
    );
  }, [notes, noteQuery]);

  const deleteNote = async (noteId: string) => {
    const snapshot = notes;
    setNotes((prev) => prev.filter((n) => n.note_id !== noteId));
    try {
      await journalApi.remove(noteId);
    } catch {
      setNotes(snapshot);
      setError('Could not delete that journal note.');
    }
  };

  const save = async () => {
    setSaving(true);
    setError('');
    setSaved('');
    try {
      await api('/checkins', { method: 'POST', body: { mood, energy } });
      setSaved(`Saved: ${MOOD_META[mood].label}, energy ${ENERGY_WORDS[energy - 1].toLowerCase()}. Your suggestions were refreshed.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your check-in.');
    } finally {
      setSaving(false);
    }
  };

  const days = useMemo(() => {
    const out: { day: string; items: Checkin[] }[] = [];
    for (const c of checkins ?? []) {
      const day = fmtDay(c.checked_at);
      const last = out[out.length - 1];
      if (last && last.day === day) last.items.push(c);
      else out.push({ day, items: [c] });
    }
    return out;
  }, [checkins]);

  const mix = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of checkins ?? []) {
      const label = metaOf(c.mood_label).label;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    const total = checkins?.length ?? 0;
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([label, n]) => ({ label, n, pct: total ? Math.round((n / total) * 100) : 0, meta: metaOf(label) }));
  }, [checkins]);

  const cur = current ? metaOf(current.detected_mood) : null;

  return (
    <div className="max-w-5xl mx-auto px-6 py-10 text-zinc-100">
      <h1 className="text-3xl font-semibold tracking-tight">Mood diary</h1>
      <p className="mt-2 max-w-xl text-zinc-400">
        Log how you feel and MoodTide uses it to pick your next songs. Each check-in also refreshes your suggestions.
      </p>

      {error && (
        <div role="alert" className="mt-6 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      <div className="mt-8 grid gap-6 lg:grid-cols-5">
        {/* check-in form */}
        <section className="lg:col-span-3 rounded-2xl border border-white/10 bg-white/5 p-6">
          <h2 className="text-lg font-medium">How are you feeling right now?</h2>

          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5" role="radiogroup" aria-label="Mood">
            {MOOD_KEYS.map((k) => {
              const m = MOOD_META[k];
              const on = mood === k;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setMood(k)}
                  className={`rounded-xl border px-3 py-3 text-sm transition focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
                    on ? `${m.chip} font-medium` : 'border-white/10 text-zinc-300 hover:border-white/30'
                  }`}
                >
                  <span className={`mr-2 inline-block h-2 w-2 rounded-full ${m.dot}`} />
                  {m.label}
                </button>
              );
            })}
          </div>

          <div className="mt-6">
            <div className="flex items-baseline justify-between text-sm">
              <label htmlFor="energy" className="text-zinc-300">Energy level</label>
              <span className="text-zinc-400">{ENERGY_WORDS[energy - 1]}</span>
            </div>
            <input
              id="energy"
              type="range"
              min={1}
              max={5}
              step={1}
              value={energy}
              onChange={(e) => setEnergy(Number(e.target.value))}
              className="mt-2 w-full accent-white"
            />
          </div>

          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="mt-6 rounded-xl bg-white px-5 py-2.5 text-sm font-medium text-zinc-900 transition hover:bg-zinc-200 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >
            {saving ? 'Saving…' : 'Save check-in'}
          </button>
          {saved && <p className="mt-3 text-sm text-emerald-300" role="status">{saved}</p>}
        </section>

        {/* what MoodTide detects */}
        <section className="lg:col-span-2 rounded-2xl border border-white/10 bg-white/5 p-6">
          <h2 className="text-lg font-medium">What MoodTide detects</h2>
          {current && cur ? (
            <div className="mt-4">
              <span className={`inline-block rounded-full border px-3 py-1 text-sm ${cur.chip}`}>{cur.label}</span>
              <dl className="mt-4 grid grid-cols-2 gap-y-3 text-sm">
                <dt className="text-zinc-400">Mood score</dt>
                <dd className="text-right">{Math.round(current.mood_score)} / 100</dd>
                <dt className="text-zinc-400">Time of day</dt>
                <dd className="text-right capitalize">{current.time_of_day ?? '—'}</dd>
                <dt className="text-zinc-400">Average energy</dt>
                <dd className="text-right">{current.avg_energy != null ? Number(current.avg_energy).toFixed(2) : '—'}</dd>
                <dt className="text-zinc-400">Skips in a row</dt>
                <dd className="text-right">{current.skip_count ?? 0}</dd>
              </dl>
              <p className="mt-4 text-xs text-zinc-500">Updated {fmtDay(current.calculated_at)}, {fmtTime(current.calculated_at)}</p>
            </div>
          ) : (
            <p className="mt-4 text-sm text-zinc-400">Nothing detected yet. Save a check-in and your first reading appears here.</p>
          )}
        </section>
      </div>

      {/* mood mix */}
      {mix.length > 0 && (
        <section className="mt-6 rounded-2xl border border-white/10 bg-white/5 p-6">
          <h2 className="text-lg font-medium">Your mix across {checkins?.length} check-ins</h2>
          <ul className="mt-4 space-y-3">
            {mix.map((m) => (
              <li key={m.label} className="flex items-center gap-3 text-sm">
                <span className="w-24 shrink-0 text-zinc-300">{m.label}</span>
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-zinc-800">
                  <span className={`block h-full rounded-full ${m.meta.dot}`} style={{ width: `${m.pct}%` }} />
                </span>
                <span className="w-12 text-right text-zinc-400">{m.pct}%</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Song Journal Notes (B69) */}
      <section className="mt-8 rounded-2xl border border-white/10 bg-white/5 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <PenLine className="w-4 h-4 text-teal-400" />
            <h2 className="text-lg font-medium">Song journal notes</h2>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={noteQuery}
              onChange={(e) => setNoteQuery(e.target.value)}
              placeholder="Search notes or songs"
              aria-label="Search song journal notes"
              className="w-full rounded-xl border border-white/15 bg-zinc-950/60 pl-8 pr-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-teal-400"
            />
          </div>
        </div>

        {filteredNotes.length === 0 ? (
          <p className="text-sm text-zinc-400">
            {notes.length === 0
              ? 'No song notes yet. Tap "Add a note" in Now Playing or Listening History to save a private memory.'
              : 'No journal notes match that search.'}
          </p>
        ) : (
          <ul className="space-y-2.5">
            {filteredNotes.map((n) => {
              const nm = n.mood ? metaOf(n.mood) : null;
              return (
                <li
                  key={n.note_id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-white/10 bg-zinc-950/40 p-3.5"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm text-zinc-100" dir="auto">{n.note}</p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                      <span className="font-medium text-zinc-300" dir="auto">{n.song_title || n.song_id}</span>
                      {n.artist_name && <span dir="auto">· {n.artist_name}</span>}
                      <span>· {fmtDay(n.created_at)}, {fmtTime(n.created_at)}</span>
                      {nm && <span className={`rounded-full border px-2 py-0.5 text-[11px] ${nm.chip}`}>{nm.label}</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void deleteNote(n.note_id)}
                    aria-label="Delete journal note"
                    className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-300 hover:bg-white/10 shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* history */}
      <section className="mt-6">
        <h2 className="text-lg font-medium">Past check-ins</h2>
        {checkins === null ? (
          <p className="mt-4 text-sm text-zinc-400">Loading…</p>
        ) : days.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-dashed border-white/15 px-6 py-10 text-center text-zinc-400">
            No check-ins yet. Pick a mood above and save your first one.
          </div>
        ) : (
          <div className="mt-4 space-y-6">
            {days.map((d) => (
              <div key={d.day}>
                <h3 className="text-sm text-zinc-400">{d.day}</h3>
                <ul className="mt-2 divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/5">
                  {d.items.map((c) => {
                    const m = metaOf(c.mood_label);
                    return (
                      <li key={c.checkin_id} className="flex items-center gap-4 px-5 py-3">
                        <span className="w-20 shrink-0 text-sm text-zinc-400">{fmtTime(c.checked_at)}</span>
                        <span className={`rounded-full border px-3 py-0.5 text-sm ${m.chip}`}>{m.label}</span>
                        <span className="ml-auto flex items-center gap-3 text-sm text-zinc-400">
                          {ENERGY_WORDS[c.energy_level - 1] ?? ''}
                          <EnergyDots level={c.energy_level} />
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};