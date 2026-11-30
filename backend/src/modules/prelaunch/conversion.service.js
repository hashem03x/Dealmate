import { badRequest, conflict, notFound, unprocessable } from '../../utils/errors.js';
import { canonicalizeDealUrl } from '../../utils/url.js';
import { audit } from '../audit/audit.js';
import { fetchAuthoritativeDeal, integrationErrorToAppError, loadEligibleStore } from '../deals/deals.service.js';
import { notifyMany } from '../notifications/notifications.service.js';
import { evaluateReadiness, failedChecks } from '../stores/readiness.service.js';
import { Store } from '../stores/store.model.js';
import { StoreIntegration } from '../stores/storeIntegration.model.js';
import { cleanText } from './metadata.js';
import { ExternalStore, PARTNERSHIP_STATUSES, PrelaunchGroup, PrelaunchMember, PrelaunchProduct, PrelaunchReport } from './prelaunch.models.js';
import { closePrelaunchGroup, syncGroupWithStore } from './prelaunch.service.js';
import { PRELAUNCH_REACHED, transitionPrelaunch } from './stateMachine.js';

/**
 * Partner conversion (operations only). The order is fixed and nothing here takes money or places
 * an order:
 *   1. the external store's partnership status is updated (audited);
 *   2. ACTIVE_PARTNER requires a linked DealMate store that is eligible for group buying — i.e. it
 *      passed the existing verification, integration, health, capability and approval checks — and
 *      whose verified domains include this store's domain;
 *   3. reached-target groups follow the partnership status (PARTNER_APPROVED);
 *   4. operations mark groups for revalidation and revalidate each through the partner's official
 *      integration (product, current price, stock, fees) and record shipping terms;
 *   5. members are notified and must each accept the final offer; accepting only sends them to the
 *      normal partner group flow.
 */

const memberIds = async (groupId) => (await PrelaunchMember.find({ group: groupId, status: 'ACTIVE' }).select('user')).map((m) => m.user);

async function loadExternalStore(id) {
  const s = await ExternalStore.findById(id);
  if (!s) throw notFound('Store');
  return s;
}

async function assertEligiblePartner(store, partnerStoreId) {
  const partner = await Store.findById(partnerStoreId);
  if (!partner) throw unprocessable('PARTNER_STORE_NOT_FOUND', 'Choose the DealMate store this store connected as.');
  const integration = await StoreIntegration.findOne({ store: partner._id });
  const readiness = evaluateReadiness(partner, integration);
  if (!readiness.eligible) {
    throw unprocessable('PARTNER_NOT_ELIGIBLE', 'That DealMate store isn’t active for group buying yet (verification, integration, health checks and approval must all pass).', { failed: failedChecks(readiness) });
  }
  // The domain must come from the partner's verified platform connection, not from anyone's claim.
  if (!partner.domains.includes(store.domain)) {
    throw unprocessable('PARTNER_DOMAIN_MISMATCH', `${partner.name}’s verified store domains don’t include ${store.domain}.`, { domains: partner.domains });
  }
  return partner;
}

export async function updateExternalStore(admin, storeId, patch) {
  const store = await loadExternalStore(storeId);
  const changes = {};
  if (patch.name !== undefined) changes.name = cleanText(patch.name, 120) ?? store.domain;
  if (patch.logoUrl !== undefined) changes.logoUrl = patch.logoUrl ?? undefined;
  if (patch.notes !== undefined) changes.notes = patch.notes ?? undefined;

  const from = store.partnershipStatus;
  if (patch.partnerStoreId !== undefined) changes.partnerStore = patch.partnerStoreId ?? undefined;
  const nextStatus = patch.partnershipStatus ?? from;
  if (!PARTNERSHIP_STATUSES.includes(nextStatus)) throw badRequest('INVALID_STATUS', 'Unknown partnership status.');
  if (nextStatus === 'ACTIVE_PARTNER') {
    const partnerId = changes.partnerStore !== undefined ? changes.partnerStore : store.partnerStore;
    if (!partnerId) throw unprocessable('PARTNER_STORE_REQUIRED', 'Link the DealMate store this store connected as before marking it an active partner.');
    await assertEligiblePartner(store, partnerId);
  }
  if (nextStatus !== from) {
    changes.partnershipStatus = nextStatus;
    changes.partnershipChangedAt = new Date();
    changes.partnershipChangedBy = admin._id;
  }

  let blockedNow = false;
  if (patch.blocked !== undefined && patch.blocked !== store.blocked) {
    changes.blocked = patch.blocked;
    changes.blockedReason = patch.blocked ? (patch.blockedReason ?? 'Blocked by DealMate.') : undefined;
    blockedNow = patch.blocked;
  }

  Object.assign(store, changes);
  await store.save();
  if (changes.partnershipStatus) {
    await audit({ actorType: 'admin', actor: admin._id, action: 'prelaunch.store.partnership', entityType: 'ExternalStore', entityId: store._id, from, to: nextStatus, metadata: store.partnerStore ? { partnerStore: String(store.partnerStore) } : undefined });
  }
  if (changes.blocked !== undefined) {
    await audit({ actorType: 'admin', actor: admin._id, action: changes.blocked ? 'prelaunch.store.block' : 'prelaunch.store.unblock', entityType: 'ExternalStore', entityId: store._id, metadata: changes.blocked ? { reason: changes.blockedReason } : undefined });
  }
  if (changes.name || changes.logoUrl !== undefined || changes.notes !== undefined || (changes.partnerStore !== undefined && !changes.partnershipStatus)) {
    await audit({ actorType: 'admin', actor: admin._id, action: 'prelaunch.store.update', entityType: 'ExternalStore', entityId: store._id });
  }

  if (blockedNow) {
    const open = await PrelaunchGroup.find({ externalStore: store._id, status: 'OPEN' });
    for (const g of open) await closePrelaunchGroup(g, 'CANCELLED', { actorType: 'admin', actor: admin._id, reason: 'DealMate stopped Pre-Launch Groups for this store.', reasonCode: 'BLOCKED' });
  }
  if (changes.partnershipStatus) {
    const groups = await PrelaunchGroup.find({ externalStore: store._id, status: { $in: PRELAUNCH_REACHED } });
    for (const g of groups) await syncGroupWithStore(g, store, { actor: admin._id });
  }
  return store;
}

export async function updatePrelaunchProduct(admin, productId, patch) {
  const product = await PrelaunchProduct.findById(productId);
  if (!product) throw notFound('Product');
  const changed = [];
  for (const key of ['title', 'description', 'imageUrl', 'notes']) {
    if (patch[key] !== undefined) {
      product[key] = patch[key] ?? undefined;
      changed.push(key);
    }
  }
  if (patch.expectedPrice !== undefined) {
    product.expectedPrice = patch.expectedPrice ?? undefined;
    changed.push('expectedPrice');
  }
  if (patch.reviewed !== undefined) {
    product.detailsStatus = patch.reviewed ? 'REVIEWED' : 'UNVERIFIED';
    product.reviewedAt = patch.reviewed ? new Date() : undefined;
    product.reviewedBy = patch.reviewed ? admin._id : undefined;
    changed.push('reviewed');
  }
  let blockedNow = false;
  if (patch.blocked !== undefined && patch.blocked !== product.blocked) {
    product.blocked = patch.blocked;
    product.blockedReason = patch.blocked ? (patch.blockedReason ?? 'Blocked by DealMate.') : undefined;
    blockedNow = patch.blocked;
    changed.push('blocked');
  }
  if (patch.resolveReports) changed.push('reports');
  await product.save();
  if (patch.resolveReports) {
    await PrelaunchReport.updateMany({ product: product._id, status: 'OPEN' }, { $set: { status: 'RESOLVED' } });
  }
  await audit({ actorType: 'admin', actor: admin._id, action: 'prelaunch.product.update', entityType: 'PrelaunchProduct', entityId: product._id, metadata: { fields: changed } });

  // Keep card snapshots in sync with reviewed details.
  if (changed.includes('title') || changed.includes('imageUrl')) {
    await PrelaunchGroup.updateMany({ product: product._id }, { $set: { 'snapshot.title': product.title, 'snapshot.imageUrl': product.imageUrl } });
  }
  if (blockedNow) {
    const open = await PrelaunchGroup.find({ product: product._id, status: 'OPEN' });
    for (const g of open) await closePrelaunchGroup(g, 'CANCELLED', { actorType: 'admin', actor: admin._id, reason: 'DealMate removed this product link.', reasonCode: 'BLOCKED' });
  }
  return product;
}

/** Manual status moves operations may make. Partner/revalidation states have their own actions. */
const MANUAL_TARGETS = new Set(['STORE_OUTREACH', 'PARTNERSHIP_PENDING', 'CANCELLED']);

export async function adminSetGroupStatus(admin, groupId, { to, reason }) {
  const group = await PrelaunchGroup.findById(groupId);
  if (!group) throw notFound('Group');
  if (!MANUAL_TARGETS.has(to)) throw badRequest('INVALID_TRANSITION', 'Use the partnership and revalidation actions for this step.');
  if (to === 'CANCELLED') return closePrelaunchGroup(group, 'CANCELLED', { actorType: 'admin', actor: admin._id, reason, reasonCode: 'ADMIN_CANCELLED' });
  return transitionPrelaunch(group._id, group.status, to, { actorType: 'admin', actor: admin._id, reason });
}

/** Marks partner-approved (or already confirmed) groups as needing a fresh check of product and terms. */
export async function markForRevalidation(admin, groupId) {
  const group = await PrelaunchGroup.findById(groupId);
  if (!group) throw notFound('Group');
  const store = await ExternalStore.findById(group.externalStore);
  if (store?.partnershipStatus !== 'ACTIVE_PARTNER') throw conflict('STORE_NOT_PARTNER', 'Only groups of an active partner store can be revalidated.');
  if (!['PARTNER_APPROVED', 'READY_FOR_CONFIRMATION'].includes(group.status)) {
    throw conflict('GROUP_NOT_APPROVED', 'Only partner-approved groups can be marked for revalidation.');
  }
  const wasReady = group.status === 'READY_FOR_CONFIRMATION';
  const moved = await transitionPrelaunch(group._id, group.status, 'REVALIDATION_REQUIRED', {
    actorType: 'admin',
    actor: admin._id,
    reason: 'Product, price, availability and terms must be checked again.',
    set: { blockedReason: null, confirmedQuantity: 0 },
    unset: wasReady ? { finalOffer: 1 } : {},
  });
  if (wasReady) await PrelaunchMember.updateMany({ group: group._id, status: 'ACTIVE' }, { $set: { 'decision.status': 'PENDING' }, $unset: { 'decision.at': 1 } });
  return moved;
}

export async function markStoreForRevalidation(admin, storeId) {
  const store = await loadExternalStore(storeId);
  if (store.partnershipStatus !== 'ACTIVE_PARTNER') throw conflict('STORE_NOT_PARTNER', 'Only groups of an active partner store can be revalidated.');
  const groups = await PrelaunchGroup.find({ externalStore: store._id, status: 'PARTNER_APPROVED' }).select('_id');
  let marked = 0;
  for (const g of groups) {
    try {
      await markForRevalidation(admin, g._id);
      marked++;
    } catch (err) {
      if (err?.code !== 'STALE_GROUP_STATE') throw err;
    }
  }
  return marked;
}

async function block(admin, group, code, message, details = {}) {
  await PrelaunchGroup.updateOne({ _id: group._id, status: 'REVALIDATION_REQUIRED' }, { $set: { blockedReason: code, statusReason: message } });
  await audit({ actorType: 'admin', actor: admin._id, action: 'prelaunch.revalidation_blocked', entityType: 'PrelaunchGroup', entityId: group._id, to: code, metadata: details });
  await notifyMany(await memberIds(group._id), {
    type: 'PRELAUNCH_REVALIDATION_BLOCKED',
    params: { productTitle: group.snapshot?.title, storeName: group.snapshot?.storeName, reason: code },
    title: 'Your Pre-Launch Group is on hold',
    body: `${group.snapshot?.title}: ${message} Nothing was charged and no order was placed.`,
    link: `/prelaunch/${group._id}`,
    dedupeKey: `prelaunch-blocked:${group._id}:${code}:${group.statusHistory?.length ?? 0}`,
  });
  return { ok: false, code, message, details };
}

/**
 * Revalidates one group against the partner's live, authoritative data. On any problem the group
 * stays REVALIDATION_REQUIRED with a blockedReason and members are told why.
 */
export async function revalidateGroup(admin, groupId, input) {
  const group = await PrelaunchGroup.findById(groupId);
  if (!group) throw notFound('Group');
  if (group.status !== 'REVALIDATION_REQUIRED') throw conflict('GROUP_NOT_REVALIDATING', 'Mark this group for revalidation first.');
  const store = await ExternalStore.findById(group.externalStore);
  if (store?.partnershipStatus !== 'ACTIVE_PARTNER' || !store.partnerStore) throw conflict('STORE_NOT_PARTNER', 'Only groups of an active partner store can be revalidated.');
  if (input.shippingConfirmed !== true) throw badRequest('SHIPPING_NOT_CONFIRMED', 'Confirm the shipping and fulfilment arrangement with the store first.');

  let eligible;
  try {
    eligible = await loadEligibleStore(store.partnerStore);
  } catch {
    return block(admin, group, 'PARTNER_NOT_READY', 'The store’s DealMate connection isn’t ready yet.');
  }
  const parsed = canonicalizeDealUrl(input.partnerProductUrl);
  if (!eligible.store.domains.includes(parsed.host)) {
    throw unprocessable('PARTNER_DOMAIN_MISMATCH', 'Use a product link from the partner store’s own domain.', { domains: eligible.store.domains });
  }
  const match = eligible.adapter.matchProductUrl(parsed);
  if (!match) throw unprocessable('NOT_A_PRODUCT_LINK', 'That link doesn’t open a single product at the partner store.');

  let productId;
  try {
    productId = await eligible.adapter.resolveProductUrl(eligible.ctx, match);
  } catch (err) {
    const e = integrationErrorToAppError(err, eligible.store.name);
    if (e.status === 404) return block(admin, group, 'PRODUCT_UNAVAILABLE', 'The store no longer offers this product.');
    throw e;
  }
  if (!productId) return block(admin, group, 'PRODUCT_UNAVAILABLE', 'The store no longer offers this product.');

  let deal;
  try {
    deal = await fetchAuthoritativeDeal(eligible, productId);
  } catch (err) {
    if (err?.status === 404) return block(admin, group, 'PRODUCT_UNAVAILABLE', 'The store no longer offers this product.');
    throw err;
  }
  const candidates = deal.offers.filter((o) => (input.externalOfferId ? o.offer.externalOfferId === input.externalOfferId : true));
  const found = candidates.find((o) => o.validation.eligible) ?? candidates[0];
  if (!found) return block(admin, group, 'NO_GROUP_OFFER', 'The store has no group offer for this product yet.');
  if (!found.validation.eligible) {
    const outOfStock = found.validation.problems.every((p) => p.code === 'OUT_OF_STOCK');
    return block(admin, group, outOfStock ? 'OUT_OF_STOCK' : 'OFFER_NOT_ELIGIBLE', outOfStock ? 'The product is out of stock at the store.' : 'The store’s offer can’t be used for a group right now.', { problems: found.validation.problems.map((p) => p.code) });
  }
  const { offer } = found;

  // Actual available quantity: untracked inventory counts as available; tracked inventory is summed.
  const variantIds = new Set(offer.components.flatMap((c) => c.variantIds));
  let availableUnits = 0;
  let untracked = false;
  for (const v of deal.product.variants) {
    if (!variantIds.has(v.id) || !v.available) continue;
    if (v.inventory === null || v.inventory === undefined) untracked = true;
    else availableUnits += Math.max(0, v.inventory);
  }
  if (!untracked && availableUnits < group.requestedQuantity) {
    return block(admin, group, availableUnits === 0 ? 'OUT_OF_STOCK' : 'INSUFFICIENT_STOCK', availableUnits === 0 ? 'The product is out of stock at the store.' : `The store has only ${availableUnits} of the ${group.requestedQuantity} requested items.`, { availableUnits, requested: group.requestedQuantity });
  }

  const unitAmounts = offer.components.map((c) => c.unitAmount);
  const unitPriceFrom = Math.min(...unitAmounts);
  const unitPriceTo = Math.max(...unitAmounts);
  const product = await PrelaunchProduct.findById(group.product);
  const expected = product?.expectedPrice?.amount ? product.expectedPrice : null;
  const priceChanged = Boolean(expected && (expected.currency !== offer.currency || unitPriceTo > expected.amount));
  if (priceChanged && input.acceptPriceChange !== true) {
    return block(admin, group, 'PRICE_CHANGED', 'The store’s current price differs from the price members saw.', { expected, currency: offer.currency, unitPriceFrom, unitPriceTo });
  }

  const finalOffer = {
    partnerStore: eligible.store._id,
    partnerProductUrl: parsed.canonical,
    externalOfferId: offer.externalOfferId,
    offerFingerprint: found.fingerprint,
    title: offer.title,
    currency: offer.currency,
    bundlePrice: offer.bundlePrice,
    bundleQuantity: offer.components.reduce((s, c) => s + c.quantity, 0),
    unitPriceFrom,
    unitPriceTo,
    memberFees: offer.memberFees ?? [],
    availableUnits: untracked ? null : availableUnits,
    priceChanged,
    shippingNote: cleanText(input.shippingNote, 500),
    terms: cleanText(input.terms, 1000) ?? undefined,
    revalidatedAt: new Date(),
    revalidatedBy: admin._id,
  };
  const ready = await transitionPrelaunch(group._id, 'REVALIDATION_REQUIRED', 'READY_FOR_CONFIRMATION', {
    actorType: 'admin',
    actor: admin._id,
    reason: 'Revalidated with the partner store. Each member must accept the final offer.',
    set: { finalOffer, blockedReason: null, confirmedQuantity: 0 },
  });
  await PrelaunchMember.updateMany({ group: group._id, status: 'ACTIVE' }, { $set: { 'decision.status': 'PENDING' }, $unset: { 'decision.at': 1 } });
  await audit({ actorType: 'admin', actor: admin._id, action: 'prelaunch.revalidated', entityType: 'PrelaunchGroup', entityId: group._id, metadata: { offer: offer.externalOfferId, currency: offer.currency, unitPriceFrom, unitPriceTo, priceChanged, availableUnits: finalOffer.availableUnits } });
  await notifyMany(await memberIds(group._id), {
    type: 'PRELAUNCH_FINAL_OFFER',
    params: { productTitle: group.snapshot?.title, storeName: eligible.store.name, priceChanged },
    title: 'Final offer ready — your answer is needed',
    body: `${group.snapshot?.title}: ${eligible.store.name} confirmed the product. Review the final price and terms and choose whether to continue. Nothing is charged until you join and pay through the partner group.`,
    link: `/prelaunch/${group._id}`,
    dedupeKey: `prelaunch-final-offer:${group._id}:${finalOffer.revalidatedAt.getTime()}`,
  });
  return { ok: true, group: ready };
}
