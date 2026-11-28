import { logger } from '../../config/logger.js';
import { AppError, unavailable, unprocessable, unsupportedStore } from '../../utils/errors.js';
import { canonicalizeDealUrl } from '../../utils/url.js';
import { PermanentIntegrationError, TransientIntegrationError } from '../integrations/contract.js';
import { getAdapter } from '../integrations/registry.js';
import { evaluateReadiness, failedChecks } from '../stores/readiness.service.js';
import { publicStore, Store } from '../stores/store.model.js';
import { StoreIntegration } from '../stores/storeIntegration.model.js';
import { buildDealKey } from './dealIdentity.js';
import { offerFingerprint, validateOffer } from './pricing.js';
import { StoreDeal } from './storeDeal.model.js';

/**
 * Loads a store and its integration and asserts it is eligible for group buying.
 * Any failure surfaces as the same friendly "store isn't supported" message: customers don't need
 * to know whether a store is unknown, disconnected, unhealthy or suspended.
 */
export async function loadEligibleStore(storeOrId) {
  const store = storeOrId instanceof Store ? storeOrId : await Store.findById(storeOrId);
  if (!store) throw unsupportedStore('UNKNOWN_STORE');
  const integration = await StoreIntegration.findOne({ store: store._id }).select('+credentialsEnc +webhookSecretEnc');
  const readiness = evaluateReadiness(store, integration);
  if (!readiness.eligible) {
    logger.info({ store: String(store._id), failed: failedChecks(readiness) }, 'Store not eligible for group buying');
    throw unsupportedStore(store.groupBuyingEnabled ? 'NOT_READY' : 'GROUP_BUYING_DISABLED');
  }
  const adapter = getAdapter(store.platform);
  return { store, integration, adapter, ctx: { store, integration } };
}

/** Maps adapter failures to safe user-facing errors. */
export function integrationErrorToAppError(err, storeName) {
  if (err instanceof AppError) return err;
  if (err instanceof TransientIntegrationError) {
    return unavailable('INTEGRATION_UNAVAILABLE', `We couldn’t reach ${storeName} right now. Try again in a few minutes.`, { storeName });
  }
  if (err instanceof PermanentIntegrationError) {
    if (err.code === 'PRODUCT_NOT_FOUND') return new AppError(404, 'PRODUCT_NOT_FOUND', `We couldn’t find that product at ${storeName}.`, { storeName });
    return unprocessable(err.code === 'UNSUPPORTED_PRODUCT_TYPE' ? err.code : 'INTEGRATION_REJECTED', `${storeName} couldn’t provide this offer right now.`, { storeName });
  }
  logger.error({ err }, 'Unexpected integration error');
  return unavailable('INTEGRATION_UNAVAILABLE', `We couldn’t reach ${storeName} right now. Try again in a few minutes.`, { storeName });
}

export function publicProduct(product) {
  return {
    id: product.id,
    title: product.title,
    description: product.description ?? '',
    category: product.category ?? null,
    images: product.images ?? [],
    url: product.url ?? null,
    currency: product.currency,
    variants: product.variants.map((v) => ({
      id: v.id,
      title: v.title,
      options: v.options ?? {},
      price: v.price,
      available: Boolean(v.available),
      inventory: v.inventory ?? null,
      imageUrl: v.imageUrl ?? null,
    })),
  };
}

export function publicOffer(offer) {
  return {
    externalOfferId: offer.externalOfferId,
    title: offer.title,
    description: offer.description ?? '',
    currency: offer.currency,
    bundlePrice: offer.bundlePrice,
    components: offer.components.map((c) => ({
      key: c.key,
      title: c.title,
      quantity: c.quantity,
      unitAmount: c.unitAmount,
      variantIds: c.variantIds,
    })),
    maxUnitsPerMember: offer.maxUnitsPerMember ?? null,
    endsAt: offer.endsAt ?? null,
    taxesIncluded: offer.taxesIncluded,
    memberFees: offer.memberFees ?? [],
    conditions: offer.conditions ?? [],
  };
}

/**
 * Fetches the authoritative product and offers for a store product.
 * @returns {Promise<{ product, offers: Array<{ offer, dealKey, validation, fingerprint }> }>}
 */
export async function fetchAuthoritativeDeal(eligible, productId) {
  const { store, adapter, ctx } = eligible;
  try {
    const product = await adapter.getProduct(ctx, productId);
    const offers = await adapter.getActiveDeals(ctx, productId, product);
    return {
      product,
      offers: offers.map((offer) => ({
        offer,
        dealKey: buildDealKey({ platform: store.platform, storeId: store._id, productId: product.id, offerId: offer.externalOfferId }),
        validation: validateOffer(offer, product),
        fingerprint: offerFingerprint(offer),
      })),
    };
  } catch (err) {
    throw integrationErrorToAppError(err, store.name);
  }
}

/**
 * Resolves a pasted URL into authoritative deal information.
 * The pasted URL itself is never fetched: it is only parsed to identify a registered store and a
 * product reference, which is then looked up through the store's official integration API.
 */
export async function resolveDealUrl(rawUrl, { findActiveGroup } = {}) {
  const parsed = canonicalizeDealUrl(rawUrl);
  const store = await Store.findOne({ domains: parsed.host });
  if (!store) throw unsupportedStore('UNKNOWN_STORE');
  const eligible = await loadEligibleStore(store);
  const { adapter, ctx } = eligible;

  const match = adapter.matchProductUrl(parsed);
  if (!match) {
    throw unprocessable('NOT_A_PRODUCT_LINK', `That link doesn’t open a single product. Open the product page at ${store.name} and copy its link.`, { storeName: store.name });
  }

  let productId;
  try {
    productId = await adapter.resolveProductUrl(ctx, match);
  } catch (err) {
    throw integrationErrorToAppError(err, store.name);
  }
  if (!productId) throw new AppError(404, 'PRODUCT_NOT_FOUND', `We couldn’t find that product at ${store.name}.`, { storeName: store.name });

  const { product, offers } = await fetchAuthoritativeDeal(eligible, productId);
  if (offers.length === 0) {
    throw unprocessable('NO_GROUP_OFFER', `${store.name} doesn’t have a group offer for this product right now.`, { storeName: store.name });
  }

  const now = new Date();
  await StoreDeal.bulkWrite(
    offers.map(({ offer, dealKey, validation, fingerprint }) => ({
      updateOne: {
        filter: { dealKey },
        update: {
          $set: {
            store: store._id,
            platform: store.platform,
            externalProductId: product.id,
            externalOfferId: offer.externalOfferId,
            canonicalUrl: parsed.canonical,
            productTitle: product.title,
            offerTitle: offer.title,
            offerFingerprint: fingerprint,
            eligible: validation.eligible,
            problems: validation.problems.map(({ code, message }) => ({ code, message })),
            lastResolvedAt: now,
          },
        },
        upsert: true,
      },
    })),
  );

  const results = [];
  for (const o of offers) {
    results.push({
      dealKey: o.dealKey,
      offer: publicOffer(o.offer),
      fingerprint: o.fingerprint,
      eligible: o.validation.eligible,
      problems: o.validation.problems.map(({ code, message }) => ({ code, message })),
      existingGroup: findActiveGroup ? await findActiveGroup(o.dealKey) : null,
    });
  }

  return {
    canonicalUrl: parsed.canonical,
    store: publicStore(store),
    product: publicProduct(product),
    preselectedVariantId: match.variantId && product.variants.some((v) => v.id === match.variantId) ? match.variantId : null,
    offers: results,
  };
}
