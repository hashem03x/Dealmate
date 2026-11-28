import { AppError } from '../../utils/errors.js';
import { audit } from '../audit/audit.js';
import { GroupActivity } from './groupActivity.model.js';
import { GroupPost, TERMINAL_STATUSES } from './groupPost.model.js';

/**
 * Group lifecycle. Only backend services call `transitionGroup`; there is no API that accepts a
 * status from a client.
 *
 * Money and merchant orders are ordered so that neither side is exposed:
 *   1. every member's share is SECURED first (authorized, or captured if the provider can't authorize),
 *   2. only then are the linked merchant orders created,
 *   3. authorized shares are captured only after the merchant accepted every order.
 * A bundle is all-or-nothing: if any member fails to pay or any order is rejected, every order is
 * cancelled at the merchant and every secured share is voided or refunded.
 *
 *   OPEN ─► FULL ─► REVALIDATING ─► AWAITING_PAYMENT ─► AWAITING_MERCHANT_CONFIRMATION ─► PAID ─► PROCESSING
 *    │       │          │                 │                       │                                  │
 *    │       │          ▼                 ▼                       ▼                                  ▼
 *    │       │       REJECTED     CANCELLED / REFUND_PENDING   REJECTED / REFUND_PENDING   PARTIALLY_SHIPPED ─► SHIPPED
 *    │       └─► CANCELLED (payments never opened in time)                                             │          │
 *    ├─► EXPIRED / CANCELLED / REJECTED                                                                ▼          ▼
 *    │                                                                                       PARTIALLY_DELIVERED ─► COMPLETED
 *    REFUND_PENDING ─► REFUNDED                                                                (every order delivered)
 *
 * Deal lock: `activeDealKey` (unique) is held from OPEN until the purchase is resolved — PAID, or any
 * outcome where no purchase happens (REFUND_PENDING or a terminal state). Only then can another group
 * for the same deal start, so two groups never compete for the same bundle and stock.
 */
export const TRANSITIONS = {
  OPEN: ['FULL', 'EXPIRED', 'CANCELLED', 'REJECTED'],
  FULL: ['REVALIDATING', 'CANCELLED', 'REJECTED'],
  REVALIDATING: ['AWAITING_PAYMENT', 'REJECTED', 'FULL'],
  AWAITING_PAYMENT: ['AWAITING_MERCHANT_CONFIRMATION', 'CANCELLED', 'REFUND_PENDING'],
  AWAITING_MERCHANT_CONFIRMATION: ['PAID', 'REJECTED', 'REFUND_PENDING', 'CANCELLED'],
  PAID: ['PROCESSING', 'REFUND_PENDING'],
  PROCESSING: ['PARTIALLY_SHIPPED', 'SHIPPED', 'PARTIALLY_DELIVERED', 'COMPLETED', 'REFUND_PENDING'],
  PARTIALLY_SHIPPED: ['SHIPPED', 'PARTIALLY_DELIVERED', 'COMPLETED'],
  SHIPPED: ['PARTIALLY_DELIVERED', 'COMPLETED'],
  PARTIALLY_DELIVERED: ['COMPLETED'],
  REFUND_PENDING: ['REFUNDED'],
  COMPLETED: [],
  EXPIRED: [],
  CANCELLED: [],
  REJECTED: [],
  REFUNDED: [],
};

/** Statuses at which the deal lock is released (purchase resolved, or no purchase will happen). */
export const DEAL_LOCK_RELEASED_AT = ['PAID', 'REFUND_PENDING', ...TERMINAL_STATUSES];

export const canTransition = (from, to) => TRANSITIONS[from]?.includes(to) ?? false;

/**
 * Atomically moves a group from `from` to `to`. Fails if the transition is not allowed or if the group
 * is no longer in `from` (concurrent change).
 *
 * @returns {Promise<import('mongoose').Document>} the updated group
 */
export async function transitionGroup(groupId, from, to, { actorType = 'system', actor, reason, set = {}, session } = {}) {
  if (!canTransition(from, to)) {
    throw new AppError(409, 'INVALID_TRANSITION', `Group cannot move from ${from} to ${to}.`);
  }
  const update = { $set: { status: to, statusReason: reason ?? null, ...set } };
  if (DEAL_LOCK_RELEASED_AT.includes(to)) update.$unset = { activeDealKey: 1 };
  if (TERMINAL_STATUSES.includes(to)) update.$set.closedAt = new Date();
  if (to === 'FULL') update.$set.fullAt = new Date();

  const group = await GroupPost.findOneAndUpdate({ _id: groupId, status: from }, update, { returnDocument: 'after', session });
  if (!group) throw new AppError(409, 'STALE_GROUP_STATE', 'This group changed while we were updating it. Please refresh.');

  await audit(
    { actorType, actor, action: 'group.transition', entityType: 'GroupPost', entityId: group._id, from, to, metadata: reason ? { reason } : undefined },
    session,
  );
  await GroupActivity.create([{ group: group._id, type: 'STATUS_CHANGED', status: to, message: reason }], { session });
  return group;
}
