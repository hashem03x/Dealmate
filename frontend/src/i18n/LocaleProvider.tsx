import createCache from '@emotion/cache';
import { CacheProvider } from '@emotion/react';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { prefixer } from 'stylis';
import rtlPlugin from 'stylis-plugin-rtl';
import { createAppTheme } from '../theme/theme';
import i18n, { dirOf, rememberLang, type Lang } from './index';

/**
 * Direction handling follows MUI's documented approach: the theme carries `direction`, and an Emotion
 * cache with stylis-plugin-rtl mirrors every physical CSS property (margin-left → margin-right,
 * left → right, …). Components therefore never need per-language overrides.
 */
const caches = {
  ltr: createCache({ key: 'mui' }),
  rtl: createCache({ key: 'muirtl', stylisPlugins: [prefixer, rtlPlugin] }),
};

interface LocaleState {
  lang: Lang;
  dir: 'ltr' | 'rtl';
  setLang: (lang: Lang) => void;
}

const LocaleContext = createContext<LocaleState | null>(null);

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => (i18n.language === 'ar' ? 'ar' : 'en'));
  const dir = dirOf(lang);
  const theme = useMemo(() => createAppTheme(dir), [dir]);

  useEffect(() => {
    document.documentElement.lang = lang === 'ar' ? 'ar-EG' : 'en';
    document.documentElement.dir = dir;
  }, [lang, dir]);

  const setLang = useCallback((next: Lang) => {
    rememberLang(next);
    void i18n.changeLanguage(next);
    setLangState(next);
  }, []);

  const value = useMemo(() => ({ lang, dir, setLang }), [lang, dir, setLang]);
  return (
    <LocaleContext.Provider value={value}>
      <CacheProvider value={caches[dir]}>
        <ThemeProvider theme={theme}>
          <CssBaseline />
          {children}
        </ThemeProvider>
      </CacheProvider>
    </LocaleContext.Provider>
  );
}

export function useLocale() {
  const ctx = useContext(LocaleContext);
  if (!ctx) throw new Error('useLocale outside LocaleProvider');
  return ctx;
}

/** Re-export so components import translation helpers from one place. */
export { useTranslation };
