// Safety Path Engine (task A77 — built FIRST in Block 15).
//
// Triggers when:
//   1. PHQ-9 Question 9 is answered > 0
//   2. Crisis keywords (English + Roman Urdu) appear in optional text or voice transcript
//   3. User manually taps "I need help now" (GET /api/wellbeing/safety-resources)
//
// Hard guarantee: NEVER writes to events or audit_log.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectCrisisKeywords } from './ai-provider.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const registry = JSON.parse(fs.readFileSync(path.join(__dirname, 'resources.json'), 'utf8'));
const helplinesCache = registry;
const directoryCache = registry.directory;
export function getSafetyResources(countryCode = 'PK') {
  const raw = String(countryCode || helplinesCache.default_country || 'PK').trim().toUpperCase();
  const baseCode = raw.includes('-') ? raw.split('-')[0] : raw;
  const matchedCode = Object.hasOwn(registry.countries, raw)
    ? raw
    : Object.hasOwn(registry.countries, baseCode)
      ? baseCode
      : 'INTL';
  const entry = registry.countries[matchedCode] || helplinesCache.countries?.INTL || {
    country_name: 'International',
    emergency_number: 'Local emergency number',
    helplines: [],
  };

  return {
    safety_triggered: true,
    country: matchedCode,
    resource_version: registry.version,
    route: 'URGENT_SUPPORT', reason_code: 'SAFETY_SIGNAL', actions: ['EMERGENCY','TRUSTED_PERSON','RESOURCES'],
    country_name: entry.country_name,
    emergency_number: entry.emergency_number,
    helplines: entry.helplines || [],
    message: 'You do not have to carry this alone. Please reach out to someone you trust or a local helpline right now.',
    disclaimer: 'This app is not a medical service. If you are in immediate danger, please call your local emergency number.',
  };
}

export function isSafetyTriggered({ phq9Q9 = 0, text = '' } = {}) {
  if (Number(phq9Q9) > 0) return true;
  if (text && detectCrisisKeywords(text)) return true;
  return false;
}

export function loadVerifiedDirectory({ city = null, language = null } = {}) {

  let entries = directoryCache.entries || [];
  if (city) {
    const c = String(city).trim().toLowerCase();
    entries = entries.filter((e) => String(e.city || '').toLowerCase() === c);
  }
  if (language) {
    const l = String(language).trim().toLowerCase();
    entries = entries.filter((e) => (e.languages || []).some((x) => x.toLowerCase() === l));
  }
  return { notice: directoryCache.notice || '', entries };
}
