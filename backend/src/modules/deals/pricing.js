import { sha256 } from '../../utils/crypto.js';

/**
 * Provider-independent offer validation and member price allocation.
 *
 * Model: a merchant offer (bundle) consists of components. Each component declares how many units the
 * bundle contains and the authoritative allocated price per unit, as configured by the merchant in
 * their integration. The bundle is eligible only if
 *
 *     Σ component.quantity × component.unitAmount === bundlePrice      (exactly, in minor units)
 *
 * A member's share is the sum of the allocated unit amounts of the units they take, plus explicitly
 * disclosed per-member fees. DealMate never derives, rounds or redistributes prices itself: if the
 * merchant's numbers don't reconcile, the offer is not eligible for group buying.
 */

export const OFFER_PROBLEMS = {
  OFFER_INACTIVE: 'This offer is no longer active at the store.',
  OFFER_NOT_STARTED: 'This offer hasn’t started yet.',
  OFFER_ENDED: 'This offer has ended.',
  CURRENCY_MISMATCH: 'The offer currency doesn’t match the store’s product prices.',
  NO_COMPONENTS: 'The store hasn’t defined what this bundle contains.',
  BUNDLE_TOO_SMALL: 'A group offer needs at least two units.',
  INVALID_QUANTITY: 'The bundle quantities defined by the store are invalid.',
  INVALID_AMOUNT: 'The store hasn’t defined a valid price for every bundle item.',
  ALLOCATION_MISMATCH: 'The per-item prices defined by the store don’t add up to the bundle price.',
  UNKNOWN_VARIANT: 'The bundle references product options that no longer exist.',
  PRICE_ABOVE_LIST: 'A bundle item is priced above the store’s regular price.',
  TAXES_NOT_DETERMINABLE: 'Taxes for this offer can’t be determined up front.',
  INVALID_FEE: 'The store’s fees for this offer are invalid.',
  OUT_OF_STOCK: 'Not enough stock is available to complete this bundle.',
  PRODUCT_INACTIVE: 'This product is not available at the store.',
  UNSUPPORTED_PRODUCT_TYPE: 'This kind of product (gift card, subscription or app-built bundle) can’t be shared on DealMate.',
};

const isNonNegInt = (n) => Number.isSafeInteger(n) && n >= 0;
const isPosInt = (n) => Number.isSafeInteger(n) && n > 0;

/**
 * @param {import('../integrations/contract.js').NormalizedOffer} offer
 * @param {import('../integrations/contract.js').NormalizedProduct} product
 * @returns {{ eligible: boolean, problems: Array<{ code: string, message: string }> }}
 */
export function validateOffer(offer, product, { now = new Date() } = {}) {
  const problems = [];
  const fail = (code, extra) => problems.push({ code, message: OFFER_PROBLEMS[code], ...(extra ? { detail: extra } : {}) });

  if (!product?.active) fail('PRODUCT_INACTIVE');
  if (product?.unsupportedType) fail('UNSUPPORTED_PRODUCT_TYPE', product.unsupportedType);
  if (!offer?.active) fail('OFFER_INACTIVE');
  if (offer?.startsAt && new Date(offer.startsAt) > now) fail('OFFER_NOT_STARTED');
  if (offer?.endsAt && new Date(offer.endsAt) <= now) fail('OFFER_ENDED');
  if (!offer || offer.currency !== product?.currency) fail('CURRENCY_MISMATCH');
  if (offer?.taxesIncluded !== true) fail('TAXES_NOT_DETERMINABLE');

  const components = Array.isArray(offer?.components) ? offer.components : [];
  if (components.length === 0) fail('NO_COMPONENTS');

  const variantsById = new Map((product?.variants ?? []).map((v) => [v.id, v]));
  let total = 0;
  let units = 0;
  let amountsValid = true;
  const keys = new Set();

  for (const c of components) {
    if (!isPosInt(c.quantity) || !c.key || keys.has(c.key)) {
      fail('INVALID_QUANTITY', c.key);
      amountsValid = false;
      continue;
    }
    keys.add(c.key);
    if (!isNonNegInt(c.unitAmount)) {
      fail('INVALID_AMOUNT', c.key);
      amountsValid = false;
      continue;
    }
    units += c.quantity;
    total += c.quantity * c.unitAmount;
    if (!Array.isArray(c.variantIds) || c.variantIds.length === 0) fail('UNKNOWN_VARIANT', c.key);
    let stock = 0;
    let untracked = false;
    for (const vid of c.variantIds ?? []) {
      const v = variantsById.get(vid);
      if (!v) {
        fail('UNKNOWN_VARIANT', `${c.key}:${vid}`);
        continue;
      }
      if (v.unsupportedType) fail('UNSUPPORTED_PRODUCT_TYPE', `${c.key}:${vid}`);
      if (c.unitAmount > v.price) fail('PRICE_ABOVE_LIST', `${c.key}:${vid}`);
      if (v.available) {
        if (v.inventory === null || v.inventory === undefined) untracked = true;
        else stock += Math.max(0, v.inventory);
      }
    }
    if (!untracked && stock < c.quantity) fail('OUT_OF_STOCK', c.key);
  }

  if (components.length && units < 2) fail('BUNDLE_TOO_SMALL');
  if (!isNonNegInt(offer?.bundlePrice)) fail('INVALID_AMOUNT', 'bundlePrice');
  else if (amountsValid && components.length && total !== offer.bundlePrice) fail('ALLOCATION_MISMATCH');

  for (const f of offer?.memberFees ?? []) {
    if (!isNonNegInt(f.amount) || !f.code || !f.label) fail('INVALID_FEE', f.code);
  }

  return { eligible: problems.length === 0, problems: dedupe(problems) };
}

function dedupe(problems) {
  const seen = new Set();
  return problems.filter((p) => {
    const k = `${p.code}:${p.detail ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Stable fingerprint of everything that affects what members pay. Used for change detection. */
export function offerFingerprint(offer) {
  const canonical = {
    currency: offer.currency,
    bundlePrice: offer.bundlePrice,
    taxesIncluded: offer.taxesIncluded,
    maxUnitsPerMember: offer.maxUnitsPerMember ?? null,
    components: [...offer.components]
      .map((c) => ({ key: c.key, quantity: c.quantity, unitAmount: c.unitAmount, variantIds: [...c.variantIds].sort() }))
      .sort((a, b) => a.key.localeCompare(b.key)),
    memberFees: [...(offer.memberFees ?? [])]
      .map((f) => ({ code: f.code, amount: f.amount }))
      .sort((a, b) => a.code.localeCompare(b.code)),
  };
  return sha256(JSON.stringify(canonical));
}

export class AllocationError extends Error {
  constructor(code, message, params) {
    super(message);
    this.code = code;
    this.params = params;
  }
}

/**
 * Calculates a member's allocated amount for a selection.
 *
 * @param {{ components: Array<{ key, title?, unitAmount, variantIds, requiredQuantity?, quantity? }>, memberFees?: any[], currency: string, maxUnitsPerMember?: number|null }} offer
 *   offer or group snapshot
 * @param {Array<{ componentKey: string, variantId: string, quantity: number }>} selection
 * @param {Map<string, { title: string, options?: object }>} [variantInfo]
 */
export function allocateMemberShare(offer, selection, variantInfo = new Map()) {
  if (!Array.isArray(selection) || selection.length === 0) {
    throw new AllocationError('EMPTY_SELECTION', 'Choose at least one item.');
  }
  const byKey = new Map(offer.components.map((c) => [c.key, c]));
  const merged = new Map();
  for (const s of selection) {
    const comp = byKey.get(s.componentKey);
    if (!comp) throw new AllocationError('UNKNOWN_COMPONENT', 'That item is not part of this bundle.');
    if (!comp.variantIds.includes(s.variantId)) throw new AllocationError('VARIANT_NOT_ELIGIBLE', 'That option is not part of this bundle.');
    if (!isPosInt(s.quantity)) throw new AllocationError('INVALID_QUANTITY', 'Quantities must be whole numbers above zero.');
    const k = `${s.componentKey}|${s.variantId}`;
    merged.set(k, { componentKey: s.componentKey, variantId: s.variantId, quantity: (merged.get(k)?.quantity ?? 0) + s.quantity });
  }

  const lines = [...merged.values()].map((l) => {
    const comp = byKey.get(l.componentKey);
    const info = variantInfo.get(l.variantId);
    return {
      componentKey: l.componentKey,
      componentTitle: comp.title ?? null,
      variantId: l.variantId,
      variantTitle: info?.title ?? null,
      options: info?.options ?? {},
      quantity: l.quantity,
      unitAmount: comp.unitAmount,
      lineAmount: comp.unitAmount * l.quantity,
    };
  });

  const quantity = lines.reduce((s, l) => s + l.quantity, 0);
  if (offer.maxUnitsPerMember && quantity > offer.maxUnitsPerMember) {
    throw new AllocationError('MEMBER_LIMIT', `Each member can take up to ${offer.maxUnitsPerMember} items in this offer.`, { max: offer.maxUnitsPerMember });
  }
  const itemsAmount = lines.reduce((s, l) => s + l.lineAmount, 0);
  const fees = (offer.memberFees ?? []).map((f) => ({ code: f.code, label: f.label, amount: f.amount }));
  const feesAmount = fees.reduce((s, f) => s + f.amount, 0);
  return { lines, quantity, itemsAmount, fees, feesAmount, totalAmount: itemsAmount + feesAmount, currency: offer.currency };
}

/** Units requested per component for a selection (after merging). */
export function quantitiesByComponent(lines) {
  const out = {};
  for (const l of lines) out[l.componentKey] = (out[l.componentKey] ?? 0) + l.quantity;
  return out;
}

/**
 * Checks that the members' allocations of a full group add up to the merchant's bundle total plus
 * disclosed per-member fees.
 */
export function reconcileGroup({ bundlePrice, memberFees = [] }, members) {
  const items = members.reduce((s, m) => s + m.itemsAmount, 0);
  const fees = members.reduce((s, m) => s + m.feesAmount, 0);
  const expectedFees = members.length * memberFees.reduce((s, f) => s + f.amount, 0);
  return { ok: items === bundlePrice && fees === expectedFees, items, fees, expectedItems: bundlePrice, expectedFees };
}
