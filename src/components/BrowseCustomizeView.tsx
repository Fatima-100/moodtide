// Dedicated "Customize Selection" view inside Browse:
// Shows 3 top-level options (Category, Old / New, Singer).
// Opening any option displays visual cards with rich category/era/singer artwork.
// Selecting one updates the main Browse page with a dedicated Selection Box + 50%/50% similar-vibe habit feed.
import React, { useMemo, useState } from 'react';
import { ArrowLeft, Calendar, Check, Disc3, Mic2, Search, Sparkles, Tag } from 'lucide-react';

export interface BrowseSelection {
  genreId: string | null;
  genreName: string | null;
  artistId: string | null;
  artistName: string | null;
  era: 'all' | 'new' | 'old';
  imageUrl?: string | null;
  gradient?: string;
}

interface CustomizeProps {
  selection: BrowseSelection;
  genres: Array<{ genre_id: string; name: string }>;
  artists: Array<{ artist_id: string; name: string; song_count?: number; cover_url?: string | null }>;
  onApply: (next: BrowseSelection) => void;
  onBack: () => void;
}

type OptionSection = 'category' | 'era' | 'singer';

// Category-specific thematic artwork matched by genre keywords (never random!)
const CATEGORY_RULES: Array<{ match: RegExp; gradient: string; subtitle: string; image: string }> = [
  {
    match: /ghazal/i,
    gradient: 'from-rose-500/75 via-amber-600/45 to-slate-950',
    subtitle: 'Poetic melodies & classical warmth',
    image: 'https://images.unsplash.com/photo-1520523839897-bd0b52f945a0?auto=format&fit=crop&w=640&q=75', // warm piano & candlelight mood
  },
  {
    match: /qawwali|sufi/i,
    gradient: 'from-amber-500/75 via-orange-600/50 to-slate-950',
    subtitle: 'Soulful spiritual rhythm & devotion',
    image: 'https://images.unsplash.com/photo-1507838153414-b4b713384a76?auto=format&fit=crop&w=640&q=75', // warm acoustic/percussion stage
  },
  {
    match: /coke studio|unplugged/i,
    gradient: 'from-red-500/75 via-rose-600/45 to-slate-950',
    subtitle: 'Live studio fusion & rich vocals',
    image: 'https://images.unsplash.com/photo-1598488035139-bdbb2231ce04?auto=format&fit=crop&w=640&q=75', // recording studio console & mics
  },
  {
    match: /lo-?fi|chillhop|chill|ambient|downtempo/i,
    gradient: 'from-indigo-500/75 via-sky-600/45 to-slate-950',
    subtitle: 'Late-night focus, rain & vinyl calm',
    image: 'https://images.unsplash.com/photo-1518609878373-06d740f60d8b?auto=format&fit=crop&w=640&q=75', // cozy headphones / late-night vibe
  },
  {
    match: /acoustic|indie folk|folk/i,
    gradient: 'from-teal-500/75 via-emerald-600/45 to-slate-950',
    subtitle: 'Warm guitars & organic storytelling',
    image: 'https://images.unsplash.com/photo-1510915361894-db8b60106cb1?auto=format&fit=crop&w=640&q=75', // acoustic guitar close-up
  },
  {
    match: /punjabi/i,
    gradient: 'from-yellow-500/75 via-amber-500/50 to-slate-950',
    subtitle: 'High-energy beats & vibrant hooks',
    image: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?auto=format&fit=crop&w=640&q=75', // vibrant concert lights
  },
  {
    match: /hip-?hop|rap|trap/i,
    gradient: 'from-violet-500/75 via-fuchsia-600/45 to-slate-950',
    subtitle: 'Sharp bars, basslines & rhythm',
    image: 'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?auto=format&fit=crop&w=640&q=75', // moody hip-hop mic/stage
  },
  {
    match: /electronic|edm|house|techno|synth|dance/i,
    gradient: 'from-cyan-500/75 via-blue-600/50 to-slate-950',
    subtitle: 'Neon synths & driving pulses',
    image: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?auto=format&fit=crop&w=640&q=75', // DJ decks & neon lights
  },
  {
    match: /rock|metal|alternative|punk/i,
    gradient: 'from-red-600/75 via-orange-700/50 to-slate-950',
    subtitle: 'Electric guitars & raw energy',
    image: 'https://images.unsplash.com/photo-1498038432885-c6f3f1b912ee?auto=format&fit=crop&w=640&q=75', // electric guitar live rock
  },
  {
    match: /jazz|blues|soul|r&b/i,
    gradient: 'from-amber-600/75 via-purple-700/45 to-slate-950',
    subtitle: 'Velvet grooves & brass warmth',
    image: 'https://images.unsplash.com/photo-1511192336575-5a79af67a629?auto=format&fit=crop&w=640&q=75', // saxophone jazz club
  },
  {
    match: /classical|instrumental|piano/i,
    gradient: 'from-slate-500/75 via-amber-500/40 to-slate-950',
    subtitle: 'Orchestral grace & deep focus',
    image: 'https://images.unsplash.com/photo-1507838153414-b4b713384a76?auto=format&fit=crop&w=640&q=75', // strings / classical instruments
  },
  {
    match: /bollywood|hindi/i,
    gradient: 'from-pink-500/75 via-purple-600/45 to-slate-950',
    subtitle: 'Cinematic romance & timeless hits',
    image: 'https://images.unsplash.com/photo-1485579149621-3123dd979885?auto=format&fit=crop&w=640&q=75', // golden stage mic
  },
  {
    match: /k-?pop|j-?pop|anime/i,
    gradient: 'from-fuchsia-500/75 via-sky-500/45 to-slate-950',
    subtitle: 'Bright hooks & polished choreography',
    image: 'https://images.unsplash.com/photo-1501386761578-eac5c94b800a?auto=format&fit=crop&w=640&q=75', // colorful stadium concert
  },
  {
    match: /urdu|pakistani/i,
    gradient: 'from-emerald-500/75 via-sky-600/45 to-slate-950',
    subtitle: 'Modern Pakistani vocals & indie',
    image: 'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f?auto=format&fit=crop&w=640&q=75', // expressive live vocalist
  },
  {
    match: /dream pop|pop|indie/i,
    gradient: 'from-sky-500/75 via-indigo-500/45 to-slate-950',
    subtitle: 'Catchy melodies & airy synths',
    image: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?auto=format&fit=crop&w=640&q=75', // vocal microphone studio
  },
];

function visualForCategory(name: string, _idx: number) {
  const hit = CATEGORY_RULES.find((r) => r.match.test(name));
  return hit || {
    gradient: 'from-teal-500/70 via-sky-600/45 to-slate-950',
    subtitle: `${name} essentials & fresh picks`,
    image: 'https://images.unsplash.com/photo-1511379938547-c1f69419868d?auto=format&fit=crop&w=640&q=75',
  };
}

const ERA_CARDS: Array<{
  id: 'new' | 'old' | 'all';
  title: string;
  subtitle: string;
  badge: string;
  gradient: string;
  image: string;
}> = [
  {
    id: 'new',
    title: 'New Releases',
    subtitle: 'Fresh songs released from 2020 onward, paired with 50% similar-vibe picks.',
    badge: '2020 – Present',
    gradient: 'from-emerald-500/80 via-sky-500/50 to-slate-900',
    image: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?auto=format&fit=crop&w=640&q=70',
  },
  {
    id: 'old',
    title: 'Old & Classic Era',
    subtitle: 'Timeless classics & nostalgic favourites (2018 & earlier), mixed 50/50 with similar warm vibes.',
    badge: 'Classics & Nostalgia',
    gradient: 'from-amber-600/80 via-rose-600/50 to-slate-900',
    image: 'https://images.unsplash.com/photo-1461360228754-6e81c478b882?auto=format&fit=crop&w=640&q=70',
  },
  {
    id: 'all',
    title: 'All Eras Blend',
    subtitle: 'A natural mix of new releases and timeless classics tuned to your listening habits.',
    badge: 'Every Year',
    gradient: 'from-indigo-500/75 via-teal-500/45 to-slate-900',
    image: 'https://images.unsplash.com/photo-1487180144351-b8472da7d491?auto=format&fit=crop&w=640&q=70',
  },
];

export const BrowseCustomizeView: React.FC<CustomizeProps> = ({
  selection,
  genres,
  artists,
  onApply,
  onBack,
}) => {
  const [activeOption, setActiveOption] = useState<OptionSection>('category');
  const [draft, setDraft] = useState<BrowseSelection>(selection);
  const [singerQuery, setSingerQuery] = useState('');

  const filteredArtists = useMemo(() => {
    const q = singerQuery.trim().toLowerCase();
    if (!q) return artists.slice(0, 32);
    return artists.filter((a) => a.name.toLowerCase().includes(q)).slice(0, 32);
  }, [artists, singerQuery]);

  const selectCategoryAndApply = (g: { genre_id: string; name: string }, visual: { image: string; gradient: string }) => {
    const next: BrowseSelection = {
      ...draft,
      genreId: draft.genreId === g.genre_id ? null : g.genre_id,
      genreName: draft.genreId === g.genre_id ? null : g.name,
      imageUrl: visual.image,
      gradient: visual.gradient,
    };
    setDraft(next);
    onApply(next);
  };

  const selectEraAndApply = (eraCard: (typeof ERA_CARDS)[number]) => {
    const next: BrowseSelection = {
      ...draft,
      era: eraCard.id,
      imageUrl: eraCard.image,
      gradient: eraCard.gradient,
    };
    setDraft(next);
    onApply(next);
  };

  const selectSingerAndApply = (a: { artist_id: string; name: string }, visual: { image: string; gradient: string }) => {
    const next: BrowseSelection = {
      ...draft,
      artistId: draft.artistId === a.artist_id ? null : a.artist_id,
      artistName: draft.artistId === a.artist_id ? null : a.name,
      imageUrl: visual.image,
      gradient: visual.gradient,
    };
    setDraft(next);
    onApply(next);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 pb-28 space-y-6">
      {/* Top Bar */}
      <div className="lg-shell rounded-[26px] p-4 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="lg-icon-btn w-10 h-10 rounded-full flex items-center justify-center text-white shrink-0"
              aria-label="Back to Browse"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                Customize Your Browsing
              </h1>
              <p className="text-xs sm:text-sm text-slate-300 mt-0.5">
                Pick a Category, Old / New era, or Singer — your Browse feed adapts with <strong>50% your selection &amp; habits</strong> + <strong>50% similar-vibe discovery</strong>.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onApply(draft)}
            className="lg-pill-green inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full text-xs font-bold transition"
          >
            <Sparkles className="w-3.5 h-3.5" /> Apply to Browse
          </button>
        </div>

        {/* The 3 Main Selection Options: Category | Old / New | Singer */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <button
            type="button"
            onClick={() => setActiveOption('category')}
            className={`text-start rounded-2xl p-4 border transition flex items-center gap-3.5 ${
              activeOption === 'category'
                ? 'lg-pill-white border-white shadow-lg'
                : 'lg-card'
            }`}
          >
            <div className="w-11 h-11 rounded-2xl bg-amber-500/20 border border-amber-400/35 flex items-center justify-center text-amber-400 shrink-0">
              <Tag className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-extrabold">Category</p>
              <p className="text-[11px] opacity-80 truncate">
                {draft.genreName || 'Ghazal, Qawwali, Pop, Lo-Fi...'}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveOption('era')}
            className={`text-start rounded-2xl p-4 border transition flex items-center gap-3.5 ${
              activeOption === 'era'
                ? 'lg-pill-white border-white shadow-lg'
                : 'lg-card'
            }`}
          >
            <div className="w-11 h-11 rounded-2xl bg-sky-500/20 border border-sky-400/35 flex items-center justify-center text-sky-400 shrink-0">
              <Calendar className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-extrabold">Old / New</p>
              <p className="text-[11px] opacity-80 truncate">
                {draft.era === 'new' ? 'New Releases (2020+)' : draft.era === 'old' ? 'Old & Classic Era' : 'Pick release era'}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveOption('singer')}
            className={`text-start rounded-2xl p-4 border transition flex items-center gap-3.5 ${
              activeOption === 'singer'
                ? 'lg-pill-white border-white shadow-lg'
                : 'lg-card'
            }`}
          >
            <div className="w-11 h-11 rounded-2xl bg-emerald-500/20 border border-emerald-400/35 flex items-center justify-center text-emerald-400 shrink-0">
              <Mic2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-extrabold">Singer</p>
              <p className="text-[11px] opacity-80 truncate">
                {draft.artistName || 'Choose your favourite voice'}
              </p>
            </div>
          </button>
        </div>
      </div>

      {/* PANEL 1: CATEGORY VISUAL GRID WITH SIMILAR IMAGES */}
      {activeOption === 'category' && (
        <section className="lg-shell rounded-[26px] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-white">Choose a Category</h2>
              <p className="text-xs text-slate-300">Tap any category card to open it on your main Browse page.</p>
            </div>
            {draft.genreId && (
              <button
                type="button"
                onClick={() => setDraft((d) => ({ ...d, genreId: null, genreName: null }))}
                className="text-xs font-semibold text-rose-300 hover:underline"
              >
                Clear category
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {genres.map((g, idx) => {
              const vis = visualForCategory(g.name, idx);
              const selected = draft.genreId === g.genre_id;
              return (
                <button
                  key={g.genre_id}
                  type="button"
                  onClick={() => selectCategoryAndApply(g, vis)}
                  className={`group relative h-36 sm:h-40 rounded-3xl overflow-hidden text-start border transition active:scale-[0.98] ${
                    selected ? 'border-emerald-400 ring-2 ring-emerald-400/60 shadow-xl' : 'border-white/15 hover:border-white/35'
                  }`}
                >
                  <img
                    src={vis.image}
                    alt=""
                    loading="lazy"
                    className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                  />
                  <div className={`absolute inset-0 bg-gradient-to-t ${vis.gradient}`} />
                  <div className="relative z-10 h-full p-4 flex flex-col justify-between">
                    <div className="flex justify-end">
                      {selected && (
                        <span className="w-6 h-6 rounded-full bg-emerald-400 text-slate-950 flex items-center justify-center shadow">
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </div>
                    <div>
                      <p className="text-sm sm:text-base font-extrabold text-white drop-shadow">{g.name}</p>
                      <p className="text-[11px] text-white/85 drop-shadow">{vis.subtitle}</p>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* PANEL 2: OLD / NEW ERA VISUAL CARDS */}
      {activeOption === 'era' && (
        <section className="lg-shell rounded-[26px] p-5 space-y-4">
          <div>
            <h2 className="text-lg font-bold text-white">Choose Release Era (Old / New)</h2>
            <p className="text-xs text-slate-300">Filter by release year while keeping 50% similar-vibe discovery.</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {ERA_CARDS.map((card) => {
              const selected = draft.era === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => selectEraAndApply(card)}
                  className={`group relative h-48 rounded-3xl overflow-hidden text-start border transition active:scale-[0.98] ${
                    selected ? 'border-emerald-400 ring-2 ring-emerald-400/60 shadow-xl' : 'border-white/15 hover:border-white/35'
                  }`}
                >
                  <img
                    src={card.image}
                    alt=""
                    loading="lazy"
                    className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                  />
                  <div className={`absolute inset-0 bg-gradient-to-t ${card.gradient}`} />
                  <div className="relative z-10 h-full p-5 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-black/40 text-white border border-white/20">
                        {card.badge}
                      </span>
                      {selected && (
                        <span className="w-6 h-6 rounded-full bg-emerald-400 text-slate-950 flex items-center justify-center shadow">
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </div>
                    <div>
                      <p className="text-lg font-extrabold text-white drop-shadow">{card.title}</p>
                      <p className="text-xs text-white/90 mt-1 leading-snug drop-shadow">{card.subtitle}</p>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* PANEL 3: SINGER VISUAL GRID */}
      {activeOption === 'singer' && (
        <section className="lg-shell rounded-[26px] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-white">Choose a Singer</h2>
              <p className="text-xs text-slate-300">We will play 50% this singer (and your habits) + 50% similar-vibe artists.</p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={singerQuery}
                onChange={(e) => setSingerQuery(e.target.value)}
                placeholder="Filter singers..."
                className="w-full rounded-full bg-black/30 border border-white/15 ps-9 pe-3 py-1.5 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-sky-300"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
            {filteredArtists.map((a, idx) => {
              const vis = CATEGORY_RULES[idx % CATEGORY_RULES.length];
              const selected = draft.artistId === a.artist_id;
              return (
                <button
                  key={a.artist_id}
                  type="button"
                  onClick={() => selectSingerAndApply(a, vis)}
                  className={`group relative h-32 rounded-3xl overflow-hidden text-start border transition active:scale-[0.98] ${
                    selected ? 'border-emerald-400 ring-2 ring-emerald-400/60 shadow-xl' : 'border-white/15 hover:border-white/35'
                  }`}
                >
                  <img
                    src={vis.image}
                    alt=""
                    loading="lazy"
                    className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                  />
                  <div className={`absolute inset-0 bg-gradient-to-t ${vis.gradient}`} />
                  <div className="relative z-10 h-full p-4 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                      <Disc3 className="w-4 h-4 text-white/80" />
                      {selected && (
                        <span className="w-6 h-6 rounded-full bg-emerald-400 text-slate-950 flex items-center justify-center shadow">
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </div>
                    <div>
                      <p className="text-sm font-extrabold text-white truncate drop-shadow" dir="auto">{a.name}</p>
                      <p className="text-[11px] text-white/85 drop-shadow">50% singer · 50% similar vibe</p>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
