import { fetch as undiciFetch } from 'undici';
import { logger } from '../config/logger.js';
import { assertPublicHttpUrl, guardedAgent } from './safeFetch.js';

/**
 * Reads a public product page of a store that is NOT integrated with DealMate, only to suggest
 * product details (title, image, description, displayed price) that the customer then reviews.
 * Nothing read here is ever treated as authoritative.
 *
 * Protections (in addition to the guarded agent's connect-time DNS check, which refuses private,
 * loopback, link-local and other non-public addresses and defeats DNS rebinding):
 *  - https only, default port, no credentials, no IP literals or internal host names (every hop)
 *  - redirects followed manually, at most MAX_REDIRECTS, each target re-validated; https → http refused
 *  - only text/html or application/xhtml+xml is read; at most MAX_BYTES (the rest is discarded)
 *  - one overall time budget; never throws — callers get { ok: false, reason } with a generic reason,
 *    and network details stay in the server log
 *  - the page is only parsed as text; scripts are never executed
 */
const MAX_REDIRECTS = 4;
const MAX_BYTES = 1_500_000;
const TIME_BUDGET_MS = 8000;
const HTML_TYPES = /^(text\/html|application\/xhtml\+xml)\b/i;

async function readCapped(res, maxBytes) {
  const reader = res.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = maxBytes - total;
    if (value.byteLength >= room) {
      chunks.push(Buffer.from(value.subarray(0, room)));
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(Buffer.from(value));
    total += value.byteLength;
  }
  return Buffer.concat(chunks);
}

function decode(buf, contentType) {
  const charset = /charset=([\w-]+)/i.exec(contentType ?? '')?.[1];
  try {
    return new TextDecoder(charset || 'utf-8', { fatal: false }).decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

/**
 * @param {string} url an https URL (already canonicalised)
 * @returns {Promise<{ ok: true, finalUrl: string, html: string } | { ok: false, reason: 'BLOCKED' | 'UNREACHABLE' | 'NOT_HTML' | 'HTTP_ERROR' | 'TOO_MANY_REDIRECTS' }>}
 */
export async function fetchProductPage(url) {
  const deadline = Date.now() + TIME_BUDGET_MS;
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      assertPublicHttpUrl(current);
    } catch {
      return { ok: false, reason: 'BLOCKED' };
    }
    let res;
    try {
      res = await undiciFetch(current, {
        redirect: 'manual',
        dispatcher: guardedAgent,
        signal: AbortSignal.timeout(Math.max(500, deadline - Date.now())),
        headers: {
          accept: 'text/html,application/xhtml+xml;q=0.9',
          'accept-language': 'en,ar;q=0.8',
          'user-agent': 'Mozilla/5.0 (compatible; DealMateBot/1.0; +https://www.dealmate-eg.com)',
        },
      });
    } catch (err) {
      const code = err?.cause?.code || err?.code || err?.name;
      logger.debug({ code }, 'Product page fetch failed');
      return { ok: false, reason: code === 'EPRIVATEADDR' ? 'BLOCKED' : 'UNREACHABLE' };
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!location) return { ok: false, reason: 'HTTP_ERROR' };
      let next;
      try {
        next = new URL(location, current);
      } catch {
        return { ok: false, reason: 'HTTP_ERROR' };
      }
      if (next.protocol !== 'https:') return { ok: false, reason: 'BLOCKED' };
      current = next.toString();
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, reason: 'HTTP_ERROR' };
    }
    const type = res.headers.get('content-type') ?? '';
    if (!HTML_TYPES.test(type)) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, reason: 'NOT_HTML' };
    }
    try {
      const buf = await readCapped(res, MAX_BYTES);
      return { ok: true, finalUrl: current, html: decode(buf, type) };
    } catch {
      return { ok: false, reason: 'UNREACHABLE' };
    }
  }
  return { ok: false, reason: 'TOO_MANY_REDIRECTS' };
}
