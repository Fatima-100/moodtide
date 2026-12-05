import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import enRaw from './en.json?raw';
import urRaw from './ur.json?raw';

export type Language = 'en' | 'ur';
export const LANG_STORAGE_KEY = 'moodtide_lang';

const EN_DICT: Record<string, string> = JSON.parse(enRaw);
const UR_DICT: Record<string, string> = JSON.parse(urRaw);

export const DICTS: Record<Language, Record<string, string>> = {
  en: EN_DICT,
  ur: UR_DICT,
};

export function readStoredLanguage(): Language {
  if (typeof window === 'undefined') return 'en';
  try {
    const val = window.localStorage.getItem(LANG_STORAGE_KEY);
    return val === 'ur' ? 'ur' : 'en';
  } catch {
    return 'en';
  }
}

export function applyDocumentLanguage(lang: Language): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ur' ? 'rtl' : 'ltr';
}

export function translate(
  lang: Language,
  key: string,
  vars?: Record<string, string | number>
): string {
  let text = DICTS[lang]?.[key] ?? EN_DICT[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    }
  }
  return text;
}

interface I18nContextValue {
  language: Language;
  isRtl: boolean;
  setLanguage: (lang: Language) => void;
  toggleLanguage: () => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue>({
  language: 'en',
  isRtl: false,
  setLanguage: () => {},
  toggleLanguage: () => {},
  t: (key, vars) => translate('en', key, vars),
});

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>(() => readStoredLanguage());

  useEffect(() => {
    applyDocumentLanguage(language);
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, language);
    } catch {
      // ignore storage failure in private windows
    }
  }, [language]);

  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang === 'ur' ? 'ur' : 'en');
  }, []);

  const toggleLanguage = useCallback(() => {
    setLanguageState((prev) => (prev === 'ur' ? 'en' : 'ur'));
  }, []);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => translate(language, key, vars),
    [language]
  );

  return (
    <I18nContext.Provider
      value={{ language, isRtl: language === 'ur', setLanguage, toggleLanguage, t }}
    >
      {children}
    </I18nContext.Provider>
  );
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
