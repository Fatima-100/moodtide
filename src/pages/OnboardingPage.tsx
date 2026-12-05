import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Heart,
  Lock,
  Music2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { catalogApi, onboardingApi, profileApi } from '../lib/api';
import { useApp } from '../context/AppContext';
import { BreathingOrb, Button, Card, GlassCard, Skeleton } from '../components/ui';
import { useI18n } from '../i18n';
import { COPY } from '../copy';
import { isUnder18AgeBand } from '../lib/passwordStrength';

const LANGUAGES = ['urdu', 'punjabi', 'english', 'hindi', 'korean', 'japanese', 'arabic'] as const;

const AGE_BANDS = [
  { id: 'under_18', label: 'Under 18' },
  { id: '18_24', label: '18 – 24' },
  { id: '25_34', label: '25 – 34' },
  { id: '35_44', label: '35 – 44' },
  { id: '45_plus', label: '45+' },
] as const;

const PROFESSIONS = [
  { id: 'student', label: 'Student' },
  { id: 'working_professional', label: 'Working pro' },
  { id: 'creative_artist', label: 'Creator / Artist' },
  { id: 'freelancer', label: 'Freelancer' },
  { id: 'homemaker', label: 'Homemaker' },
  { id: 'between_jobs', label: 'In transition' },
  { id: 'other', label: 'Other' },
] as const;

const RELATIONSHIPS = [
  { id: 'prefer_not_to_say', label: 'Prefer not to say' },
  { id: 'single', label: 'Single' },
  { id: 'in_a_relationship', label: 'In a relationship' },
  { id: 'engaged', label: 'Engaged' },
  { id: 'married', label: 'Married' },
] as const;

const PURPOSES = [
  { id: 'relax', label: 'Relax' },
  { id: 'focus', label: 'Study & Focus' },
  { id: 'workout', label: 'Workout' },
  { id: 'commute', label: 'Commute' },
  { id: 'mood_lift', label: 'Lift my mood' },
  { id: 'sleep', label: 'Sleep' },
  { id: 'devotional', label: 'Devotional' },
  { id: 'discover', label: 'Discover' },
] as const;

const TIMES = ['morning', 'afternoon', 'evening', 'night', 'commute', 'study'] as const;

/** 5-step Calm Tide progressive sign-up & onboarding flow (task B55). */
export const OnboardingPage: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const { currentUser, refreshSuggestions, playSong, addToast } = useApp();
  const { t } = useI18n();

  const [step, setStep] = useState(0); // 0 Welcome, 1 Handle/Terms, 2 About You, 3 Taste, 4 First Mix
  const [saving, setSaving] = useState(false);

  // Step 1
  const [displayName, setDisplayName] = useState(currentUser?.username || '');
  const [handle, setHandle] = useState('');
  const [handleStatus, setHandleStatus] = useState<'idle' | 'checking' | 'available' | 'taken' | 'invalid'>('idle');
  const [termsAccepted, setTermsAccepted] = useState(true);

  // Step 2
  const [ageBand, setAgeBand] = useState<string>('18_24');
  const [profession, setProfession] = useState<string | null>(null);
  const [relationshipStatus, setRelationshipStatus] = useState<string>('prefer_not_to_say');
  const [personaliseWithStatus, setPersonaliseWithStatus] = useState(false);
  const [city, setCity] = useState('');

  // Step 3
  const [languages, setLanguages] = useState<string[]>(['urdu', 'english']);
  const [genres, setGenres] = useState<string[]>([]);
  const [selectedArtistIds, setSelectedArtistIds] = useState<string[]>([]);
  const [purposes, setPurposes] = useState<string[]>(['relax', 'focus']);
  const [times, setTimes] = useState<string[]>(['evening']);
  const [adventurousness, setAdventurousness] = useState(0.5);

  const [allGenres, setAllGenres] = useState<Array<{ genre_id: string; name: string }>>([]);
  const [allArtists, setAllArtists] = useState<Array<{ artist_id: string; name: string }>>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);

  // Step 4
  const [mixSongs, setMixSongs] = useState<any[]>([]);
  const [loadingMix, setLoadingMix] = useState(false);
  const [lovedIds, setLovedIds] = useState<string[]>([]);

  useEffect(() => {
    Promise.all([
      catalogApi.genres().catch(() => []),
      catalogApi.artists().catch(() => []),
      profileApi.get().catch(() => null),
    ])
      .then(([genreList, artistList, prof]) => {
        setAllGenres(Array.isArray(genreList) ? genreList : []);
        setAllArtists(Array.isArray(artistList) ? artistList : []);
        if (prof) {
          if (prof.display_name) setDisplayName(prof.display_name);
          if (prof.handle) setHandle(prof.handle);
          if (prof.age_band) setAgeBand(prof.age_band);
          if (prof.profession) setProfession(prof.profession);
          if (prof.relationship_status) setRelationshipStatus(prof.relationship_status);
          setPersonaliseWithStatus(Boolean(prof.personalise_with_status));
          if (prof.city) setCity(prof.city);
          if (prof.languages?.length) setLanguages(prof.languages);
          if (prof.purposes?.length) setPurposes(prof.purposes);
          if (prof.listen_times?.length) setTimes(prof.listen_times);
          if (typeof prof.adventurousness === 'number') setAdventurousness(prof.adventurousness);
        }
      })
      .finally(() => setLoadingCatalog(false));
  }, []);

  // Debounced handle availability check
  useEffect(() => {
    const clean = handle.trim().toLowerCase();
    if (!clean) {
      setHandleStatus('idle');
      return;
    }
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(clean)) {
      setHandleStatus('invalid');
      return;
    }
    setHandleStatus('checking');
    const timer = setTimeout(() => {
      profileApi
        .checkHandle(clean)
        .then((res) => setHandleStatus(res.available ? 'available' : 'taken'))
        .catch(() => setHandleStatus('idle'));
    }, 350);
    return () => clearTimeout(timer);
  }, [handle]);

  // Under-18 gate enforcement in UI state
  const under18 = isUnder18AgeBand(ageBand);
  useEffect(() => {
    if (under18) {
      setRelationshipStatus('prefer_not_to_say');
      setPersonaliseWithStatus(false);
    }
  }, [under18]);

  const toggle = (list: string[], setList: React.Dispatch<React.SetStateAction<string[]>>, id: string) => {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const handleNext = async () => {
    if (step === 1) {
      if (!displayName.trim()) {
        addToast({ type: 'info', title: 'Display name required', message: 'Tell us what name you would like shown.' });
        return;
      }
      if (!termsAccepted) {
        addToast({ type: 'info', title: 'Consent required', message: 'Please review and confirm the privacy terms checkbox.' });
        return;
      }
      if (handleStatus === 'invalid' || handleStatus === 'taken') {
        addToast({ type: 'error', title: 'Check handle', message: 'Handle must be unique (3–20 letters, numbers, underscores).' });
        return;
      }
      setSaving(true);
      try {
        await profileApi.update({
          display_name: displayName.trim(),
          ...(handle.trim() ? { handle: handle.trim().toLowerCase() } : {}),
        });
      } catch (err: any) {
        addToast({ type: 'error', title: 'Handle unavailable', message: err?.message || COPY.errors.friendlySave });
        setSaving(false);
        return;
      }
      setSaving(false);
      setStep(2);
      return;
    }

    if (step === 2) {
      setSaving(true);
      try {
        await profileApi.update({
          age_band: ageBand as any,
          profession: profession || null,
          relationship_status: under18 ? 'prefer_not_to_say' : relationshipStatus,
          personalise_with_status: under18 ? false : personaliseWithStatus,
          city: city.trim() || null,
        });
      } catch {
        // non-blocking if profile endpoint unavailable
      } finally {
        setSaving(false);
      }
      setStep(3);
      return;
    }

    if (step === 3) {
      if (languages.length === 0 && genres.length === 0) {
        addToast({ type: 'info', title: 'Pick at least one', message: 'Choose at least one language or genre.' });
        return;
      }
      setSaving(true);
      setLoadingMix(true);
      try {
        await onboardingApi.saveTaste({
          languages,
          genres,
          artist_ids: selectedArtistIds,
          purposes,
          listen_times: times,
          adventurousness,
        });
        const mixRes = await onboardingApi.mix().catch(async () => {
          const fallback = await catalogApi.songs({ limit: 12 }).catch(() => []);
          return { count: fallback.length, songs: fallback };
        });
        setMixSongs(Array.isArray(mixRes?.songs) ? mixRes.songs : []);
        setStep(4);
      } catch (e: any) {
        addToast({ type: 'error', title: COPY.errors.friendlySave, message: e.message });
      } finally {
        setSaving(false);
        setLoadingMix(false);
      }
      return;
    }

    setStep((s) => Math.min(4, s + 1));
  };

  const finish = async () => {
    setSaving(true);
    try {
      await onboardingApi.complete(lovedIds.slice(0, 5)).catch(() =>
        onboardingApi.submit({ languages, genres, listening_times: times })
      );
      await refreshSuggestions();
      const firstTrack = mixSongs.find((m) => lovedIds.includes(m.song_id)) || mixSongs[0];
      if (firstTrack) {
        playSong(firstTrack, 'suggestion', firstTrack.suggestion_id || null);
      }
      addToast({ type: 'success', title: 'Your first mix is ready', message: 'Enjoy your personalized queue.' });
      onDone();
    } catch (e: any) {
      addToast({ type: 'error', title: COPY.errors.friendlySave, message: e.message });
    } finally {
      setSaving(false);
    }
  };

  const discoveryPct = Math.round((0.1 + 0.2 * adventurousness) * 100);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-6 pb-32">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2" aria-label={`Onboarding step ${step + 1} of 5`}>
          {[0, 1, 2, 3, 4].map((i) => (
            <span
              key={i}
              className={`h-2 rounded-full transition-all duration-200 ${
                i === step ? 'w-8 bg-teal-400' : i < step ? 'w-4 bg-teal-500/50' : 'w-4 bg-zinc-800'
              }`}
            />
          ))}
        </div>
        <button type="button" onClick={onDone} className="text-xs text-zinc-400 hover:text-zinc-200">
          {t('onboarding.skip')}
        </button>
      </div>

      <GlassCard glow className="space-y-6">
        {step === 0 && (
          <div className="py-6 text-center space-y-5">
            <div className="flex justify-center">
              <BreathingOrb mood="calm" size="lg" label="MoodTide breathing orb" />
            </div>
            <div className="space-y-2 max-w-md mx-auto">
              <p className="text-xs font-mono uppercase tracking-wider text-teal-400">Calm Tide · Step 1 of 5</p>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white">{COPY.signup.welcomeHeadline}</h1>
              <p className="text-sm text-zinc-400">{COPY.signup.welcomeSub}</p>
            </div>
            <div className="flex flex-wrap justify-center gap-3 pt-2">
              <Button onClick={() => setStep(1)}>
                Let&apos;s personalize <ArrowRight className="w-4 h-4 rtl-flip" />
              </Button>
              <Button variant="ghost" onClick={onDone}>
                {t('onboarding.skip')}
              </Button>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            <div>
              <p className="text-xs font-mono uppercase text-teal-400">Step 2 of 5</p>
              <h1 className="text-2xl font-extrabold text-white mt-1">Choose your display name &amp; handle</h1>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ob-display-name" className="block text-xs font-medium text-zinc-300">
                Display name
              </label>
              <input
                id="ob-display-name"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={60}
                placeholder="e.g. Fatima"
                className="w-full rounded-xl bg-zinc-900 border border-zinc-800 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-teal-400"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ob-handle" className="block text-xs font-medium text-zinc-300">
                Unique @handle (optional for friends)
              </label>
              <div className="flex items-center rounded-xl bg-zinc-900 border border-zinc-800 px-3.5 py-2.5 focus-within:border-teal-400">
                <span className="text-zinc-500 text-sm me-1">@</span>
                <input
                  id="ob-handle"
                  type="text"
                  value={handle}
                  onChange={(e) => setHandle(e.target.value)}
                  maxLength={20}
                  placeholder="fatima_pk"
                  className="flex-1 bg-transparent text-sm text-white focus:outline-none"
                />
                {handleStatus === 'checking' && <span className="text-[11px] text-zinc-400">Checking...</span>}
                {handleStatus === 'available' && <span className="text-[11px] text-teal-400">Available ✓</span>}
                {handleStatus === 'taken' && <span className="text-[11px] text-rose-400">Already taken</span>}
                {handleStatus === 'invalid' && <span className="text-[11px] text-rose-400">3–20 letters/numbers/_</span>}
              </div>
              <p className="text-[11px] text-zinc-500">{COPY.signup.handleWhy}</p>
            </div>

            <label className="flex items-start gap-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-3.5 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={termsAccepted}
                onChange={(e) => setTermsAccepted(e.target.checked)}
                className="mt-0.5 rounded border-zinc-700 bg-zinc-950 text-teal-400 focus:ring-teal-400"
              />
              <span>{COPY.signup.termsLabel}</span>
            </label>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-mono uppercase text-teal-400">Step 3 of 5</p>
                <h1 className="text-2xl font-extrabold text-white mt-1">A little about you</h1>
              </div>
              <button type="button" onClick={() => setStep(3)} className="text-xs text-teal-400 hover:underline">
                {t('onboarding.skip')}
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-zinc-200">Age range (required)</p>
              <div className="flex flex-wrap gap-2">
                {AGE_BANDS.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    aria-pressed={ageBand === a.id}
                    onClick={() => setAgeBand(a.id)}
                    className={`px-3.5 py-2 rounded-full text-xs font-medium border transition ${
                      ageBand === a.id
                        ? 'border-teal-400 bg-teal-400 text-zinc-950 font-semibold'
                        : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-500'
                    }`}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-zinc-500">{COPY.signup.ageWhy}</p>
            </div>

            {under18 && (
              <div className="flex items-start gap-2.5 rounded-2xl border border-teal-500/30 bg-teal-950/30 p-3.5 text-xs text-teal-200">
                <ShieldCheck className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
                <span>{COPY.signup.under18Notice}</span>
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-semibold text-zinc-200">What keeps you busy? (optional)</p>
              <div className="flex flex-wrap gap-2">
                {PROFESSIONS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={profession === p.id}
                    onClick={() => setProfession(profession === p.id ? null : p.id)}
                    className={`px-3 py-1.5 rounded-full text-xs border transition ${
                      profession === p.id
                        ? 'border-teal-400 bg-teal-500/20 text-white'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-600'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-zinc-500">{COPY.signup.professionWhy}</p>
            </div>

            {!under18 && (
              <div className="space-y-2.5 rounded-2xl border border-zinc-800/80 bg-zinc-950/50 p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-zinc-200">Relationship status (optional)</p>
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-teal-300 bg-teal-500/10 border border-teal-500/30 rounded-full px-2 py-0.5">
                    <Lock className="w-3 h-3" /> Private to you
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {RELATIONSHIPS.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      aria-pressed={relationshipStatus === r.id}
                      onClick={() => setRelationshipStatus(r.id)}
                      className={`px-3 py-1.5 rounded-full text-xs border transition ${
                        relationshipStatus === r.id
                          ? 'border-teal-400 bg-teal-500/20 text-white'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-600'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
                <label className="flex items-start gap-2 text-xs text-zinc-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={personaliseWithStatus}
                    onChange={(e) => setPersonaliseWithStatus(e.target.checked)}
                    className="mt-0.5 rounded border-zinc-700 bg-zinc-900 text-teal-400 focus:ring-teal-400"
                  />
                  <span>{COPY.signup.relationshipOptIn}</span>
                </label>
                <p className="text-[11px] text-zinc-500">{COPY.signup.relationshipWhy}</p>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="ob-city" className="block text-xs font-medium text-zinc-300">
                City (optional)
              </label>
              <input
                id="ob-city"
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                maxLength={80}
                placeholder="e.g. Lahore, Karachi, Islamabad"
                className="w-full rounded-xl bg-zinc-900 border border-zinc-800 px-3.5 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
              />
              <p className="text-[11px] text-zinc-500">{COPY.signup.cityWhy}</p>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <div>
              <p className="text-xs font-mono uppercase text-teal-400">Step 4 of 5</p>
              <h1 className="text-2xl font-extrabold text-white mt-1">Your music taste</h1>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-zinc-200">Languages (choose at least 1)</p>
              <div className="flex flex-wrap gap-2">
                {LANGUAGES.map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    aria-pressed={languages.includes(lang)}
                    onClick={() => toggle(languages, setLanguages, lang)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-medium capitalize border transition ${
                      languages.includes(lang)
                        ? 'border-teal-400 bg-teal-400 text-zinc-950 font-semibold'
                        : 'border-zinc-700 bg-zinc-950 text-zinc-200 hover:border-zinc-500'
                    }`}
                  >
                    {lang}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-zinc-200">Favourite genres (pick 3+)</p>
              {loadingCatalog ? (
                <Skeleton className="h-20 w-full" />
              ) : (
                <div className="flex flex-wrap gap-2">
                  {allGenres.map((g) => (
                    <button
                      key={g.genre_id}
                      type="button"
                      aria-pressed={genres.includes(g.genre_id)}
                      onClick={() => toggle(genres, setGenres, g.genre_id)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-medium border transition ${
                        genres.includes(g.genre_id)
                          ? 'border-teal-400 bg-teal-400 text-zinc-950 font-semibold'
                          : 'border-zinc-700 bg-zinc-950 text-zinc-200 hover:border-zinc-500'
                      }`}
                    >
                      {g.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {allArtists.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-zinc-200">Favourite artists (optional)</p>
                <div className="flex flex-wrap gap-2 max-h-36 overflow-y-auto">
                  {allArtists.slice(0, 18).map((a) => (
                    <button
                      key={a.artist_id}
                      type="button"
                      aria-pressed={selectedArtistIds.includes(a.artist_id)}
                      onClick={() => toggle(selectedArtistIds, setSelectedArtistIds, a.artist_id)}
                      className={`px-3 py-1.5 rounded-full text-xs border transition ${
                        selectedArtistIds.includes(a.artist_id)
                          ? 'border-amber-400 bg-amber-400/20 text-amber-200'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-600'
                      }`}
                    >
                      {a.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-zinc-200">What is music for?</p>
                <div className="flex flex-wrap gap-1.5">
                  {PURPOSES.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={purposes.includes(p.id)}
                      onClick={() => toggle(purposes, setPurposes, p.id)}
                      className={`px-2.5 py-1 rounded-full text-[11px] border transition ${
                        purposes.includes(p.id)
                          ? 'border-teal-400 bg-teal-500/20 text-white'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-300'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-zinc-200">When do you listen?</p>
                <div className="flex flex-wrap gap-1.5">
                  {TIMES.map((tm) => (
                    <button
                      key={tm}
                      type="button"
                      aria-pressed={times.includes(tm)}
                      onClick={() => toggle(times, setTimes, tm)}
                      className={`px-2.5 py-1 rounded-full text-[11px] capitalize border transition ${
                        times.includes(tm)
                          ? 'border-teal-400 bg-teal-500/20 text-white'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-300'
                      }`}
                    >
                      {tm}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-zinc-800/80">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="ob-adv" className="font-semibold text-zinc-200">
                  How adventurous are you?
                </label>
                <span className="font-mono text-teal-400">{discoveryPct}% new tracks</span>
              </div>
              <input
                id="ob-adv"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={adventurousness}
                onChange={(e) => setAdventurousness(Number(e.target.value))}
                className="w-full accent-teal-400 cursor-pointer"
              />
              <p className="text-[11px] text-zinc-500">{COPY.signup.adventurousWhy}</p>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <div>
              <p className="text-xs font-mono uppercase text-teal-400">Step 5 of 5</p>
              <h1 className="text-2xl font-extrabold text-white mt-1">Pick 3 songs you love</h1>
              <p className="text-sm text-zinc-400 mt-1">
                Selected {lovedIds.length} of 3 (optional — we will seed your first mix immediately).
              </p>
            </div>

            {loadingMix ? (
              <Skeleton className="h-44 w-full" />
            ) : mixSongs.length === 0 ? (
              <Card className="p-4 text-xs text-zinc-400">
                No preview tracks loaded — tap Finish below to build your first mood queue.
              </Card>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {mixSongs.map((s) => {
                  const chosen = lovedIds.includes(s.song_id);
                  return (
                    <button
                      key={s.song_id}
                      type="button"
                      aria-pressed={chosen}
                      onClick={() =>
                        setLovedIds((prev) =>
                          prev.includes(s.song_id)
                            ? prev.filter((id) => id !== s.song_id)
                            : prev.length < 5
                              ? [...prev, s.song_id]
                              : prev
                        )
                      }
                      className={`flex items-center gap-3 rounded-2xl border p-3 text-start transition ${
                        chosen
                          ? 'border-teal-400 bg-teal-500/15 text-white'
                          : 'border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:border-zinc-600'
                      }`}
                    >
                      <div className="w-10 h-10 rounded-xl bg-zinc-800 flex items-center justify-center shrink-0">
                        {chosen ? <Heart className="w-4 h-4 text-teal-400 fill-current" /> : <Music2 className="w-4 h-4 text-zinc-500" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold truncate" dir="auto">{s.title}</p>
                        <p className="text-[11px] text-zinc-400 truncate" dir="auto">{s.artist || s.artist_name}</p>
                      </div>
                      {chosen && <Check className="w-4 h-4 text-teal-400 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {step > 0 && (
          <div className="flex items-center justify-between pt-4 border-t border-zinc-800">
            <Button variant="secondary" size="sm" disabled={saving} onClick={() => setStep((s) => Math.max(0, s - 1))}>
              <ArrowLeft className="w-4 h-4 rtl-flip" /> {t('onboarding.back')}
            </Button>
            {step < 4 ? (
              <Button size="sm" disabled={saving} onClick={handleNext}>
                {saving ? 'Saving...' : t('onboarding.next')} <ArrowRight className="w-4 h-4 rtl-flip" />
              </Button>
            ) : (
              <Button size="sm" disabled={saving} onClick={finish}>
                <Sparkles className="w-4 h-4" /> {saving ? t('onboarding.saving') : t('onboarding.finish')}
              </Button>
            )}
          </div>
        )}
      </GlassCard>
    </div>
  );
};
