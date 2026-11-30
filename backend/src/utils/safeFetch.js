import dns from 'node:dns';
import net from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import { AppError } from './errors.js';

/**
 * Outbound HTTP for integration APIs. User-pasted URLs are never fetched here; product pages of
 * non-partner stores are read only through utils/pageFetch.js, which uses the same guarded agent.
 *
 * Protections:
 *  - http/https only, no embedded credentials, default ports only
 *  - DNS resolution is validated *at connect time* inside the socket lookup, so the IP that is
 *    checked is the IP that is connected to (defeats DNS rebinding / TOCTOU)
 *  - redirects are refused (integration APIs must not redirect)
 *  - request timeout and response-size cap
 */

const BLOCKED_V4 = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
  ['255.255.255.255', 32],
];

const v4ToInt = (ip) => ip.split('.').reduce((acc, o) => (acc << 8) + Number(o), 0) >>> 0;

function isBlockedV4(ip) {
  const n = v4ToInt(ip);
  return BLOCKED_V4.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (n & mask) === (v4ToInt(base) & mask);
  });
}

function isBlockedV6(ip) {
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isBlockedV4(mapped[1]);
  const first = parseInt(lower.split(':')[0] || '0', 16);
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
  if ((first & 0xff00) === 0xff00) return true; // multicast
  if (lower.startsWith('64:ff9b:') || lower.startsWith('2001:db8:') || lower.startsWith('2002:')) return true;
  return false;
}

export function isPrivateAddress(ip) {
  const family = net.isIP(ip);
  if (family === 4) return isBlockedV4(ip);
  if (family === 6) return isBlockedV6(ip);
  return true;
}

const BLOCKED_HOSTNAMES = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain)$/i;

/** Static checks on a URL that the backend might call. Throws AppError on violation. */
export function assertPublicHttpUrl(rawUrl, { allowHttp = false } = {}) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new AppError(400, 'INVALID_URL', 'That doesn’t look like a valid link.');
  }
  if (!['https:', ...(allowHttp ? ['http:'] : [])].includes(url.protocol)) {
    throw new AppError(400, 'INVALID_URL', 'Only secure web links (https) are supported.');
  }
  if (url.username || url.password) throw new AppError(400, 'INVALID_URL', 'Links with embedded credentials are not allowed.');
  if (url.port && !['80', '443'].includes(url.port)) throw new AppError(400, 'INVALID_URL', 'Links with custom ports are not allowed.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) throw new AppError(400, 'INVALID_URL', 'Links must use a store domain name, not an IP address.');
  if (BLOCKED_HOSTNAMES.test(host) || !host.includes('.')) {
    throw new AppError(400, 'INVALID_URL', 'That link does not point to a public store.');
  }
  return url;
}

function guardedLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: options.family }];
    const bad = list.find((a) => isPrivateAddress(a.address));
    if (bad || list.length === 0) {
      const e = new Error(`Refusing to connect to non-public address for ${hostname}`);
      e.code = 'EPRIVATEADDR';
      return callback(e);
    }
    if (options.all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
}

/** Agent whose DNS lookups refuse non-public addresses at connect time (shared by every outbound fetch). */
export const guardedAgent = new Agent({
  connect: { lookup: guardedLookup, timeout: 5000 },
  headersTimeout: 10000,
  bodyTimeout: 10000,
});

/**
 * @param {string} url
 * @param {RequestInit & { timeoutMs?: number, maxBytes?: number, allowHttp?: boolean }} [opts]
 * @returns {Promise<{ status: number, headers: Headers, text: string, json: () => any }>}
 */
export async function safeFetch(url, opts = {}) {
  const { timeoutMs = 10000, maxBytes = 2 * 1024 * 1024, allowHttp = false, ...init } = opts;
  assertPublicHttpUrl(url, { allowHttp });
  let res;
  try {
    res = await undiciFetch(url, {
      ...init,
      redirect: 'error',
      dispatcher: guardedAgent,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const cause = err?.cause?.code || err?.code || err?.name;
    throw new IntegrationNetworkError(`Request to integration failed (${cause ?? 'network error'})`, cause);
  }
  const reader = res.body?.getReader();
  const chunks = [];
  let total = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new IntegrationNetworkError('Integration response exceeded size limit', 'ERESPONSETOOLARGE');
      }
      chunks.push(value);
    }
  }
  const text = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
  return {
    status: res.status,
    ok: res.ok,
    headers: res.headers,
    text,
    json() {
      try {
        return JSON.parse(text);
      } catch {
        throw new IntegrationNetworkError('Integration returned invalid JSON', 'EBADJSON');
      }
    },
  };
}

export class IntegrationNetworkError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'IntegrationNetworkError';
    this.causeCode = cause;
  }
}
