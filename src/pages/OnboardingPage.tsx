import React, { useEffect, useState } from 'react';
import { Sparkles, Check, ArrowRight, ArrowLeft } from 'lucide-react';
import { catalogApi, onboardingApi } from '../lib/api';
import { useApp } from '../context/AppContext';
import { Button, Card, Skeleton } from '../components/ui';

const LANGUAGES = [
  { id: 'urdu', label: 'Urdu', hint: 'Ghazal, Sufi, Urdu Pop' },
  { id: 'punjabi', label: 'Punjabi', hint: 'Folk, Bhangra, Punjabi Pop' },
  { id: 'english', label: 'English', hint: 'International, Lo-Fi, Indie' },
  { id: 'hindi', label: 'Hindi', hint: 'Bollywood & Indie' },
  { id: 'korean', label: 'Korean', hint: 'K-Pop & OSTs' },
  { id: 'japanese', label: 'Japanese', hint: 'J-Pop & Anime' },
];

const TIMES = [
  { id: 'morning', label: 'Morning', hint: 'Fresh start & commute' },
  { id: 'afternoon', label: 'Afternoon', hint: 'Focus & work' },
  { id: 'evening', label: 'Evening', hint: 'Unwind after the day' },
  { id: 'night', label: 'Night', hint: 'Late-night chill & study' },
];

/** 3-step onboarding quiz seeding region preference & initial taste profile (task B27). */
export const OnboardingPage: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const { refreshSuggestions, addToast } = useApp();
  const [step, setStep] = useState(0);
  const [languages, setLanguages] = useState<string[]>(['urdu', 'english']);
  const [genres, setGenres] = useState<string[]>([]);
  const [times, setTimes] = useState<string[]>(['evening']);
  const [allGenres, setAllGenres] = useState<Array<{ genre_id: string; name: string }>>([]);
  const [loadingGenres, setLoadingGenres] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    catalogApi
      .genres()
      .then((list) => setAllGenres(Array.isArray(list) ? list : []))
      .catch(() => setAllGenres([]))
      .finally(() => setLoadingGenres(false));
  }, []);

  const toggle = (list: string[], setList: React.Dispatch<React.SetStateAction<string[]>>, id: string) => {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const finish = async () => {
    if (languages.length === 0 && genres.length === 0) {
      addToast({ type: 'info', title: 'Pick at least one', message: 'Choose at least one language or genre.' });
      return;
    }
    setSaving(true);
    try {
      await onboardingApi.submit({ languages, genres, listening_times: times });
      await refreshSuggestions();
      addToast({ type: 'success', title: 'Your mix is ready', message: 'Taste profile seeded from your choices.' });
      onDone();
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not save preferences', message: e.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-6 py-10 space-y-6 pb-28">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              aria-label={`Step ${i + 1}`}
              className={`h-2 rounded-full transition-all duration-200 ${i === step ? 'w-8 bg-teal-400' : i < step ? 'w-4 bg-teal-500/50' : 'w-4 bg-zinc-800'}`}
            />
          ))}
        </div>
        <button type="button" onClick={onDone} className="text-xs text-zinc-400 hover:text-zinc-200">
          Skip for now
        </button>
      </div>

      <Card className="space-y-6">
        {step === 0 && (
          <>
            <div>
              <p className="text-xs font-mono uppercase text-teal-400">Step 1 of 3</p>
              <h1 className="text-2xl font-extrabold text-white mt-1">Which languages do you listen to?</h1>
              <p className="text-sm text-zinc-400 mt-1">Tap as many as you like. This tunes your region mix.</p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {LANGUAGES.map((lang) => {
                const active = languages.includes(lang.id);
                return (
                  <button
                    key={lang.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggle(languages, setLanguages, lang.id)}
                    className={`rounded-2xl border p-4 text-left transition ${
                      active ? 'border-teal-400 bg-teal-500/15 text-white' : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-zinc-600'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm">{lang.label}</span>
                      {active && <Check className="w-4 h-4 text-teal-400" />}
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-1">{lang.hint}</p>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <div>
              <p className="text-xs font-mono uppercase text-teal-400">Step 2 of 3</p>
              <h1 className="text-2xl font-extrabold text-white mt-1">Pick your favourite genres</h1>
              <p className="text-sm text-zinc-400 mt-1">Chosen genres start with high affinity in your first batch.</p>
            </div>
            {loadingGenres ? (
              <Skeleton className="h-32 w-full" />
            ) : (
              <div className="flex flex-wrap gap-2">
                {allGenres.map((g) => {
                  const active = genres.includes(g.genre_id);
                  return (
                    <button
                      key={g.genre_id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggle(genres, setGenres, g.genre_id)}
                      className={`px-4 py-2 rounded-full text-sm font-medium border transition ${
                        active ? 'border-teal-400 bg-teal-400 text-zinc-950' : 'border-zinc-700 bg-zinc-950 text-zinc-200 hover:border-zinc-500'
                      }`}
                    >
                      {g.name}
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}

        {step === 2 && (
          <>
            <div>
              <p className="text-xs font-mono uppercase text-teal-400">Step 3 of 3</p>
              <h1 className="text-2xl font-extrabold text-white mt-1">When do you listen most?</h1>
              <p className="text-sm text-zinc-400 mt-1">Helps MoodTide understand your daily listening rhythm.</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {TIMES.map((t) => {
                const active = times.includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggle(times, setTimes, t.id)}
                    className={`rounded-2xl border p-4 text-left transition ${
                      active ? 'border-teal-400 bg-teal-500/15 text-white' : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-zinc-600'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm">{t.label}</span>
                      {active && <Check className="w-4 h-4 text-teal-400" />}
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-1">{t.hint}</p>
                  </button>
                );
              })}
            </div>
          </>
        )}

        <div className="flex items-center justify-between pt-4 border-t border-zinc-800">
          <Button variant="secondary" size="sm" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
            <ArrowLeft className="w-4 h-4" /> Back
          </Button>
          {step < 2 ? (
            <Button size="sm" onClick={() => setStep((s) => s + 1)}>
              Next <ArrowRight className="w-4 h-4" />
            </Button>
          ) : (
            <Button size="sm" disabled={saving} onClick={finish}>
              <Sparkles className="w-4 h-4" /> {saving ? 'Building your mix...' : 'Finish & Start Listening'}
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
};
