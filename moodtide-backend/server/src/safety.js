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
const HELPLINES_PATH = path.resolve(__dirname, '../../../docs/verified-helplines.json');
const DIRECTORY_PATH = path.resolve(__dirname, '../../../docs/verified-directory.json');

let helplinesCache = null;
let directoryCache = null;

function loadJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function getSafetyResources(countryCode = 'PK') {
  if (!helplinesCache) {
    helplinesCache = loadJson(HELPLINES_PATH, { default_country: 'PK', countries: {} });
  }
  const code = String(countryCode || helplinesCache.default_country || 'PK').toUpperCase();
  const entry = helplinesCache.countries?.[code] || helplinesCache.countries?.INTL || {
    country_name: 'International',
    emergency_number: 'Local emergency number',
    helplines: [],
  };

  return {
    safety_triggered: true,
    country: code,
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
  if (!directoryCache) {
    directoryCache = loadJson(DIRECTORY_PATH, { notice: '', entries: [] });
  }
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
