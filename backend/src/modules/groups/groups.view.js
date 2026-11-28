import { publicStore, Store } from '../stores/store.model.js';
import { publicUser, User } from '../users/user.model.js';

/** Public statuses grouped for filtering and display. */
export const STATUS_GROUPS = {
  open: ['OPEN'],
  filled: ['FULL', 'REVALIDATING', 'AWAITING_PAYMENT', 'AWAITING_MERCHANT_CONFIRMATION', 'PAID', 'PROCESSING', 'PARTIALLY_SHIPPED', 'SHIPPED', 'PARTIALLY_DELIVERED', 'COMPLETED'],
  ended: ['COMPLETED', 'EXPIRED', 'CANCELLED', 'REJECTED', 'REFUND_PENDING', 'REFUNDED'],
};

/** Serialises a group for public consumption (feed + detail). Contains no member PII. */
export function publicGroup(group, { store, creator } = {}) {
  const unitAmounts = group.components.map((c) => c.unitAmount);
  return {
    id: String(group._id),
    status: group.status,
    statusReason: group.statusReason ?? null,
    blockedReason: group.blockedReason ?? null,
    store: publicStore(store),
    creator: publicUser(creator),
    product: {
      externalProductId: group.product.externalProductId,
      title: group.product.title,
      description: group.product.description ?? '',
      category: group.product.category ?? null,
      images: group.product.images ?? [],
      url: group.product.url ?? null,
      variants: (group.product.variants ?? []).map((v) => ({
        id: v.id,
        title: v.title,
        options: v.options ?? {},
        price: v.price,
        imageUrl: v.imageUrl ?? null,
      })),
    },
    offer: {
      externalOfferId: group.offer.externalOfferId,
      title: group.offer.title,
      description: group.offer.description ?? '',
      conditions: group.offer.conditions ?? [],
      currency: group.offer.currency,
      bundlePrice: group.offer.bundlePrice,
      taxesIncluded: Boolean(group.offer.taxesIncluded),
      memberFees: group.offer.memberFees ?? [],
      maxUnitsPerMember: group.offer.maxUnitsPerMember ?? null,
      endsAt: group.offer.endsAt ?? null,
    },
    components: group.components.map((c) => ({
      key: c.key,
      title: c.title,
      requiredQuantity: c.requiredQuantity,
      unitAmount: c.unitAmount,
      variantIds: c.variantIds,
      openQuantity: c.openQuantity,
      reservedQuantity: c.reservedQuantity,
      confirmedQuantity: c.confirmedQuantity,
    })),
    requiredQuantity: group.requiredQuantity,
    reservedQuantity: group.reservedQuantity,
    confirmedQuantity: group.confirmedQuantity,
    remainingQuantity: group.requiredQuantity - group.confirmedQuantity - group.reservedQuantity,
    memberCount: group.memberCount,
    unitPriceFrom: Math.min(...unitAmounts),
    unitPriceTo: Math.max(...unitAmounts),
    expiresAt: group.expiresAt,
    fullAt: group.fullAt ?? null,
    fulfillment: group.fulfillment?.total ? { total: group.fulfillment.total, shipped: group.fulfillment.shipped, delivered: group.fulfillment.delivered, cancelled: group.fulfillment.cancelled } : null,
    createdAt: group.createdAt,
  };
}

/** Loads the stores/creators for many groups in two queries. */
export async function hydrateGroups(groups) {
  const storeIds = [...new Set(groups.map((g) => String(g.store)))];
  const userIds = [...new Set(groups.map((g) => String(g.creator)))];
  const [stores, users] = await Promise.all([
    Store.find({ _id: { $in: storeIds } }),
    User.find({ _id: { $in: userIds } }).select('displayName avatarPath'),
  ]);
  const sMap = new Map(stores.map((s) => [String(s._id), s]));
  const uMap = new Map(users.map((u) => [String(u._id), u]));
  return groups.map((g) => publicGroup(g, { store: sMap.get(String(g.store)), creator: uMap.get(String(g.creator)) }));
}

export function memberSummary(member) {
  return {
    id: String(member._id),
    role: member.role,
    status: member.status,
    lines: member.lines.map((l) => ({
      componentKey: l.componentKey,
      componentTitle: l.componentTitle ?? null,
      variantId: l.variantId,
      variantTitle: l.variantTitle ?? null,
      options: l.options ?? {},
      quantity: l.quantity,
      unitAmount: l.unitAmount,
      lineAmount: l.lineAmount,
    })),
    quantity: member.quantity,
    itemsAmount: member.itemsAmount,
    fees: member.fees ?? [],
    feesAmount: member.feesAmount,
    totalAmount: member.totalAmount,
    currency: member.currency,
    paymentStatus: member.paymentStatus,
    confirmedAt: member.confirmedAt ?? null,
  };
}

export function reservationSummary(r) {
  return {
    id: String(r._id),
    groupId: String(r.group),
    status: r.status,
    lines: r.lines.map((l) => ({
      componentKey: l.componentKey,
      componentTitle: l.componentTitle ?? null,
      variantId: l.variantId,
      variantTitle: l.variantTitle ?? null,
      quantity: l.quantity,
      unitAmount: l.unitAmount,
      lineAmount: l.lineAmount,
    })),
    quantity: r.quantity,
    quote: {
      itemsAmount: r.quote.itemsAmount,
      fees: r.quote.fees ?? [],
      feesAmount: r.quote.feesAmount,
      totalAmount: r.quote.totalAmount,
      currency: r.quote.currency,
    },
    expiresAt: r.expiresAt,
  };
}
