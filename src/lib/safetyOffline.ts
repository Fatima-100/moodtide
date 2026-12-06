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
  source_url: string;
  last_verified_date: string;
  note: string;
}

export interface SafetyResourcesCountry {
  country: string;
  country_name: string;
  emergency_number: string;
  helplines: HelplineEntry[];
  message: string;
  disclaimer: string;
}

const OFFLINE_COUNTRIES: Record<
  string,
  { country_name: string; emergency_number: string; helplines: HelplineEntry[] }
> = {
  PK: {
    country_name: 'Pakistan',
    emergency_number: '1122',
    helplines: [
      {
        name: 'Rescue 1122 Emergency Services',
        phone: '1122',
        hours: '24/7',
        languages: ['Urdu', 'English'],
        source_url: 'https://www.rescue.gov.pk/',
        last_verified_date: '2026-12-05',
        note: 'Official emergency response across Pakistan',
      },
      {
        name: 'Umang Mental Health Helpline (verify current number before launch)',
        phone: '0311-7786264',
        hours: '24/7',
        languages: ['Urdu', 'English'],
        source_url: 'https://www.umang.com.pk/',
        last_verified_date: '2026-12-05',
        note: 'Confirm active status on umang.com.pk before live deployment',
      },
    ],
  },
  INTL: {
    country_name: 'International',
    emergency_number: 'Local emergency number',
    helplines: [
      {
        name: 'Find A Helpline (International Directory)',
        phone: null,
        hours: '24/7',
        languages: ['Multiple'],
        source_url: 'https://findahelpline.com/',
        last_verified_date: '2026-12-05',
        note: 'Free, confidential support directory worldwide',
      },
    ],
  },
};

export function getOfflineSafetyResources(countryCode = 'PK'): SafetyResourcesCountry {
  const code = String(countryCode || 'PK').toUpperCase();
  const entry = OFFLINE_COUNTRIES[code] || OFFLINE_COUNTRIES.INTL;
  return {
    country: OFFLINE_COUNTRIES[code] ? code : 'INTL',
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
