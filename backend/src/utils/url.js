import { assertPublicHttpUrl } from './safeFetch.js';
import { AppError } from './errors.js';

/** Query parameters that never contribute to deal identity. */
const TRACKING_PARAMS = new Set([
  'fbclid', 'gclid', 'dclid', 'gbraid', 'wbraid', 'msclkid', 'ttclid', 'twclid', 'li_fat_id', 'igshid',
  'mc_cid', 'mc_eid', 'ref', 'ref_src', 'referrer', 'source', 'src', 'sscid', 'srsltid', 'spm',
  '_pos', '_sid', '_ss', '_psq', '_kx', 'pr_prod_strat', 'pr_rec_id', 'pr_rec_pid', 'pr_ref_pid', 'pr_seq',
  'campaign', 'affiliate', 'aff', 'share', 'si',
]);

export const normalizeHostname = (hostname) => hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');

/**
 * Produces a canonical form of a pasted deal URL: lower-cased host without www, no fragment,
 * no tracking params, sorted remaining params, collapsed slashes and no trailing slash.
 * The canonical URL is used for display and as a resolver input – never as the deal identity itself.
 */
export function canonicalizeDealUrl(rawUrl) {
  const input = String(rawUrl ?? '').trim();
  if (!input || input.length > 2048) throw new AppError(400, 'INVALID_URL', 'Paste the full link to the product page.');
  const url = assertPublicHttpUrl(/^https?:\/\//i.test(input) ? input : `https://${input}`, { allowHttp: true });
  url.protocol = 'https:';
  url.hash = '';
  url.port = '';
  const kept = [...url.searchParams.entries()]
    .filter(([k]) => !TRACKING_PARAMS.has(k.toLowerCase()) && !/^utm_/i.test(k))
    .sort(([a], [b]) => a.localeCompare(b));
  url.search = '';
  for (const [k, v] of kept) url.searchParams.append(k, v);
  let path;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    throw new AppError(400, 'INVALID_URL', 'That doesn’t look like a valid link.');
  }
  path = path.replace(/\/{2,}/g, '/');
  if (path.length > 1) path = path.replace(/\/+$/, '');
  url.pathname = path.toLowerCase();
  const host = normalizeHostname(url.hostname);
  return {
    host,
    path: url.pathname,
    params: Object.fromEntries(kept),
    canonical: `https://${host}${url.pathname}${url.search}`,
  };
}
