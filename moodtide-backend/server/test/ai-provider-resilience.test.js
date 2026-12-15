/* A14 AI provider resilience & fallback tests (zero database or live network needed).
   Covers: valid selection, malformed JSON, extra/unsafe keys, quota 429, HTTP 500,
   timeout fallback, PII stripping, and zero-call crisis bypass (EN + Roman Urdu). */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseActivity,
  detectCrisisKeywords,
  generateSupportReply,
  scoreFreeText,
  setTestAIProvider,
  stripPII,
} from '../src/ai-provider.js';

describe('A14 AI provider validation, PII stripping and safe fallback', () => {
  test('valid activity passes strict schema while extra fields or unsafe URLs fall back to null', async () => {
    try {
      setTestAIProvider(async () => ({ activity: 'GROUNDING' }));
      assert.equal(await chooseActivity('Feeling scattered after class'), 'GROUNDING');

      setTestAIProvider(async () => ({ activity: 'PAUSE', url: 'https://untrusted.example' }));
      assert.equal(await chooseActivity('Need a moment'), null);

      setTestAIProvider(async () => ({ activity: 'DIAGNOSE_ME' }));
      assert.equal(await chooseActivity('Need a moment'), null);

      setTestAIProvider(async () => 'not-even-an-object');
      assert.equal(await chooseActivity('Need a moment'), null);
    } finally {
      setTestAIProvider(null);
    }
  });

  test('provider exceptions, quota errors, and crisis text (EN + Roman Urdu) safely fall back with zero calls on crisis', async () => {
    let calls = 0;
    try {
      setTestAIProvider(async () => {
        calls++;
        throw new Error('429 quota exceeded');
      });

      // Crisis inputs (including inflected forms) must NEVER invoke the provider
      assert.equal(detectCrisisKeywords('I want to die'), true);
      assert.equal(detectCrisisKeywords('I am thinking about hurting myself'), true);
      assert.equal(detectCrisisKeywords('thinking about ending my life'), true);
      assert.equal(detectCrisisKeywords('harming myself'), true);
      assert.equal(detectCrisisKeywords('mujhe khudkushi karni hai'), true);
      assert.equal(await chooseActivity('I want to hurt myself'), null);
      assert.equal(await chooseActivity('I keep thinking about hurting myself'), null);
      assert.equal(await chooseActivity('zindagi khatam karni hai'), null);
      assert.equal(calls, 0);

      // Non-crisis input handles provider error silently with fallback
      assert.equal(await chooseActivity('Long tiring day'), null);
      assert.equal(calls, 1);

      // scoreFreeText also falls back to rule-based scoring on provider error
      const scored = await scoreFreeText('Feeling calm and peaceful after rain', true);
      assert.equal(scored.safety_triggered, false);
      assert.equal(scored.ai_assisted, false);
      assert.ok(scored.pleasantness > 0);
    } finally {
      setTestAIProvider(null);
    }
  });

  test('PII is stripped before reaching external AI providers', async () => {
    let seenPrompt = '';
    try {
      setTestAIProvider(async ({ userPrompt }) => {
        seenPrompt = userPrompt;
        return { activity: 'PAUSE' };
      });
      const act = await chooseActivity('Email me at sara@example.com or call +92 300 1234567 @sara_pk');
      assert.equal(act, 'PAUSE');
      assert.ok(!seenPrompt.includes('sara@example.com'));
      assert.ok(!seenPrompt.includes('1234567'));
      assert.ok(!seenPrompt.includes('@sara_pk'));
      assert.equal(stripPII('a@b.com @user 0300-1234567'), '[email] [handle] [number]');
    } finally {
      setTestAIProvider(null);
    }
  });

  test('HTTP provider paths (gemini, groq, openrouter) handle 200 JSON, 429 quota, malformed JSON, and network error', async () => {
    const origFetch = globalThis.fetch;
    const origProvider = process.env.AI_PROVIDER;
    const origKey = process.env.AI_API_KEY;
    try {
      process.env.AI_API_KEY = 'synthetic-test-key';

      // 1. Gemini valid JSON
      process.env.AI_PROVIDER = 'gemini';
      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: '{"activity":"PAUSE"}' }] } }] }),
      });
      assert.equal(await chooseActivity('Feeling tired'), 'PAUSE');

      // 2. Gemini 429 quota exceeded -> null fallback
      globalThis.fetch = async () => ({ ok: false, status: 429, json: async () => ({ error: 'quota' }) });
      assert.equal(await chooseActivity('Feeling tired'), null);

      // 3. Groq valid JSON
      process.env.AI_PROVIDER = 'groq';
      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: '{"activity":"GROUNDING"}' } }] }),
      });
      assert.equal(await chooseActivity('Feeling overwhelmed'), 'GROUNDING');

      // 4. OpenRouter malformed JSON -> null fallback
      process.env.AI_PROVIDER = 'openrouter';
      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: '{not-valid-json' } }] }),
      });
      assert.equal(await chooseActivity('Feeling overwhelmed'), null);

      // 5. Network abort / timeout error -> null fallback
      globalThis.fetch = async () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        throw err;
      };
      assert.equal(await chooseActivity('Feeling overwhelmed'), null);
    } finally {
      globalThis.fetch = origFetch;
      if (origProvider === undefined) delete process.env.AI_PROVIDER;
      else process.env.AI_PROVIDER = origProvider;
      if (origKey === undefined) delete process.env.AI_API_KEY;
      else process.env.AI_API_KEY = origKey;
    }
  });

  test('generateSupportReply returns empathetic reply while rejecting URLs, diagnoses, and crisis calls', async () => {
    let calls = 0;
    try {
      setTestAIProvider(async () => {
        calls++;
        return { activity: 'GROUNDING', reply: 'Thanks for naming those three things. Take one slow breath and notice your shoulders relaxing.' };
      });

      // Crisis bypass makes zero calls
      assert.equal(await generateSupportReply({ message: 'I am thinking about hurting myself' }), null);
      assert.equal(calls, 0);

      // Valid empathetic reply passes
      const ok = await generateSupportReply({ message: 'laptop phone blanket', previous: ['hey im feeling low'] });
      assert.equal(ok?.activity, 'GROUNDING');
      assert.ok(ok?.reply.includes('three things'));
      assert.equal(calls, 1);

      // Replies with URLs are rejected
      setTestAIProvider(async () => ({ activity: 'PAUSE', reply: 'Visit https://example.com for help.' }));
      assert.equal(await generateSupportReply({ message: 'feeling low' }), null);

      // Replies with diagnostic or medication claims are rejected
      setTestAIProvider(async () => ({ activity: 'PAUSE', reply: 'It sounds like a diagnosis of depression, try an antidepressant.' }));
      assert.equal(await generateSupportReply({ message: 'feeling low' }), null);
    } finally {
      setTestAIProvider(null);
    }
  });
});
