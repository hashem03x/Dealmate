/**
 * External deal identity: platform + DealMate store + platform product id + platform offer id.
 *
 * - Derived from authoritative ids returned by the integration, never from the pasted URL, so
 *   tracking parameters, locale prefixes, collection paths and variant query strings cannot create
 *   separate deals.
 * - Includes the offer id, so two different bundle promotions on the same product stay distinct.
 */
export function buildDealKey({ platform, storeId, productId, offerId }) {
  if (!platform || !storeId || !productId || !offerId) throw new Error('Incomplete deal identity');
  const enc = (v) => encodeURIComponent(String(v));
  return `v1:${platform}:${String(storeId)}:${enc(productId)}:${enc(offerId)}`;
}
