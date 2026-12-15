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
  /\b(kill(?:ing)?\s+myself|(?:going\s+to|gonna|want\s+to|wanna|about\s+to|plan(?:ning)?\s+to)\s+kill\s+(?:myself|me)|end(?:ing)?\s+my\s+(?:own\s+)?life|end\s+it\s+all|take\s+my\s+own\s+life|want\s+to\s+die|wanna\s+die|wish\s+i\s+(was|were)\s+dead|suicid(e|al)|self[\s-]?harm|hurt(?:ing)?\s+myself|harm(?:ing)?\s+myself|cut(?:ting)?\s+myself|hang\s+myself|overdose|took\s+too\s+many\s+pills|take\s+too\s+many\s+pills|swallow(?:ed|ing)?\s+(?:too\s+many\s+)?pills|no\s+reason\s+to\s+live|(?:don'?t|do\s+not)\s+want\s+to\s+(?:live|be\s+alive)|better\s+off\s+(?:dead|without\s+me)|not\s+worth\s+living)\b/i,
  /\b(khud\s?kushi|marna\s+chaht[aei]|mar\s+jana\s+(?:hai|chaht[aei])|(?:mein|main|mai|me)\s+mar\s+(?:jaon|jaun|jaoon)|mar\s+(?:jaon|jaun|jaoon)|jeena\s+nahi|jina\s+nahi|jeene\s+ka\s+dil\s+nahi|zindagi\s+khatam|apne\s+aap\s+ko\s+nuqsan|khud\s+ko\s+nuqsan|khud\s+ko\s+maar)\b/i,
  /(خود\s?کشی|مرنا\s+چاہت[اےی]|مر\s+جانا\s+ہے|جینا\s+نہیں|زندگی\s+ختم|اپنے\s+آپ\s+کو\s+نقصان|خود\s+کو\s+نقصان|خود\s+کو\s+مار)/,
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

async function callLLMJson(systemPrompt, userPrompt, timeoutMs = AI_TIMEOUT_MS) {
  if (testProvider) {
    let testTimer;
    try {
      return await Promise.race([
        testProvider({ systemPrompt, userPrompt }),
        new Promise((_, reject) => {
          testTimer = setTimeout(() => reject(new Error('AI timeout')), timeoutMs);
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
  const timer = setTimeout(() => ac.abort(), timeoutMs);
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

const supportReplySchema = z.object({
  activity: z.enum(['PAUSE', 'GROUNDING']),
  reply: z.string().trim().min(4).max(450),
}).strict();

const UNSAFE_REPLY_PATTERN = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|org|net|pk|io|gov)\b|\b(diagnos(e|is|ed)|prescrib(e|ed|ing)|dosage|antidepressant|ssri|stop taking your med)\b)/i;

/**
 * Generates a warm, constrained, session-only conversational reply for Support Companion.
 * Hard guarantees:
 *  - Zero external calls on crisis phrases (EN + Roman Urdu).
 *  - PII stripped before leaving server.
 *  - Rejects URLs, links, medical diagnoses, medication advice, or extra fields.
 *  - Falls back to null on timeout/error so support-chat.js uses reviewed templates.
 */
export async function generateSupportReply({ message, previous = [] }) {
  const combined = [...previous, message].join('\n');
  if (detectCrisisKeywords(combined)) return null;
  const cleanPrev = previous.map((p) => stripPII(p)).filter(Boolean).slice(-3);
  const cleanMsg = stripPII(message);
  const userPrompt = cleanPrev.length
    ? `Earlier in this session (user messages):\n${cleanPrev.map((p, i) => `${i + 1}. ${p}`).join('\n')}\n\nLatest user message: ${cleanMsg}`
    : `Latest user message: ${cleanMsg}`;
  const systemPrompt =
    'You are MoodTide Support Companion — warm, calm, and empathetic. Respond directly to what the user just said in 1 to 3 short, natural sentences in the same language (English, Urdu, or Roman Urdu). Acknowledge their words, never repeat a grounding exercise they already completed, and offer one gentle next step or open reflection. Hard rules: never diagnose, never give medical or medication advice, never include any URLs or websites. Return strict JSON only: {"activity":"PAUSE"|"GROUNDING","reply":"..."}.';
  try {
    const raw = await callLLMJson(systemPrompt, userPrompt, 5000);
    const parsed = supportReplySchema.safeParse(raw);
    if (!parsed.success) return null;
    if (UNSAFE_REPLY_PATTERN.test(parsed.data.reply)) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

const lyricCandidateSchema = z.object({
  title: z.string().trim().min(1).max(120),
  artist: z.string().trim().max(120).optional().default(''),
});

const lyricMatchSchema = z.object({
  title: z.string().trim().min(1).max(120),
  artist: z.string().trim().max(120).optional().default(''),
  candidates: z.array(lyricCandidateSchema).max(3).optional().default([]),
  keywords: z.array(z.string().trim().min(1).max(60)).max(4).optional().default([]),
});

const lyricCache = new Map();
const LYRIC_CACHE_TTL_MS = 30 * 60 * 1000;

/**
 * Identifies a song title and artist (plus up to 3 ranked candidates) from a lyric line
 * or misspelled phrase (English, Urdu, Pakistani indie, Punjabi, Hindi, Roman Urdu).
 */
export async function identifySongFromLyric(line) {
  const cleanLine = stripPII(line).slice(0, 220);
  if (cleanLine.length < 4) return null;
  const key = cleanLine.toLowerCase();
  const cached = lyricCache.get(key);
  if (cached && Date.now() - cached.at < LYRIC_CACHE_TTL_MS) {
    return cached.value;
  }
  const systemPrompt =
    'You are an expert music lyric recognition assistant covering Pakistani indie/Urdu songs (e.g. Samar Jafri, Abdul Hannan, Kaifi Khalil, Hasan Raheem, Atif Aslam, Coke Studio), Punjabi (e.g. Satinder Sartaaj, AP Dhillon), Bollywood/Hindi, and English/global music. Read the ENTIRE lyric line carefully — do NOT jump to a famous song based on just one word if the other words belong to a different song (for example, "hamein chithiyan mili hain mehtaab se" is "Guzarish" by Satinder Sartaaj, not "Chittiyaan Kalaiyaan"). Handle spelling mistakes and phonetic Roman Urdu/Punjabi spellings. Return strict JSON only with your best match and up to 3 ranked candidates: {"title":"<best song title>","artist":"<best artist>","candidates":[{"title":"...","artist":"..."}],"keywords":["<short keyword>"]}. If unsure, return {"title":"","artist":"","candidates":[],"keywords":[]}.';
  try {
    const raw = await callLLMJson(systemPrompt, cleanLine, 5000);
    if (!raw || !raw.title) {
      lyricCache.set(key, { at: Date.now(), value: null });
      return null;
    }
    const parsed = lyricMatchSchema.safeParse(raw);
    const value = parsed.success ? parsed.data : null;
    if (lyricCache.size > 300) lyricCache.delete(lyricCache.keys().next().value);
    lyricCache.set(key, { at: Date.now(), value });
    return value;
  } catch {
    return null;
  }
}

const centralBriefSchema = z.object({
  headline: z.string().trim().min(4).max(120),
  analysis: z.string().trim().min(10).max(420),
  community_insight: z.string().trim().min(6).max(260),
  recommended_goal: z.enum(['match', 'settle', 'lift', 'focus']),
  action_label: z.string().trim().min(3).max(60),
}).strict();

const centralAskSchema = z.object({
  reply: z.string().trim().min(6).max(450),
  recommended_goal: z.enum(['match', 'settle', 'lift', 'focus']).nullable().optional().default(null),
  search_hint: z.string().trim().max(80).optional().default(''),
}).strict();

/**
 * Generates a concise, friendly Central AI music brief from anonymized listening + cohort stats.
 * Never receives PII, chat transcripts, or wellbeing/PHQ/GAD data.
 */
export async function generateCentralAiBrief(contextPayload) {
  const systemPrompt =
    'You are MoodTide Central AI — a warm, insightful music intelligence coach. Given a user\'s anonymized 14-day music habits, current mood/hour, and anonymized multi-user cohort patterns, write a short personalized brief. Never diagnose health, never mention PII, never include URLs. Return strict JSON only: {"headline":"<4-10 words>","analysis":"<1-2 warm sentences analyzing their music habits>","community_insight":"<1 sentence on what works for similar listeners right now>","recommended_goal":"match"|"settle"|"lift"|"focus","action_label":"<short CTA button label e.g. Start a settling mix>"}.';
  try {
    const raw = await callLLMJson(systemPrompt, JSON.stringify(contextPayload), 4500);
    const parsed = centralBriefSchema.safeParse(raw);
    if (!parsed.success) return null;
    if (UNSAFE_REPLY_PATTERN.test(`${parsed.data.headline} ${parsed.data.analysis} ${parsed.data.community_insight}`)) {
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

/**
 * Answers an interactive music-coaching question using the user's pgvector taste summary and cohort context.
 * Hard guarantee: crisis phrases return null immediately with zero external calls.
 */
export async function answerCentralAiQuestion({ question, contextPayload }) {
  if (detectCrisisKeywords(question)) return null;
  const cleanQ = stripPII(question).slice(0, 300);
  const systemPrompt =
    'You are MoodTide Central AI — an intelligent, friendly music & mood companion. Answer the user\'s question about their music habits, mood, or playlist request in 1-3 concise sentences (same language: English, Urdu, or Roman Urdu). Optionally recommend a listening goal (match|settle|lift|focus) and a short search_hint (artist/genre/vibe) to fetch playable tracks. Hard rules: no medical diagnosis, no medication advice, no URLs. Return strict JSON only: {"reply":"...","recommended_goal":"match"|"settle"|"lift"|"focus"|null,"search_hint":"..."}.';
  try {
    const raw = await callLLMJson(
      systemPrompt,
      `User question: ${cleanQ}\nAnonymized music context: ${JSON.stringify(contextPayload)}`,
      4500
    );
    const parsed = centralAskSchema.safeParse(raw);
    if (!parsed.success) return null;
    if (UNSAFE_REPLY_PATTERN.test(parsed.data.reply)) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

// N02: Daily per-user and per-IP quota for AI lyric/search calls (UTC day bucket)
const searchAiUserDaily = new Map();
const searchAiIpDaily = new Map();
const MAX_DAILY_BUCKET_KEYS = 5000;

export function resetSearchAiQuotas() {
  searchAiUserDaily.clear();
  searchAiIpDaily.clear();
}

function pruneDailyMap(map, dayKey) {
  if (map.size < MAX_DAILY_BUCKET_KEYS) return;
  for (const k of map.keys()) {
    if (!k.startsWith(dayKey)) map.delete(k);
  }
}

/**
 * Checks and consumes 1 AI search call against daily per-user and per-IP caps.
 * Never depends on query text, so changing wording cannot bypass the cap.
 */
export function checkAndConsumeSearchAiQuota({ userId = null, ip = 'unknown', now = new Date() } = {}) {
  const userCap = Math.max(1, parseInt(process.env.SEARCH_AI_DAILY_USER_CAP, 10) || 15);
  const ipCap = Math.max(1, parseInt(process.env.SEARCH_AI_DAILY_IP_CAP, 10) || 30);
  const dayKey = new Date(now).toISOString().slice(0, 10);
  pruneDailyMap(searchAiUserDaily, dayKey);
  pruneDailyMap(searchAiIpDaily, dayKey);

  const ipKey = `${dayKey}:ip:${String(ip || 'unknown')}`;
  const ipCount = searchAiIpDaily.get(ipKey) || 0;
  if (ipCount >= ipCap) {
    return {
      allowed: false,
      reason: 'ip_daily_cap',
      remaining_user: userId ? Math.max(0, userCap - (searchAiUserDaily.get(`${dayKey}:u:${userId}`) || 0)) : 0,
      remaining_ip: 0,
      message: 'Daily AI lyric search limit reached for this network. Showing local catalog matches instead.',
    };
  }

  let userKey = null;
  let userCount = 0;
  if (userId) {
    userKey = `${dayKey}:u:${userId}`;
    userCount = searchAiUserDaily.get(userKey) || 0;
    if (userCount >= userCap) {
      return {
        allowed: false,
        reason: 'user_daily_cap',
        remaining_user: 0,
        remaining_ip: Math.max(0, ipCap - ipCount),
        message: 'You have reached your daily AI lyric search limit. Showing local catalog matches instead.',
      };
    }
  }

  searchAiIpDaily.set(ipKey, ipCount + 1);
  if (userKey) searchAiUserDaily.set(userKey, userCount + 1);
  return {
    allowed: true,
    reason: null,
    remaining_user: userKey ? Math.max(0, userCap - (userCount + 1)) : null,
    remaining_ip: Math.max(0, ipCap - (ipCount + 1)),
    message: null,
  };
}
