import React, { useEffect, useState } from 'react';
import { Sparkles, Check, ArrowRight, ArrowLeft } from 'lucide-react';
import { catalogApi, onboardingApi } from '../lib/api';
import { useApp } from '../context/AppContext';
import { Button, Card, Skeleton } from '../components/ui';
import { useI18n } from '../i18n';

const LANGUAGES = [
  { id: 'urdu' },
  { id: 'punjabi' },
  { id: 'english' },
  { id: 'hindi' },
  { id: 'korean' },
  { id: 'japanese' },
];

const TIMES = [
  { id: 'morning' },
  { id: 'afternoon' },
  { id: 'evening' },
  { id: 'night' },
];

/** 3-step onboarding quiz seeding region preference & initial taste profile (task B27). */
export const OnboardingPage: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const { refreshSuggestions, addToast } = useApp();
  const { t } = useI18n();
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
          {t('onboarding.skip')}
        </button>
      </div>

      <Card className="space-y-6">
        {step === 0 && (
          <>
            <div>
              <p className="text-xs font-mono uppercase text-teal-400">{t('onboarding.stepOf', { current: 1 })}</p>
              <h1 className="text-2xl font-extrabold text-white mt-1">{t('onboarding.langTitle')}</h1>
              <p className="text-sm text-zinc-400 mt-1">{t('onboarding.langSub')}</p>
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
                    className={`rounded-2xl border p-4 text-start transition ${
                      active ? 'border-teal-400 bg-teal-500/15 text-white' : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-zinc-600'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm">{t(`onboarding.lang.${lang.id}`)}</span>
                      {active && <Check className="w-4 h-4 text-teal-400" />}
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-1">{t(`onboarding.lang.${lang.id}Hint`)}</p>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <div>
              <p className="text-xs font-mono uppercase text-teal-400">{t('onboarding.stepOf', { current: 2 })}</p>
              <h1 className="text-2xl font-extrabold text-white mt-1">{t('onboarding.genreTitle')}</h1>
              <p className="text-sm text-zinc-400 mt-1">{t('onboarding.genreSub')}</p>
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
              <p className="text-xs font-mono uppercase text-teal-400">{t('onboarding.stepOf', { current: 3 })}</p>
              <h1 className="text-2xl font-extrabold text-white mt-1">{t('onboarding.timeTitle')}</h1>
              <p className="text-sm text-zinc-400 mt-1">{t('onboarding.timeSub')}</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {TIMES.map((tm) => {
                const active = times.includes(tm.id);
                return (
                  <button
                    key={tm.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggle(times, setTimes, tm.id)}
                    className={`rounded-2xl border p-4 text-start transition ${
                      active ? 'border-teal-400 bg-teal-500/15 text-white' : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-zinc-600'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm">{t(`onboarding.time.${tm.id}`)}</span>
                      {active && <Check className="w-4 h-4 text-teal-400" />}
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-1">{t(`onboarding.time.${tm.id}Hint`)}</p>
                  </button>
                );
              })}
            </div>
          </>
        )}

        <div className="flex items-center justify-between pt-4 border-t border-zinc-800">
          <Button variant="secondary" size="sm" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
            <ArrowLeft className="w-4 h-4 rtl-flip" /> {t('onboarding.back')}
          </Button>
          {step < 2 ? (
            <Button size="sm" onClick={() => setStep((s) => s + 1)}>
              {t('onboarding.next')} <ArrowRight className="w-4 h-4 rtl-flip" />
            </Button>
          ) : (
            <Button size="sm" disabled={saving} onClick={finish}>
              <Sparkles className="w-4 h-4" /> {saving ? t('onboarding.saving') : t('onboarding.finish')}
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
};
