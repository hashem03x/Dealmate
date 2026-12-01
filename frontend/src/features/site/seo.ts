import { useEffect } from 'react';
import { useLocale } from '../../i18n/LocaleProvider';
import { DEFAULT_SITE_URL, localizedUrl, SITE_META, type SitePage } from './meta';

export const SITE_URL = (import.meta.env.VITE_SITE_URL as string | undefined)?.replace(/\/+$/, '') || DEFAULT_SITE_URL;

function upsert(selector: string, create: () => HTMLElement, attr: string, value: string) {
  let el = document.head.querySelector<HTMLElement>(selector);
  const created = !el;
  if (!el) {
    el = create();
    document.head.appendChild(el);
  }
  const previous = el.getAttribute(attr);
  el.setAttribute(attr, value);
  return () => {
    if (created) el.remove();
    else if (previous !== null) el.setAttribute(attr, previous);
  };
}

const meta = (key: 'name' | 'property', name: string) => () => {
  const m = document.createElement('meta');
  m.setAttribute(key, name);
  return m;
};
const link = (rel: string, hreflang?: string) => () => {
  const l = document.createElement('link');
  l.rel = rel;
  if (hreflang) l.hreflang = hreflang;
  return l;
};

/**
 * Keeps the document head in step with the public page and the active language: title, description,
 * canonical (language-specific URL), Open Graph/Twitter tags and og:locale. Restores what was there
 * on leaving, so application pages keep their own defaults.
 */
export function usePageMeta(page: SitePage) {
  const { lang } = useLocale();
  useEffect(() => {
    const m = SITE_META[page];
    const title = m.title[lang];
    const description = m.description[lang];
    const url = localizedUrl(SITE_URL, m.path, lang);
    const image = `${SITE_URL}${m.image}`;
    const previousTitle = document.title;
    document.title = title;
    const undo = [
      upsert('meta[name="description"]', meta('name', 'description'), 'content', description),
      upsert('link[rel="canonical"]', link('canonical'), 'href', url),
      upsert('meta[property="og:title"]', meta('property', 'og:title'), 'content', title),
      upsert('meta[property="og:description"]', meta('property', 'og:description'), 'content', description),
      upsert('meta[property="og:url"]', meta('property', 'og:url'), 'content', url),
      upsert('meta[property="og:image"]', meta('property', 'og:image'), 'content', image),
      upsert('meta[property="og:locale"]', meta('property', 'og:locale'), 'content', lang === 'ar' ? 'ar_EG' : 'en_US'),
      upsert('meta[property="og:locale:alternate"]', meta('property', 'og:locale:alternate'), 'content', lang === 'ar' ? 'en_US' : 'ar_EG'),
      upsert('meta[name="twitter:title"]', meta('name', 'twitter:title'), 'content', title),
      upsert('meta[name="twitter:description"]', meta('name', 'twitter:description'), 'content', description),
      upsert('meta[name="twitter:image"]', meta('name', 'twitter:image'), 'content', image),
      upsert('link[rel="alternate"][hreflang="ar"]', link('alternate', 'ar'), 'href', localizedUrl(SITE_URL, m.path, 'ar')),
      upsert('link[rel="alternate"][hreflang="en"]', link('alternate', 'en'), 'href', localizedUrl(SITE_URL, m.path, 'en')),
      upsert('link[rel="alternate"][hreflang="x-default"]', link('alternate', 'x-default'), 'href', `${SITE_URL}${m.path}`),
    ];
    return () => {
      document.title = previousTitle;
      for (const u of undo.reverse()) u();
    };
  }, [page, lang]);
}
