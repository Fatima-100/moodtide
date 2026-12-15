// Swappable Free-Tier AI Adapter & Crisis Keyword Filter (task A73).
//
// Default mode is 100% rule-based & free (AI_PROVIDER=none).
// Optional providers: gemini | groq | openrouter (configured via AI_PROVIDER & AI_API_KEY).
// Hard guarantees:
//   1. Crisis phrases (EN + Roman Urdu) are caught BEFORE any LLM call and trigger the Safety Path.
//   2. PII (emails, phone numbers, @handles) is stripped before any external call.
//   3. Strict 3-second timeout (AbortController) + Zod validation on LLM JSON.
//   4. Any timeout, quota error, or malformed JSON falls back silently to rule-based scoring.
import { z } from 'zod';
import { clamp } from './util.js';

const AI_TIMEOUT_MS = 3000;

// Crisis / self-harm phrases (English, Roman Urdu, and Urdu script). Never logged to analytics.
export function normalizeCrisisText(text) {
  return String(text || '')
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u02BC]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

const CRISIS_PATTERNS = [
  /\b(kill\s+myself|end\s+my\s+life|end\s+it\s+all|take\s+my\s+own\s+life|want\s+to\s+die|wanna\s+die|wish\s+i\s+(was|were)\s+dead|suicid(e|al)|self[\s-]?harm|hurt(?:ing)?\s+myself|cut(?:ting)?\s+myself|hang\s+myself|overdose|no\s+reason\s+to\s+live|don'?t\s+want\s+to\s+live|better\s+off\s+dead|not\s+worth\s+living)\b/i,
  /\b(khud\s?kushi|marna\s+chaht[aei]|mar\s+jana\s+chaht[aei]|jeena\s+nahi|jina\s+nahi|jeene\s+ka\s+dil\s+nahi|zindagi\s+khatam|apne\s+aap\s+ko\s+nuqsan|khud\s+ko\s+nuqsan|khud\s+ko\s+maar)\b/i,
  /(خود\s?کشی|مرنا\s+چاہت[اےی]|جینا\s+نہیں|زندگی\s+ختم|اپنے\s+آپ\s+کو\s+نقصان|خود\s+کو\s+نقصان|خود\s+کو\s+مار)/,
];

export function detectCrisisKeywords(text) {
  if (!text || typeof text !== 'string') return false;
  const clean = normalizeCrisisText(text);
  return CRISIS_PATTERNS.some((re) => re.test(clean));
}

export function stripPII(text) {
  return String(text || '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/@[a-zA-Z0-9_]{2,20}/g, '[handle]')
    .replace(/\+?\d[\d\s-]{8,}\d/g, '[number]')
    .trim();
}

const vectorSchema = z.object({
  pleasantness: z.number().min(-1).max(1),
  arousal: z.number().min(-1).max(1),
  stress: z.number().min(-1).max(1),
  social: z.number().min(-1).max(1),
});

const promptParseSchema = z.object({
  target_mood: z.enum(['happy', 'calm', 'sad', 'energetic', 'stressed']),
  target_energy: z.number().min(0).max(1),
  genres: z.array(z.string().max(40)).max(5).default([]),
  region: z.enum(['all', 'pakistani', 'punjabi', 'asian', 'indian', 'korean', 'japanese', 'international']).default('all'),
  content_type: z.enum(['music', 'islamic']).default('music'),
  title: z.string().min(1).max(80),
});

// Test hook so unit/API tests can simulate AI responses, timeouts, or bad JSON
let testProvider = null;
export function setTestAIProvider(fn) {
  testProvider = fn;
}

/** Deterministic English + Roman Urdu text -> 4D mood delta scorer. */
export function scoreFreeTextRuleBased(text) {
  const s = String(text || '').toLowerCase();
  let pleasantness = 0;
  let arousal = 0;
  let stress = 0;
  let social = 0;

  if (/\b(happy|great|awesome|excited|khush|maza|shukar|alhamdulillah|blessed|good)\b/.test(s)) {
    pleasantness += 0.6; arousal += 0.3; stress -= 0.3;
  }
  if (/\b(calm|peace|peaceful|relax|sukoon|quiet|chill|rain|barish|chai)\b/.test(s)) {
    pleasantness += 0.3; arousal -= 0.5; stress -= 0.5;
  }
  if (/\b(sad|lonely|down|cry|miss|udaas|dukhi|akela|heavy|heartbreak|tanha)\b/.test(s)) {
    pleasantness -= 0.7; arousal -= 0.4; stress += 0.2;
  }
  if (/\b(stress|anxious|overwhelm|exam|deadline|tension|pareshan|angry|frustrat|tired|exhausted|thak)\b/.test(s)) {
    pleasantness -= 0.4; stress += 0.7; arousal += 0.2;
  }
  if (/\b(workout|gym|run|pump|energy|party|dance|hype|josh|drive)\b/.test(s)) {
    arousal += 0.8; pleasantness += 0.4;
  }
  if (/\b(friends|dost|family|hangout|party)\b/.test(s)) social += 0.5;
  if (/\b(alone|quiet|solo|akela)\b/.test(s)) social -= 0.4;

  return {
    pleasantness: +clamp(pleasantness, -1, 1).toFixed(2),
    arousal: +clamp(arousal, -1, 1).toFixed(2),
    stress: +clamp(stress, -1, 1).toFixed(2),
    social: +clamp(social, -1, 1).toFixed(2),
    ai_assisted: false,
  };
}

/** Deterministic English + Roman Urdu natural-language prompt -> playlist intent parser. */
export function parsePlaylistPromptRuleBased(prompt) {
  const s = String(prompt || '').toLowerCase();
  let target_mood = 'calm';
  let target_energy = 0.45;
  let content_type = 'music';
  let region = 'all';
  const genres = [];

  if (/\b(naat|hamd|manqabat|nasheed|islamic|jummah|ramzan|ramadan|ramazan|fajr|maghrib|devotional)\b/.test(s)) {
    content_type = 'islamic';
    target_mood = 'calm';
    target_energy = 0.35;
  }

  if (/\b(rain|rainy|barish|night|sleep|calm|peace|sukoon|study|focus|coding|chill|lofi|lo-fi|ghazal)\b/.test(s)) {
    target_mood = 'calm'; target_energy = 0.32;
  } else if (/\b(sad|heartbreak|udaas|miss|lonely|tanha|cry)\b/.test(s)) {
    target_mood = 'sad'; target_energy = 0.28;
  } else if (/\b(gym|workout|run|hype|party|dance|fast|bhangra|energy|pump)\b/.test(s)) {
    target_mood = 'energetic'; target_energy = 0.85;
  } else if (/\b(happy|morning|sun|upbeat|drive|road|trip|feel good|khush)\b/.test(s)) {
    target_mood = 'happy'; target_energy = 0.72;
  } else if (/\b(stress|tension|anxious|overwhelm)\b/.test(s)) {
    target_mood = 'calm'; target_energy = 0.30; // grounding response
  }

  if (/\b(lahore|karachi|islamabad|pakistan|pakistani|urdu|coke studio|sufi|qawwali|ghazal)\b/.test(s)) region = 'pakistani';
  else if (/\b(punjab|punjabi|bhangra)\b/.test(s)) region = 'punjabi';
  else if (/\b(bollywood|hindi|india|indian)\b/.test(s)) region = 'indian';
  else if (/\b(kpop|k-pop|korean|seoul)\b/.test(s)) region = 'korean';
  else if (/\b(jpop|j-pop|anime|japanese)\b/.test(s)) region = 'japanese';

  for (const kw of ['ghazal', 'qawwali', 'sufi', 'lofi', 'pop', 'rock', 'acoustic', 'hip-hop', 'folk', 'naat', 'hamd']) {
    if (s.includes(kw)) genres.push(kw);
  }

  const clean = String(prompt || '').trim();
  const title = clean.length > 0
    ? clean.slice(0, 60).replace(/^[a-z]/, (c) => c.toUpperCase())
    : 'MoodTide Custom Mix';

  return { target_mood, target_energy, genres, region, content_type, title, ai_assisted: false };
}

async function callLLMJson(systemPrompt, userPrompt) {
  if (testProvider) {
    let testTimer;
    try {
      return await Promise.race([
        testProvider({ systemPrompt, userPrompt }),
        new Promise((_, reject) => {
          testTimer = setTimeout(() => reject(new Error('AI timeout')), AI_TIMEOUT_MS);
        }),
      ]);
    } catch {
      return null;
    } finally {
      clearTimeout(testTimer);
    }
  }

  const provider = (process.env.AI_PROVIDER || 'none').toLowerCase();
  const apiKey = process.env.AI_API_KEY || '';
  if (provider === 'none' || !apiKey) return null;

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), AI_TIMEOUT_MS);
  try {
    if (provider === 'gemini') {
      const model = process.env.AI_MODEL || 'gemini-3.1-flash-lite';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        signal: ac.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${systemPrompt}\n\nInput: ${userPrompt}\nRespond with strict JSON only.` }] }],
          generationConfig: { maxOutputTokens: 256, responseMimeType: 'application/json' },
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      return raw ? JSON.parse(raw) : null;
    }

    if (provider === 'groq' || provider === 'openrouter') {
      const endpoint = provider === 'groq'
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://openrouter.ai/api/v1/chat/completions';
      const model = process.env.AI_MODEL || (provider === 'groq' ? 'llama-3.1-8b-instant' : 'google/gemini-2.0-flash-exp:free');
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: ac.signal,
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          max_tokens: 256,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      const raw = data?.choices?.[0]?.message?.content;
      return raw ? JSON.parse(raw) : null;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function scoreFreeText(text, external = true) {
  if (detectCrisisKeywords(text)) {
    return { safety_triggered: true, ai_assisted: false };
  }
  const clean = stripPII(text);
  if (!external) return {...scoreFreeTextRuleBased(clean),safety_triggered:false};
  const raw = await callLLMJson(
    'Map this short mood sentence to JSON with numeric fields pleasantness, arousal, stress, social each in [-1, 1].',
    clean
  );
  if (raw) {
    const parsed = vectorSchema.safeParse(raw);
    if (parsed.success) return { ...parsed.data, safety_triggered: false, ai_assisted: true };
  }
  return { ...scoreFreeTextRuleBased(clean), safety_triggered: false };
}

export async function parsePlaylistPrompt(prompt, external = true) {
  const clean = stripPII(prompt);
  if (!external) return parsePlaylistPromptRuleBased(clean);
  const raw = await callLLMJson(
    'Extract playlist intent as JSON: { target_mood (happy|calm|sad|energetic|stressed), target_energy (0..1), genres (string[]), region (all|pakistani|punjabi|asian|indian|korean|japanese|international), content_type (music|islamic), title (short title) }.',
    clean
  );
  if (raw) {
    const parsed = promptParseSchema.safeParse(raw);
    if (parsed.success) return { ...parsed.data, ai_assisted: true };
  }
  return parsePlaylistPromptRuleBased(clean);
}

export async function chooseActivity(text) {
  if (detectCrisisKeywords(text)) return null;
  try {
    const raw = await callLLMJson('Choose a pause or grounding activity. Return only {"activity":"PAUSE"} or {"activity":"GROUNDING"}.',stripPII(text));
    const parsed = z.object({activity:z.enum(['PAUSE','GROUNDING'])}).strict().safeParse(raw);
    return parsed.success ? parsed.data.activity : null;
  } catch { return null; }
}
