// Lightweight, zero-dependency fuzzy + phonetic spelling matcher for song/artist search.
// Handles typos ("atf aslm", "excusess", "ap dhilon", "kesrya") and Roman Urdu/Punjabi spelling variants.

/** Normalize text: lowercase, strip diacritics/punctuation, collapse repeated letters (raah -> rah, dhillon -> dhilon). */
export function normalizePhonetic(str) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF\s]/g, ' ')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Bounded Levenshtein edit distance between two short strings. */
export function editDistance(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

/** Similarity in [0, 1] between two normalized tokens. */
export function tokenSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (b.startsWith(a) && a.length >= 3) return 0.92;
  if (b.includes(a) && a.length >= 4) return 0.86;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen <= 2) return 0;
  // Quick length-diff pruning
  if (Math.abs(a.length - b.length) > Math.ceil(maxLen * 0.45)) return 0;
  const dist = editDistance(a, b);
  return Math.max(0, 1 - dist / maxLen);
}

/**
 * Computes a fuzzy match score in [0, 1] for `rawQuery` against a song's title and artist.
 * Returns 0 when below the typo-tolerance threshold.
 */
export function fuzzySongScore(rawQuery, title, artist = '') {
  const qNorm = normalizePhonetic(rawQuery);
  if (qNorm.length < 2) return 0;
  const tNorm = normalizePhonetic(title);
  const aNorm = normalizePhonetic(artist);
  const fullNorm = `${tNorm} ${aNorm}`.trim();

  if (tNorm === qNorm || aNorm === qNorm) return 1.0;
  if (tNorm.includes(qNorm) || aNorm.includes(qNorm)) return 0.94;

  // Whole-phrase edit similarity for single/short queries (e.g. "excusess" vs "excuses")
  const phraseSim = Math.max(tokenSimilarity(qNorm, tNorm), tokenSimilarity(qNorm, aNorm));

  const qTokens = qNorm.split(' ').filter((t) => t.length >= 2);
  const cTokens = fullNorm.split(' ').filter((t) => t.length >= 2);
  if (qTokens.length === 0 || cTokens.length === 0) return phraseSim >= 0.68 ? phraseSim : 0;

  let sum = 0;
  let strongMatches = 0;
  for (const qt of qTokens) {
    let best = 0;
    for (const ct of cTokens) {
      const s = tokenSimilarity(qt, ct);
      if (s > best) best = s;
      if (best === 1) break;
    }
    if (best >= 0.65) strongMatches++;
    sum += best;
  }

  const avg = sum / qTokens.length;
  const coverage = strongMatches / qTokens.length;
  const tokenScore = coverage >= 0.5 && avg >= 0.64 ? avg * 0.85 + coverage * 0.15 : 0;
  const finalScore = Math.max(phraseSim >= 0.68 ? phraseSim : 0, tokenScore);
  return finalScore >= 0.66 ? Number(finalScore.toFixed(4)) : 0;
}
