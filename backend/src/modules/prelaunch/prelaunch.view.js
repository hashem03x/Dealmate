import { publicUser } from '../users/user.model.js';

/** Public views. No member contact details, addresses or payment data exist in these records. */

export function publicExternalStore(store) {
  if (!store) return null;
  return {
    domain: store.domain,
    name: store.name,
    logoUrl: store.logoUrl ?? null,
    partnershipStatus: store.partnershipStatus,
    isPartner: store.partnershipStatus === 'ACTIVE_PARTNER',
  };
}

export function publicPrelaunchProduct(p) {
  if (!p) return null;
  return {
    id: String(p._id),
    url: p.canonicalUrl,
    title: p.title,
    description: p.description ?? '',
    imageUrl: p.imageUrl ?? null,
    expectedPrice: p.expectedPrice?.amount ? { amount: p.expectedPrice.amount, currency: p.expectedPrice.currency } : null,
    options: (p.options ?? []).map((o) => ({ name: o.name, values: [...o.values] })),
    notes: p.notes ?? '',
    detailsSource: p.detailsSource,
    // true only after DealMate operations reviewed the details. Even then, price and availability are
    // not guaranteed until the store partners with DealMate.
    detailsReviewed: p.detailsStatus === 'REVIEWED',
  };
}

function publicFinalOffer(f) {
  if (!f?.revalidatedAt) return null;
  return {
    partnerProductUrl: f.partnerProductUrl,
    title: f.title ?? null,
    currency: f.currency,
    bundlePrice: f.bundlePrice,
    bundleQuantity: f.bundleQuantity,
    unitPriceFrom: f.unitPriceFrom,
    unitPriceTo: f.unitPriceTo,
    memberFees: (f.memberFees ?? []).map((x) => ({ code: x.code, label: x.label, amount: x.amount })),
    priceChanged: Boolean(f.priceChanged),
    shippingNote: f.shippingNote ?? '',
    terms: f.terms ?? '',
    revalidatedAt: f.revalidatedAt,
  };
}

export function publicPrelaunchGroup(g, { store, product, creator } = {}) {
  return {
    id: String(g._id),
    kind: 'PRE_LAUNCH',
    status: g.status,
    statusReason: g.statusReason ?? null,
    blockedReason: g.blockedReason ?? null,
    store: store ? publicExternalStore(store) : { domain: g.snapshot?.storeDomain ?? null, name: g.snapshot?.storeName ?? null, logoUrl: null, partnershipStatus: 'NOT_CONTACTED', isPartner: false },
    product: product ? publicPrelaunchProduct(product) : { id: String(g.product), url: null, title: g.snapshot?.title ?? '', description: '', imageUrl: g.snapshot?.imageUrl ?? null, expectedPrice: null, options: [], notes: '', detailsSource: 'MANUAL', detailsReviewed: false },
    creator: publicUser(creator),
    requiredQuantity: g.requiredQuantity,
    requestedQuantity: g.requestedQuantity,
    remainingQuantity: Math.max(0, g.requiredQuantity - g.requestedQuantity),
    confirmedQuantity: g.confirmedQuantity,
    memberCount: g.memberCount,
    expiresAt: g.expiresAt,
    completedAt: g.completedAt ?? null,
    createdAt: g.createdAt,
    // Only shown while members are asked to accept it.
    finalOffer: g.status === 'READY_FOR_CONFIRMATION' ? publicFinalOffer(g.finalOffer) : null,
    // Stated explicitly so no client can mistake a Pre-Launch Group for a purchasable one.
    purchasable: false,
  };
}

export function prelaunchMemberView(m) {
  return {
    id: String(m._id),
    role: m.role,
    status: m.status,
    lines: m.lines.map((l) => ({ options: l.options.map((o) => ({ name: o.name, value: o.value })), label: l.label ?? '', quantity: l.quantity })),
    quantity: m.quantity,
    note: m.note ?? '',
    decision: m.decision?.status ?? 'PENDING',
    joinedAt: m.createdAt,
  };
}
