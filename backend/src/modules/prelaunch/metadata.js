import { assertPublicHttpUrl } from '../../utils/safeFetch.js';

/**
 * Extracts suggested product details from a product page's HTML: Open Graph / Twitter meta tags,
 * JSON-LD `Product` data and <title>. The HTML is only scanned as text (no DOM, no scripts), and
 * every value is decoded, stripped of markup and control characters, and length-limited.
 *
 * Everything returned is UNVERIFIED: it is shown to the customer as a suggestion they can correct,
 * and is never used for prices, availability, payments or orders.
 */

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8}|#39);/gi, (m, e) => {
    const lower = e.toLowerCase();
    if (lower.startsWith('#x')) return safeCodePoint(parseInt(lower.slice(2), 16), m);
    if (lower.startsWith('#')) return safeCodePoint(parseInt(lower.slice(1), 10), m);
    return NAMED_ENTITIES[lower] ?? m;
  });
}

function safeCodePoint(n, fallback) {
  if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return fallback;
  return String.fromCodePoint(n);
}

/** Plain, single-line, display-safe text (markup removed, control/bidi-override chars removed). */
export function cleanText(value, max) {
  if (value === null || value === undefined) return null;
  let s = decodeEntities(String(value));
  s = s.replace(/<[^>]*>/g, ' ');
  // C0/C1 controls, bidi overrides/isolates and zero-width characters can disguise text.
  s = s.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/** An https, public image URL resolved against the page, or null. Never fetched by the server. */
export function cleanImageUrl(value, base) {
  if (!value || typeof value !== 'string') return null;
  try {
    const u = new URL(decodeEntities(value.trim()), base);
    if (u.protocol !== 'https:') return null;
    assertPublicHttpUrl(u.toString());
    const s = u.toString();
    return s.length <= 1000 ? s : null;
  } catch {
    return null;
  }
}

/**
 * Parses a displayed price such as "1,299.00", "1.299,00", "EGP 450" into minor units (×100).
 * Returns null when the value is ambiguous or out of range.
 */
export function parseDisplayedPrice(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 && value < 1e9 ? Math.round(value * 100) : null;
  let s = String(value).replace(/[^\d.,]/g, '');
  if (!s || !/\d/.test(s)) return null;
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot !== -1 && lastComma !== -1) {
    const dec = lastDot > lastComma ? '.' : ',';
    const thou = dec === '.' ? ',' : '.';
    s = s.split(thou).join('').replace(dec, '.');
  } else if (lastComma !== -1) {
    // "1,299" is thousands; "12,50" is a decimal comma.
    s = /,\d{1,2}$/.test(s) && (s.match(/,/g) ?? []).length === 1 ? s.replace(',', '.') : s.split(',').join('');
  } else if ((s.match(/\./g) ?? []).length > 1) {
    s = s.split('.').join('');
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0 && n < 1e9 ? Math.round(n * 100) : null;
}

const cleanCurrency = (v) => (typeof v === 'string' && /^[A-Za-z]{3}$/.test(v.trim()) ? v.trim().toUpperCase() : null);

function parseAttributes(tag) {
  const attrs = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let m;
  while ((m = re.exec(tag))) attrs[m[1].toLowerCase()] = m[3] ?? m[4] ?? m[5] ?? '';
  return attrs;
}

function* jsonLdNodes(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 6) return;
  if (Array.isArray(value)) {
    for (const v of value.slice(0, 50)) yield* jsonLdNodes(v, depth + 1);
    return;
  }
  yield value;
  if (value['@graph']) yield* jsonLdNodes(value['@graph'], depth + 1);
}

const isType = (node, type) => {
  const t = node['@type'];
  return Array.isArray(t) ? t.includes(type) : t === type;
};

function firstImage(img) {
  if (!img) return null;
  if (typeof img === 'string') return img;
  if (Array.isArray(img)) return firstImage(img[0]);
  if (typeof img === 'object') return typeof img.url === 'string' ? img.url : typeof img.contentUrl === 'string' ? img.contentUrl : null;
  return null;
}

function offerPrice(offers) {
  const list = Array.isArray(offers) ? offers : offers ? [offers] : [];
  for (const o of list.slice(0, 20)) {
    if (!o || typeof o !== 'object') continue;
    const amount = parseDisplayedPrice(o.price ?? o.lowPrice ?? o.priceSpecification?.price);
    const currency = cleanCurrency(o.priceCurrency ?? o.priceSpecification?.priceCurrency);
    if (amount && currency) return { amount, currency };
  }
  return null;
}

/**
 * @param {string} html
 * @param {string} pageUrl final URL of the page (used to resolve relative image / canonical links)
 * @returns {{ title: string|null, description: string|null, imageUrl: string|null, siteName: string|null,
 *            expectedPrice: { amount: number, currency: string } | null, canonicalUrl: string|null }}
 */
export function extractProductMetadata(html, pageUrl) {
  const doc = String(html ?? '');
  // Metadata lives in <head>; JSON-LD may sit anywhere, so it's scanned separately.
  const headEnd = doc.search(/<\/head\s*>/i);
  const head = headEnd > 0 ? doc.slice(0, headEnd) : doc.slice(0, 300_000);

  const meta = {};
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const a = parseAttributes(m[0]);
    const key = (a.property ?? a.name ?? a.itemprop ?? '').toLowerCase();
    if (key && a.content !== undefined && !(key in meta)) meta[key] = a.content;
  }
  let canonicalHref = null;
  for (const m of head.matchAll(/<link\b[^>]*>/gi)) {
    const a = parseAttributes(m[0]);
    if ((a.rel ?? '').toLowerCase().split(/\s+/).includes('canonical') && a.href) {
      canonicalHref = a.href;
      break;
    }
  }
  const titleTag = /<title[^>]*>([\s\S]{0,2000}?)<\/title>/i.exec(head)?.[1];

  let product = null;
  let count = 0;
  for (const m of doc.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    if (++count > 10 || product) break;
    if (m[1].length > 200_000) continue;
    try {
      for (const node of jsonLdNodes(JSON.parse(m[1].trim()))) {
        if (isType(node, 'Product') || isType(node, 'ProductGroup')) {
          product = node;
          break;
        }
      }
    } catch {
      // Invalid JSON-LD is ignored.
    }
  }

  const title = cleanText(product?.name ?? meta['og:title'] ?? meta['twitter:title'] ?? titleTag, 200);
  const description = cleanText(product?.description ?? meta['og:description'] ?? meta['twitter:description'] ?? meta.description, 1000);
  const imageUrl = cleanImageUrl(firstImage(product?.image), pageUrl) ?? cleanImageUrl(meta['og:image:secure_url'] ?? meta['og:image'] ?? meta['twitter:image'], pageUrl);
  const siteName = cleanText(meta['og:site_name'] ?? meta['application-name'], 80);

  let expectedPrice = product ? offerPrice(product.offers) : null;
  if (!expectedPrice) {
    const amount = parseDisplayedPrice(meta['product:price:amount'] ?? meta['og:price:amount']);
    const currency = cleanCurrency(meta['product:price:currency'] ?? meta['og:price:currency']);
    if (amount && currency) expectedPrice = { amount, currency };
  }

  let canonicalUrl = null;
  if (canonicalHref) {
    try {
      const u = new URL(decodeEntities(canonicalHref), pageUrl);
      if (u.protocol === 'https:' || u.protocol === 'http:') canonicalUrl = u.toString();
    } catch {
      // ignored
    }
  }

  return { title, description, imageUrl, siteName, expectedPrice, canonicalUrl };
}
