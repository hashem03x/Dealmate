import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import ar from './ar';
import en, { type Messages } from './en';

export type Lang = 'en' | 'ar';
export const LANGS: Lang[] = ['en', 'ar'];
const STORAGE_KEY = 'dm_lang';

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: { translation: Messages };
  }
}

/** `?lang=en|ar` in the address (shared links, hreflang alternates of the public pages). */
export function langFromUrl(): Lang | null {
  try {
    const v = new URLSearchParams(window.location.search).get('lang');
    return v === 'en' || v === 'ar' ? v : null;
  } catch {
    return null;
  }
}

/** Language in the address, else the saved choice, otherwise Arabic: DealMate is Arabic-first for the Egyptian market. */
export function initialLang(): Lang {
  const fromUrl = langFromUrl();
  if (fromUrl) {
    rememberLang(fromUrl);
    return fromUrl;
  }
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'ar') return saved;
  } catch {
    /* storage unavailable */
  }
  return 'ar';
}

export function rememberLang(lang: Lang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* storage unavailable */
  }
}

export const dirOf = (lang: Lang): 'ltr' | 'rtl' => (lang === 'ar' ? 'rtl' : 'ltr');

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ar: { translation: ar } },
  lng: initialLang(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false }, // React escapes output
  returnNull: false,
});

export default i18n;
