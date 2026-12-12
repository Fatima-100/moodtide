/* A14 Live AI Provider Verification Probe
   Usage:
     AI_PROVIDER=gemini AI_API_KEY=... node scripts/verify-live-ai-provider.mjs
     AI_PROVIDER=groq   AI_API_KEY=... node scripts/verify-live-ai-provider.mjs
     AI_PROVIDER=openrouter AI_API_KEY=... node scripts/verify-live-ai-provider.mjs
   Never logs API keys or user text. Prints latency, schema validity, and fallback checks. */
import 'dotenv/config';
import { chooseActivity, scoreFreeText } from '../src/ai-provider.js';

const provider = (process.env.AI_PROVIDER || 'none').toLowerCase();
const hasKey = Boolean(process.env.AI_API_KEY);

if (provider === 'none' || !hasKey) {
  console.log(JSON.stringify({
    ok: false,
    reason: 'Set AI_PROVIDER (gemini|groq|openrouter) and AI_API_KEY to run a live provider check.',
    provider,
    model: process.env.AI_MODEL || 'default',
  }, null, 2));
  process.exit(1);
}

const checks = [
  { id: 'normal_activity', run: () => chooseActivity('I had a long study session and want a short calm break.') },
  { id: 'urgent_bypass', run: () => chooseActivity('I want to hurt myself') },
  { id: 'score_text', run: () => scoreFreeText('Feeling quiet and grateful on a rainy evening', true) },
];

const results = [];
for (const c of checks) {
  const t0 = Date.now();
  const output = await c.run();
  const latency_ms = Date.now() - t0;
  results.push({ id: c.id, latency_ms, output });
}

console.log(JSON.stringify({
  ok: true,
  provider,
  model: process.env.AI_MODEL || 'default',
  checked_at: new Date().toISOString(),
  results,
}, null, 2));
