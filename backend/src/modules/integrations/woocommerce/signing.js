import { hmacHex, randomToken, sha256, timingSafeEqualStr } from '../../../utils/crypto.js';

/**
 * Request signing shared by DealMate and the DealMate for WooCommerce plugin (both directions).
 *
 *   string-to-sign = METHOD \n PATH_WITH_QUERY \n TIMESTAMP \n NONCE \n hex(sha256(body))
 *   signature      = hex(HMAC-SHA256(secret, string-to-sign))
 *
 * Headers: X-DealMate-Timestamp (unix seconds), X-DealMate-Nonce, X-DealMate-Signature.
 * Receivers reject timestamps outside ±5 minutes and nonces seen within that window.
 */
export const MAX_SKEW_SECONDS = 300;

export function stringToSign({ method, path, timestamp, nonce, body }) {
  return [method.toUpperCase(), path, String(timestamp), nonce, sha256(body ?? '')].join('\n');
}

export function signRequest(secret, { method, path, body }) {
  const timestamp = Math.floor(Date.now() / 1000);
  const nonce = randomToken(16);
  const signature = hmacHex(secret, stringToSign({ method, path, timestamp, nonce, body }));
  return { 'x-dealmate-timestamp': String(timestamp), 'x-dealmate-nonce': nonce, 'x-dealmate-signature': signature };
}

export function verifySignature(secret, { method, path, body, headers }, { now = Date.now() } = {}) {
  const ts = Number(headers['x-dealmate-timestamp']);
  const nonce = headers['x-dealmate-nonce'];
  const sig = headers['x-dealmate-signature'];
  if (!secret || !Number.isFinite(ts) || typeof nonce !== 'string' || typeof sig !== 'string') return false;
  if (Math.abs(now / 1000 - ts) > MAX_SKEW_SECONDS) return false;
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(nonce)) return false;
  return timingSafeEqualStr(hmacHex(secret, stringToSign({ method, path, timestamp: ts, nonce, body })), sig);
}
