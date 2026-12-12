import registry from '../../moodtide-backend/server/src/resources.json';
export const RESOURCE_VERSION = registry.version;
export const MY_PEOPLE_STORAGE_KEY = 'moodtide_my_people';
export const MAX_MY_PEOPLE = 3;

export interface TrustedPerson {
  id: string;
  name: string;
  phone: string;
}

export interface HelplineEntry {
  name: string;
  phone: string | null;
  hours: string;
  languages: string[];
  region?: string;
  coverage?: string;
  service_type?: string;
  source_url: string;
  verification_source?: string;
  last_verified_date: string;
  note: string;
}

export interface SafetyResourcesCountry {
  country: string;
  resource_version: string;
  country_name: string;
  emergency_number: string;
  helplines: HelplineEntry[];
  message: string;
  disclaimer: string;
}

const OFFLINE_COUNTRIES: Record<
  string,
  { country_name: string; emergency_number: string; helplines: HelplineEntry[] }
> = registry.countries;

export function getOfflineSafetyResources(countryCode = 'PK'): SafetyResourcesCountry {
  const raw = String(countryCode || 'PK').trim().toUpperCase();
  const baseCode = raw.includes('-') ? raw.split('-')[0] : raw;
  const matchedCode = OFFLINE_COUNTRIES[raw]
    ? raw
    : OFFLINE_COUNTRIES[baseCode]
      ? baseCode
      : 'INTL';
  const entry = OFFLINE_COUNTRIES[matchedCode] || OFFLINE_COUNTRIES.INTL;
  return {
    country: matchedCode,
    resource_version: RESOURCE_VERSION,
    country_name: entry.country_name,
    emergency_number: entry.emergency_number,
    helplines: entry.helplines,
    message:
      'You do not have to carry this alone. Please reach out to someone you trust or a local helpline right now.',
    disclaimer:
      'This app is not a medical service. If you are in immediate danger, please call your local emergency number.',
  };
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadMyPeople(storage: StorageLike | null = defaultStorage()): TrustedPerson[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(MY_PEOPLE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p) => p && typeof p.name === 'string' && typeof p.phone === 'string')
      .slice(0, MAX_MY_PEOPLE);
  } catch {
    return [];
  }
}

export function saveMyPeople(
  people: TrustedPerson[],
  storage: StorageLike | null = defaultStorage()
): TrustedPerson[] {
  const cleaned = people
    .filter((p) => p.name.trim() && p.phone.trim())
    .slice(0, MAX_MY_PEOPLE)
    .map((p) => ({ id: p.id, name: p.name.trim().slice(0, 60), phone: p.phone.trim().slice(0, 30) }));
  if (storage) {
    try {
      storage.setItem(MY_PEOPLE_STORAGE_KEY, JSON.stringify(cleaned));
    } catch {
      // ignore storage quota errors
    }
  }
  return cleaned;
}

export function normalizePhoneForWhatsApp(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits.slice(1);
  if (digits.startsWith('0') && digits.length >= 10) return `92${digits.slice(1)}`;
  return digits;
}

export function buildSmsUrl(
  phone: string,
  text = 'Hi, could we talk for a few minutes? I could really use some support right now.'
): string {
  return `sms:${phone.replace(/[^\d+]/g, '')}?body=${encodeURIComponent(text)}`;
}

export function buildWhatsAppUrl(
  phone: string,
  text = 'Hi, could we talk for a few minutes? I could really use some support right now.'
): string {
  return `https://wa.me/${normalizePhoneForWhatsApp(phone)}?text=${encodeURIComponent(text)}`;
}
