import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Lang } from './index';

const DIGITS: Record<string, number> = { KWD: 3, JPY: 0 };

/**
 * Intl locales. Arabic uses Egyptian conventions with Latin digits ("u-nu-latn"): prices in Egyptian
 * e-commerce are commonly written with Latin digits, and they stay aligned in tabular layouts.
 */
export const intlLocale = (lang: Lang) => (lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-EG');

/** Formats integer minor units. Whole amounts drop the decimals: "EGP 1,500" / "‏1,500 ج.م.‏". */
export function formatMoney(minor: number, currency: string, lang: Lang = 'en') {
  const digits = DIGITS[currency] ?? 2;
  const value = minor / 10 ** digits;
  const whole = Number.isInteger(value);
  return new Intl.NumberFormat(intlLocale(lang), {
    style: 'currency',
    currency,
    currencyDisplay: lang === 'ar' ? 'symbol' : 'code',
    minimumFractionDigits: whole ? 0 : digits,
    maximumFractionDigits: digits,
  })
    .format(value)
    .replace(/ /g, ' ');
}

export function formatDateTime(iso: string, lang: Lang = 'en') {
  return new Date(iso).toLocaleString(intlLocale(lang), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function relativeTime(iso: string, lang: Lang = 'en', now = Date.now()) {
  const rtf = new Intl.RelativeTimeFormat(intlLocale(lang), { numeric: 'auto' });
  const s = Math.round((new Date(iso).getTime() - now) / 1000);
  const abs = Math.abs(s);
  if (abs < 60) return rtf.format(0, 'second');
  if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  if (abs < 7 * 86400) return rtf.format(Math.round(s / 86400), 'day');
  return new Date(iso).toLocaleDateString(intlLocale(lang), { day: 'numeric', month: 'short' });
}

/** Locale-bound formatters for components. */
export function useFormat() {
  const { t, i18n } = useTranslation();
  const lang: Lang = i18n.language === 'ar' ? 'ar' : 'en';
  return useMemo(
    () => ({
      lang,
      money: (minor: number, currency: string) => formatMoney(minor, currency, lang),
      dateTime: (iso: string) => formatDateTime(iso, lang),
      ago: (iso: string, now?: number) => relativeTime(iso, lang, now),
      items: (count: number) => t('common.items', { count }),
      spots: (count: number) => t('common.spots', { count }),
      timeLeft: (iso: string, now = Date.now()) => {
        const ms = new Date(iso).getTime() - now;
        if (ms <= 0) return { expired: true, label: t('time.ended'), urgent: false };
        const m = Math.floor(ms / 60000);
        const h = Math.floor(m / 60);
        const d = Math.floor(h / 24);
        const label = d >= 1 ? t('time.leftDays', { d, h: h % 24 }) : h >= 1 ? t('time.leftHours', { h, m: m % 60 }) : t('time.leftMinutes', { m: Math.max(1, m) });
        return { expired: false, label, urgent: ms < 3 * 3600_000 };
      },
      clock: (msLeft: number) => {
        const s = Math.max(0, Math.floor(msLeft / 1000));
        return t('time.clock', { m: Math.floor(s / 60), s: String(s % 60).padStart(2, '0') });
      },
    }),
    [lang, t],
  );
}
