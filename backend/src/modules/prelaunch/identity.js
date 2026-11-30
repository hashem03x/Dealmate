import { canonicalizeDealUrl } from '../../utils/url.js';

/**
 * Identity of non-partner stores and products.
 *
 * Store: the normalized hostname (lower-case, "www." and trailing dot removed). Different subdomains
 * stay different stores (shop-a.myshopify.com ≠ shop-b.myshopify.com), and the display name is never
 * used for identity.
 *
 * Product: host + path (+ remaining identifying query), after canonicalizeDealUrl() removed tracking
 * parameters, fragments and trailing slashes. Variant-selection parameters are dropped too, so the
 * "black" and "white" links of one product are the same product. Collection prefixes of the common
 * /collections/…/products/<handle> pattern are removed.
 */
const VARIANT_PARAMS = new Set(['variant', 'variant_id', 'variantid', 'color', 'colour', 'size', 'qty', 'quantity', 'currency', 'lang', 'locale', 'country']);

export function productKeyFromParsed(parsed) {
  let path = parsed.path;
  const productsTail = path.match(/\/products\/[^/]+$/);
  if (productsTail) path = productsTail[0];
  const kept = Object.entries(parsed.params)
    .filter(([k]) => !VARIANT_PARAMS.has(k.toLowerCase()) && !/^attribute_/i.test(k))
    .sort(([a], [b]) => a.localeCompare(b));
  const query = kept.length ? `?${new URLSearchParams(kept).toString()}` : '';
  return `${parsed.host}${path}${query}`;
}

/**
 * Product key derived from the page's own <link rel="canonical">, only when it points at the same
 * store; a page can't attach itself to another store's product.
 */
export function canonicalProductKey(canonicalUrl, host) {
  if (!canonicalUrl) return null;
  try {
    const parsed = canonicalizeDealUrl(canonicalUrl);
    if (parsed.host !== host || parsed.path === '/') return null;
    return productKeyFromParsed(parsed);
  } catch {
    return null;
  }
}
