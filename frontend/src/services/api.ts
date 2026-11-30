/**
 * Fetch-based API client. The access token lives in memory only; the refresh token is an httpOnly
 * cookie scoped to /api/auth on the API's host.
 *
 * The API may be on another origin than the web app (production: VITE_DEV_API_ORIGIN). Every call,
 * including the refresh, then goes to that origin with credentials so the browser stores and sends the
 * refresh cookie; otherwise a reload or an expired access token silently logs the user out.
 *
 * Refresh tokens rotate and the server treats a reused token as theft (whole session revoked), so
 * refreshes must never overlap:
 *  - within a tab, concurrent 401s share one in-flight refresh;
 *  - across tabs, refreshes are serialised with the Web Locks API — each tab refreshes with the
 *    cookie the previous tab just rotated, so no token is ever presented twice.
 */

export class ApiError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown> & { fields?: Record<string, string> };

  constructor(status: number, code: string, message: string, details?: ApiError['details']) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Origin of the DealMate API (and its Socket.IO endpoint). Empty = same origin as the web app (dev proxy). */
export const API_ORIGIN: string = import.meta.env.VITE_DEV_API_ORIGIN ?? '';
/** Cookies must be sent explicitly when the API is on another origin. */
const CREDENTIALS: RequestCredentials = API_ORIGIN ? 'include' : 'same-origin';

let accessToken: string | null = null;
const SESSION_HINT = 'dm_has_session';
type SessionListener = (event: 'expired') => void;
const listeners = new Set<SessionListener>();

export const getAccessToken = () => accessToken;
export function setAccessToken(token: string | null) {
  accessToken = token;
  try {
    // Non-secret hint so visitors without a session don't trigger a pointless refresh request.
    if (token) localStorage.setItem(SESSION_HINT, '1');
    else localStorage.removeItem(SESSION_HINT);
  } catch {
    /* storage unavailable */
  }
}
export const hasSessionHint = () => {
  try {
    return localStorage.getItem(SESSION_HINT) === '1';
  } catch {
    return true; // can't tell: try the cookie
  }
};
export function onSessionEvent(fn: SessionListener) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

let inflight: Promise<{ ok: boolean; user?: unknown }> | null = null;

async function doRefresh(): Promise<{ ok: boolean; user?: unknown }> {
  const res = await fetch(`${API_ORIGIN}/api/auth/refresh`, { method: 'POST', credentials: CREDENTIALS }).catch(() => null);
  if (!res) return { ok: false, network: true } as { ok: boolean };
  if (!res.ok) {
    setAccessToken(null);
    return { ok: false };
  }
  const body = await res.json();
  setAccessToken(body.accessToken);
  return { ok: true, user: body.user };
}

/** Exchanges the refresh cookie for a new access token. Single-flight per tab, serialised across tabs. */
export function refreshSession(): Promise<{ ok: boolean; user?: unknown }> {
  inflight ??= (async () => {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    return locks ? locks.request('dealmate-refresh', doRefresh) : doRefresh();
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

export const newIdempotencyKey = () =>
  (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '');

interface RequestOptions {
  method?: string;
  body?: unknown;
  idempotencyKey?: string;
  signal?: AbortSignal;
  formData?: FormData;
}

export async function api<T>(path: string, opts: RequestOptions = {}, retried = false): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;

  const method = opts.method ?? (opts.body !== undefined || opts.formData ? 'POST' : 'GET');
  // Never queue or replay writes: joining, creating and paying need a live connection.
  if (method !== 'GET' && typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ApiError(0, 'OFFLINE', 'You are offline. Connect to the internet and try again.');
  }

  let res: Response;
  try {
    res = await fetch(`${API_ORIGIN}/api${path}`, {
      method,
      headers,
      body: opts.formData ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
      credentials: CREDENTIALS,
      signal: opts.signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK', 'You appear to be offline. Check your connection and try again.');
  }

  if (res.status === 401 && !retried && !path.startsWith('/auth/') && accessToken) {
    const r = await refreshSession();
    if (r.ok) return api<T>(path, opts, true);
    for (const l of listeners) l('expired');
  }
  if (res.status === 204) return undefined as T;

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error;
    throw new ApiError(res.status, e?.code ?? 'UNKNOWN', e?.message ?? 'Something went wrong. Please try again.', e?.details);
  }
  return data as T;
}

/** Downloads an authenticated file (e.g. an admin CSV export) and hands it to the browser. */
export async function apiDownload(path: string, filename: string, retried = false): Promise<void> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  let res: Response;
  try {
    res = await fetch(`${API_ORIGIN}/api${path}`, { headers, credentials: CREDENTIALS });
  } catch {
    throw new ApiError(0, 'NETWORK', 'You appear to be offline. Check your connection and try again.');
  }
  if (res.status === 401 && !retried && accessToken) {
    const r = await refreshSession();
    if (r.ok) return apiDownload(path, filename, true);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.error?.code ?? 'UNKNOWN', data?.error?.message ?? 'Something went wrong. Please try again.', data?.error?.details);
  }
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

/** Resolves relative asset paths (uploads, sandbox images) against the API origin. */
export function assetUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  if (/^https?:\/\//.test(url)) return url;
  const base = import.meta.env.VITE_ASSET_ORIGIN ?? '';
  return `${base}${url}`;
}
