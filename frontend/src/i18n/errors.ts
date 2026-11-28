import type { TFunction } from 'i18next';
import { ApiError } from '../services/api';

/** Translates a key computed at runtime (e.g. from a server status code), with a fallback. */
export function tDyn(t: TFunction, key: string, fallback: string, params: Record<string, unknown> = {}): string {
  const out = (t as unknown as (k: string, o: object) => string)(key, { ...params, defaultValue: fallback });
  return out === key ? fallback : out;
}

/**
 * Turns an API error into a message in the current language. The backend sends a stable `code` plus
 * structured `details`; the English `message` is only a fallback for codes the client doesn't know.
 */
export function errorText(t: TFunction, err: unknown): string {
  if (err instanceof ApiError) {
    return tDyn(t, `errors.${err.code}`, err.message, { storeName: t('orders.theStore'), ...(err.details ?? {}) });
  }
  return t('common.genericError');
}

/** Per-field validation message: field-specific text first, then the generic rule text. */
export function fieldErrors(t: TFunction, err: unknown): Record<string, string> {
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_FAILED') return {};
  const codes = (err.details?.fieldCodes ?? {}) as Record<string, { code: string }>;
  const out: Record<string, string> = {};
  for (const field of Object.keys(err.details?.fields ?? {})) {
    const generic = tDyn(t, `validation.${codes[field]?.code ?? 'default'}`, t('validation.default'));
    out[field] = tDyn(t, `validation.${field}`, generic);
  }
  return out;
}
