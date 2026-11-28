import { describe, expect, it } from 'vitest';
import { buildDealKey } from '../src/modules/deals/dealIdentity.js';
import { shopifyAdapter } from '../src/modules/integrations/shopify/adapter.js';
import { verifyOAuthQuery } from '../src/modules/integrations/shopify/oauth.js';
import { signRequest, verifySignature } from '../src/modules/integrations/woocommerce/signing.js';
import { hmacHex } from '../src/utils/crypto.js';
import { assertPublicHttpUrl, isPrivateAddress, safeFetch } from '../src/utils/safeFetch.js';
import { canonicalizeDealUrl } from '../src/utils/url.js';

describe('deal URL canonicalisation', () => {
  it('strips tracking parameters, fragments, www and trailing slashes', () => {
    const a = canonicalizeDealUrl('https://www.Shop.example/products/Tee/?utm_source=ig&fbclid=abc#reviews');
    const b = canonicalizeDealUrl('shop.example/products/tee');
    expect(a.canonical).toBe(b.canonical);
    expect(a.canonical).toBe('https://shop.example/products/tee');
  });

  it('keeps meaningful parameters (e.g. variant) in sorted order', () => {
    expect(canonicalizeDealUrl('https://shop.example/products/tee?variant=123&gclid=x').params).toEqual({ variant: '123' });
  });

  it('Shopify locale and collection paths resolve to the same product handle', () => {
    const paths = ['/products/tee', '/en/products/tee', '/collections/summer/products/tee', '/ar-eg/collections/all/products/tee'];
    const handles = paths.map((p) => shopifyAdapter.matchProductUrl({ path: p, params: {} })?.handle);
    expect(new Set(handles)).toEqual(new Set(['tee']));
    expect(shopifyAdapter.matchProductUrl({ path: '/collections/summer', params: {} })).toBeNull();
  });

  it('deal identity uses product + offer, so different promotions on one product stay distinct', () => {
    const base = { platform: 'shopify', storeId: 's1', productId: 'gid://shopify/Product/1' };
    expect(buildDealKey({ ...base, offerId: 'o1' })).not.toBe(buildDealKey({ ...base, offerId: 'o2' }));
    expect(buildDealKey({ ...base, offerId: 'o1' })).toBe(buildDealKey({ ...base, offerId: 'o1' }));
  });
});

describe('SSRF protection', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1'])(
    'treats %s as private',
    (ip) => expect(isPrivateAddress(ip)).toBe(true),
  );

  it('treats public addresses as public', () => {
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
    expect(isPrivateAddress('2606:4700:4700::1111')).toBe(false);
  });

  it.each([
    'file:///etc/passwd',
    'ftp://example.com/x',
    'https://127.0.0.1/products/x',
    'https://[::1]/products/x',
    'https://localhost/products/x',
    'https://intranet/products/x',
    'https://user:pass@example.com/x',
    'https://example.com:8443/x',
    'https://metadata.internal/x',
  ])('rejects %s', (url) => {
    expect(() => assertPublicHttpUrl(url)).toThrow();
  });

  it('refuses to connect when DNS resolves to a private address (checked at connect time)', async () => {
    // localhost.example would be blocked statically; use a name that only resolves privately.
    await expect(safeFetch('https://localhost./x')).rejects.toThrow();
  });
});

describe('webhook / request signatures', () => {
  it('verifies WooCommerce plugin signatures and rejects tampering and stale timestamps', () => {
    const secret = 'shared-secret';
    const body = JSON.stringify({ event: 'order.updated', order_id: 12 });
    const headers = signRequest(secret, { method: 'POST', path: '/api/webhooks/woocommerce/abc', body });
    expect(verifySignature(secret, { method: 'POST', path: '/api/webhooks/woocommerce/abc', body, headers })).toBe(true);
    expect(verifySignature(secret, { method: 'POST', path: '/api/webhooks/woocommerce/abc', body: body + ' ', headers })).toBe(false);
    expect(verifySignature('other', { method: 'POST', path: '/api/webhooks/woocommerce/abc', body, headers })).toBe(false);
    expect(verifySignature(secret, { method: 'POST', path: '/api/webhooks/woocommerce/abc', body, headers }, { now: Date.now() + 10 * 60_000 })).toBe(false);
  });

  it('verifies Shopify OAuth callback HMAC', () => {
    const q = { code: 'abc', shop: 'demo.myshopify.com', state: 'xyz', timestamp: '1700000000' };
    const msg = Object.keys(q).sort().map((k) => `${k}=${q[k]}`).join('&');
    const hmac = hmacHex(process.env.SHOPIFY_API_SECRET, msg);
    expect(verifyOAuthQuery({ ...q, hmac })).toBe(true);
    expect(verifyOAuthQuery({ ...q, shop: 'evil.myshopify.com', hmac })).toBe(false);
  });
});
