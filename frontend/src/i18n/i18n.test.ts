import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import ar from './ar';
import en from './en';
import { formatMoney, relativeTime } from './format';

type Tree = { [k: string]: string | Tree };
const PLURAL = /_(zero|one|two|few|many|other)$/;

function flatten(obj: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out.set(key, v);
    else for (const [kk, vv] of flatten(v, key)) out.set(kk, vv);
  }
  return out;
}
const vars = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).filter((v) => v !== 'count').sort();

const EN = flatten(en as unknown as Tree);
const AR = flatten(ar as unknown as Tree);
const base = (k: string) => k.replace(PLURAL, '');

describe('translation catalogues', () => {
  it('Arabic has every English key (plural keys need all six Arabic forms)', () => {
    const missing: string[] = [];
    for (const key of EN.keys()) {
      if (PLURAL.test(key)) {
        for (const form of ['zero', 'one', 'two', 'few', 'many', 'other']) if (!AR.has(`${base(key)}_${form}`)) missing.push(`${base(key)}_${form}`);
      } else if (!AR.has(key)) missing.push(key);
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it('Arabic has no keys that English lacks', () => {
    const enBases = new Set([...EN.keys()].map(base));
    expect([...AR.keys()].filter((k) => !enBases.has(base(k)))).toEqual([]);
  });

  it('translations use the same interpolation variables', () => {
    const mismatched: string[] = [];
    for (const [key, text] of EN) {
      const arKey = PLURAL.test(key) ? `${base(key)}_other` : key;
      const arText = AR.get(arKey);
      if (arText !== undefined && JSON.stringify(vars(text)) !== JSON.stringify(vars(arText))) mismatched.push(key);
    }
    expect(mismatched).toEqual([]);
  });

  it('every user-facing error code the API can return has a translation', () => {
    const root = path.resolve(__dirname, '../../../backend/src');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of fs.readdirSync(dir)) {
        const p = path.join(dir, f);
        if (fs.statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.js')) files.push(p);
      }
    };
    walk(root);
    // Integration-internal codes never reach users (they are mapped before responding).
    const internal = new Set(['GRAPHQL_ERROR', 'UPSTREAM', 'USER_ERROR', 'NOT_CONNECTED', 'TOKEN_EXCHANGE', 'TOKEN_EXPIRED', 'TOKEN_REFRESH_BUSY', 'INVALID_SHOP', 'INVALID_CODE', 'INVALID_STATE', 'INVALID_SIGNATURE', 'INVALID_BASE_URL', 'ORDER_NOT_CREATED', 'NO_PAYMENT_TERMS', 'SHOPIFY_NOT_CONFIGURED', 'INVALID_TRANSITION', 'IDEMPOTENCY_KEY_REQUIRED', 'IDEMPOTENCY_KEY_INVALID', 'IDEMPOTENCY_RETRY', 'INVALID_CONNECTION_CODE', 'DOMAIN_MISMATCH', 'UNAUTHORIZED', 'REJECTED', 'NETWORK_ERROR']);
    const codes = new Set<string>();
    const re = /(?:AppError\(\d+, |unprocessable\(|conflict\(|badRequest\(|unavailable\(|AllocationError\()'([A-Z_]+)'/g;
    for (const f of files) for (const m of fs.readFileSync(f, 'utf8').matchAll(re)) codes.add(m[1]);
    const pricing = fs.readFileSync(path.join(root, 'modules/deals/pricing.js'), 'utf8');
    for (const m of pricing.matchAll(/^ {2}([A-Z_]+): '/gm)) codes.add(m[1]); // offer problem codes
    const missing = [...codes].filter((c) => !internal.has(c) && (!EN.has(`errors.${c}`) || !AR.has(`errors.${c}`)));
    expect(missing).toEqual([]);
  });
});

describe('locale formatting', () => {
  it('formats EGP in English and Arabic with Latin digits', () => {
    expect(formatMoney(150000, 'EGP', 'en')).toBe('EGP 1,500');
    const arText = formatMoney(150000, 'EGP', 'ar');
    expect(arText).toContain('1,500');
    expect(arText).toMatch(/ج\.م/);
    expect(formatMoney(4050, 'EGP', 'en')).toBe('EGP 40.50');
  });

  it('formats relative time per language', () => {
    const now = Date.parse('2026-11-28T12:00:00Z');
    expect(relativeTime('2026-11-28T10:00:00Z', 'en', now)).toBe('2 hours ago');
    expect(relativeTime('2026-11-28T10:00:00Z', 'ar', now)).toMatch(/ساعت/);
  });
});
