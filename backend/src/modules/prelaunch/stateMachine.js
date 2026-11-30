import { AppError } from '../../utils/errors.js';
import { audit } from '../audit/audit.js';
import { PRELAUNCH_TERMINAL, PrelaunchGroup } from './prelaunch.models.js';

/**
 * Pre-Launch Group lifecycle — demand collection only. No state here means a purchase, a payment,
 * an order or a reservation at the store.
 *
 *   OPEN ──► COMPLETED ──► STORE_OUTREACH ──► PARTNERSHIP_PENDING ──► PARTNER_APPROVED
 *    │       (target          (DealMate         (negotiating /            (store is an active,
 *    │        reached)         contacted         integrating)              eligible partner)
 *    │                         the store)                                        │
 *    ├─► EXPIRED                                                                  ▼
 *    └─► CANCELLED ◄── (any non-terminal state)                          REVALIDATION_REQUIRED
 *                                                                         │   ▲  (product, price, stock,
 *                                                                         ▼   │   fees re-checked through
 *                                                                  READY_FOR_CONFIRMATION   the partner integration)
 *
 * READY_FOR_CONFIRMATION means: final terms exist and each member must explicitly accept them.
 * Accepting sends the member to the normal partner group flow (address, holds, payment) — the
 * Pre-Launch Group itself never becomes payable. If the partnership ends, later states fall back
 * to PARTNERSHIP_PENDING and any final offer is withdrawn.
 *
 * "COMPLETED" only means the requested-units target was reached. It is not a purchase, the store has
 * not accepted anything and no money was collected.
 */
export const PRELAUNCH_TRANSITIONS = {
  OPEN: ['COMPLETED', 'EXPIRED', 'CANCELLED'],
  COMPLETED: ['STORE_OUTREACH', 'PARTNERSHIP_PENDING', 'PARTNER_APPROVED', 'CANCELLED'],
  STORE_OUTREACH: ['PARTNERSHIP_PENDING', 'PARTNER_APPROVED', 'CANCELLED'],
  PARTNERSHIP_PENDING: ['STORE_OUTREACH', 'PARTNER_APPROVED', 'CANCELLED'],
  PARTNER_APPROVED: ['REVALIDATION_REQUIRED', 'PARTNERSHIP_PENDING', 'CANCELLED'],
  REVALIDATION_REQUIRED: ['READY_FOR_CONFIRMATION', 'PARTNERSHIP_PENDING', 'CANCELLED'],
  READY_FOR_CONFIRMATION: ['REVALIDATION_REQUIRED', 'PARTNERSHIP_PENDING', 'CANCELLED'],
  CANCELLED: [],
  EXPIRED: [],
};

/** Statuses that count as "reached the target" for demand reporting. */
export const PRELAUNCH_REACHED = ['COMPLETED', 'STORE_OUTREACH', 'PARTNERSHIP_PENDING', 'PARTNER_APPROVED', 'REVALIDATION_REQUIRED', 'READY_FOR_CONFIRMATION'];
/** Statuses in which the group is being converted after the store became a partner. */
export const PRELAUNCH_CONVERTING = ['PARTNER_APPROVED', 'REVALIDATION_REQUIRED', 'READY_FOR_CONFIRMATION'];

export const canTransitionPrelaunch = (from, to) => PRELAUNCH_TRANSITIONS[from]?.includes(to) ?? false;

/** Atomic status move; fails if not allowed or if the group changed concurrently. */
export async function transitionPrelaunch(groupId, from, to, { actorType = 'system', actor, reason, set = {}, unset = {}, session } = {}) {
  if (!canTransitionPrelaunch(from, to)) {
    throw new AppError(409, 'INVALID_TRANSITION', `Pre-Launch Group cannot move from ${from} to ${to}.`);
  }
  const now = new Date();
  const update = {
    $set: { status: to, statusReason: reason ?? null, ...set },
    $push: { statusHistory: { $each: [{ status: to, at: now, actorType, reason: reason ?? undefined }], $slice: -50 } },
  };
  const $unset = { ...unset };
  if (from === 'OPEN') $unset.activeProductKey = 1; // the product can get a new recruiting group
  if (to === 'COMPLETED') update.$set.completedAt = now;
  if (PRELAUNCH_TERMINAL.includes(to)) update.$set.closedAt = now;
  if (Object.keys($unset).length) update.$unset = $unset;

  const group = await PrelaunchGroup.findOneAndUpdate({ _id: groupId, status: from }, update, { returnDocument: 'after', session });
  if (!group) throw new AppError(409, 'STALE_GROUP_STATE', 'This group changed while we were updating it. Please refresh.');
  await audit({ actorType, actor, action: 'prelaunch.transition', entityType: 'PrelaunchGroup', entityId: group._id, from, to, metadata: reason ? { reason } : undefined }, session);
  return group;
}
