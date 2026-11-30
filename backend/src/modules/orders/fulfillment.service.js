import crypto from 'node:crypto';
import { config } from '../../config/env.js';
import { withTransaction } from '../../config/db.js';
import { logger } from '../../config/logger.js';
import { addressLine2, deliveryNote } from '../../utils/address.js';
import { audit } from '../audit/audit.js';
import { calculateCommission, Commission } from '../commissions/commission.model.js';
import { fetchAuthoritativeDeal } from '../deals/deals.service.js';
import { reconcileGroup } from '../deals/pricing.js';
import { GroupMember } from '../groups/groupMember.model.js';
import { GroupPost } from '../groups/groupPost.model.js';
import { broadcastProgress, classifyOffer, closeGroup } from '../groups/groups.service.js';
import { transitionGroup } from '../groups/stateMachine.js';
import { PermanentIntegrationError, TransientIntegrationError } from '../integrations/contract.js';
import { getAdapter } from '../integrations/registry.js';
import { notify, notifyMany } from '../notifications/notifications.service.js';
import { Payment } from '../payments/payment.models.js';
import { cancelOpenPayments, requestCapture, requestRefund, SECURED_STATUSES } from '../payments/payments.service.js';
import { paymentsAvailable } from '../payments/providers/index.js';
import { Shipment } from '../shipments/shipment.model.js';
import { evaluateReadiness } from '../stores/readiness.service.js';
import { Store } from '../stores/store.model.js';
import { StoreIntegration } from '../stores/storeIntegration.model.js';
import { isPrelaunchGroupId } from '../prelaunch/guards.js';
import { CustomerOrder, GroupOrder } from './order.models.js';

/**
 * Group purchase orchestration (see groups/stateMachine.js for the full diagram).
 *
 *   FULL                            payments must be available; otherwise wait (bounded) with a visible reason
 *   REVALIDATING                    offer, prices and stock re-checked; per-member CustomerOrders created locally
 *   AWAITING_PAYMENT                each member secures their own share (authorize, or capture if the provider
 *                                   cannot authorize). NO merchant order exists yet.
 *   AWAITING_MERCHANT_CONFIRMATION  linked merchant orders created; when all are accepted, authorized shares
 *                                   are captured; when all are captured, merchant orders are marked paid
 *   PAID → PROCESSING → … → COMPLETED (every remaining order delivered)
 *
 * All-or-nothing: the bundle price needs every unit, so any payment failure, payment deadline or
 * merchant rejection cancels every merchant order and voids/refunds every secured share.
 */

const WORKER_ID = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
const LOCK_MS = 2 * 60_000;
const MAX_ATTEMPTS = 10;
const SYNC_STALE_MS = 30 * 60_000;

export const ACTIONABLE_STATUSES = [
  'FULL',
  'REVALIDATING',
  'AWAITING_PAYMENT',
  'AWAITING_MERCHANT_CONFIRMATION',
  'PAID',
  'PROCESSING',
  'PARTIALLY_SHIPPED',
  'SHIPPED',
  'PARTIALLY_DELIVERED',
  'REFUND_PENDING',
];

/** Store context for orders that already exist. Fulfilment of placed orders continues even if the
 *  store later stops being eligible for *new* groups. */
export async function loadStoreContext(storeId) {
  const store = await Store.findById(storeId);
  const integration = await StoreIntegration.findOne({ store: storeId }).select('+credentialsEnc +webhookSecretEnc');
  const adapter = store ? getAdapter(store.platform) : null;
  if (!store || !integration || !adapter) throw new TransientIntegrationError('NO_CONTEXT', 'Store integration unavailable');
  return { store, integration, adapter, ctx: { store, integration } };
}

const memberUserIds = async (groupId) => (await GroupMember.find({ group: groupId, status: 'ACTIVE' }).select('user')).map((m) => m.user);

async function scheduleRetry(group, err) {
  const attempts = (group.lifecycle?.attempts ?? 0) + 1;
  const delay = Math.min(30_000 * 2 ** (attempts - 1), 30 * 60_000);
  await GroupPost.updateOne(
    { _id: group._id },
    { $set: { 'lifecycle.attempts': attempts, 'lifecycle.nextAttemptAt': new Date(Date.now() + delay), 'lifecycle.lastError': String(err?.message ?? err).slice(0, 300) } },
  );
  return attempts;
}

const resetRetry = (groupId) =>
  GroupPost.updateOne({ _id: groupId }, { $set: { 'lifecycle.attempts': 0 }, $unset: { 'lifecycle.nextAttemptAt': 1, 'lifecycle.lastError': 1 } });

// ---------------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------------

/** Advances one group as far as it can go right now. Safe to call concurrently from many workers. */
export async function advanceGroup(groupId) {
  // Purchase orchestration never runs for Pre-Launch Groups (demand collection only).
  if (await isPrelaunchGroupId(groupId)) return null;
  const now = new Date();
  const group = await GroupPost.findOneAndUpdate(
    {
      _id: groupId,
      status: { $in: ACTIONABLE_STATUSES },
      $and: [
        { $or: [{ 'lifecycle.lockedUntil': null }, { 'lifecycle.lockedUntil': { $lt: now } }] },
        { $or: [{ 'lifecycle.nextAttemptAt': null }, { 'lifecycle.nextAttemptAt': { $lte: now } }] },
      ],
    },
    { $set: { 'lifecycle.lockedUntil': new Date(now.getTime() + LOCK_MS), 'lifecycle.lockOwner': WORKER_ID } },
    { returnDocument: 'after' },
  );
  if (!group) return null;
  try {
    let current = group;
    for (let i = 0; i < 8 && current && ACTIONABLE_STATUSES.includes(current.status); i++) {
      const before = current.status;
      current = await step(current);
      if (!current || current.status === before) break;
    }
    return current;
  } catch (err) {
    logger.error({ err, group: String(groupId) }, 'Lifecycle step failed');
    await scheduleRetry(group, err);
    return null;
  } finally {
    await GroupPost.updateOne({ _id: groupId, 'lifecycle.lockOwner': WORKER_ID }, { $unset: { 'lifecycle.lockedUntil': 1, 'lifecycle.lockOwner': 1 } });
    await broadcastProgress(groupId);
  }
}

async function step(group) {
  switch (group.status) {
    case 'FULL':
      return handleFull(group);
    case 'REVALIDATING':
      return handleRevalidating(group);
    case 'AWAITING_PAYMENT':
      return handleAwaitingPayment(group);
    case 'AWAITING_MERCHANT_CONFIRMATION':
      return handleMerchantConfirmation(group);
    case 'PAID':
      return transitionGroup(group._id, 'PAID', 'PROCESSING', { reason: 'Orders sent to the store for fulfilment.' });
    case 'PROCESSING':
    case 'PARTIALLY_SHIPPED':
    case 'SHIPPED':
    case 'PARTIALLY_DELIVERED':
      return handleShipping(group);
    case 'REFUND_PENDING':
      return handleRefundPending(group);
    default:
      return group;
  }
}

// ---------------------------------------------------------------------------------------------------
// FULL → REVALIDATING (or CANCELLED when payments never opened in time)
// ---------------------------------------------------------------------------------------------------

async function handleFull(group) {
  if (paymentsAvailable()) {
    return transitionGroup(group._id, 'FULL', 'REVALIDATING', { reason: 'Re-checking the offer with the store.', set: { blockedReason: null } });
  }
  // Nobody can pay yet, so no merchant order is created. The group keeps the deal lock, but only for
  // a bounded time so a deal is never blocked indefinitely.
  const waitedMs = Date.now() - new Date(group.fullAt ?? group.updatedAt).getTime();
  if (waitedMs > config.FULL_GROUP_MAX_WAIT_HOURS * 3600_000) {
    return closeGroup(group, 'CANCELLED', {
      from: 'FULL',
      reason: 'Checkout didn’t open in time for this group.',
      notifyType: 'GROUP_CANCELLED',
      params: { reason: 'PAYMENTS_UNAVAILABLE' },
      title: 'Group cancelled',
      body: `${group.product.title}: checkout didn’t open in time, so the group was cancelled. You weren’t charged.`,
    });
  }
  if (group.blockedReason !== 'PAYMENTS_UNAVAILABLE') {
    await GroupPost.updateOne({ _id: group._id }, { $set: { blockedReason: 'PAYMENTS_UNAVAILABLE' } });
  }
  return group;
}

// ---------------------------------------------------------------------------------------------------
// REVALIDATING → AWAITING_PAYMENT | REJECTED
// ---------------------------------------------------------------------------------------------------

async function rejectGroup(group, from, reason, reasonCode, { notifyType = 'GROUP_REJECTED' } = {}) {
  const g = await transitionGroup(group._id, from, 'REJECTED', { reason });
  await notifyMany(await memberUserIds(group._id), {
    type: notifyType,
    params: { productTitle: group.product.title, storeName: group.storeName, reason: reasonCode },
    title: 'Group couldn’t be completed',
    body: `${group.product.title}: ${reason} You weren’t charged.`,
    link: `/groups/${group._id}`,
    dedupeKey: `group-rejected:${group._id}`,
  });
  return g;
}

async function handleRevalidating(group) {
  const sc = await loadStoreContext(group.store);
  const readiness = evaluateReadiness(sc.store, sc.integration);
  if (!readiness.eligible) {
    const attempts = await scheduleRetry(group, new Error('Store integration not ready'));
    if (attempts >= MAX_ATTEMPTS) return rejectGroup(group, 'REVALIDATING', 'The store is no longer available on DealMate.', 'STORE_UNAVAILABLE');
    return group;
  }

  let deal;
  try {
    deal = await fetchAuthoritativeDeal(sc, group.product.externalProductId);
  } catch (err) {
    if (err?.status === 404) return rejectGroup(group, 'REVALIDATING', 'The store removed this product.', 'PRODUCT_REMOVED');
    const attempts = await scheduleRetry(group, err);
    if (attempts >= MAX_ATTEMPTS) return rejectGroup(group, 'REVALIDATING', 'The store didn’t respond.', 'STORE_UNRESPONSIVE');
    return group;
  }
  const found = deal.offers.find((o) => o.offer.externalOfferId === group.offer.externalOfferId);
  if (classifyOffer(group, found) === 'changed') {
    return rejectGroup(group, 'REVALIDATING', 'The store changed or ended this offer.', 'OFFER_CHANGED');
  }

  const members = await GroupMember.find({ group: group._id, status: 'ACTIVE' }).select('+shippingAddress').populate('user', 'displayName email phone');
  const need = new Map();
  for (const m of members) for (const l of m.lines) need.set(l.variantId, (need.get(l.variantId) ?? 0) + l.quantity);
  for (const v of deal.product.variants) {
    const n = need.get(v.id);
    if (n && (!v.available || (v.inventory !== null && v.inventory !== undefined && v.inventory < n))) {
      return rejectGroup(group, 'REVALIDATING', `${v.title} is no longer in stock.`, 'OUT_OF_STOCK');
    }
  }

  const rec = reconcileGroup({ bundlePrice: group.offer.bundlePrice, memberFees: group.offer.memberFees }, members);
  if (!rec.ok) {
    await audit({ actorType: 'system', action: 'group.reconciliation_failed', entityType: 'GroupPost', entityId: group._id, metadata: rec });
    return rejectGroup(group, 'REVALIDATING', 'The prices couldn’t be reconciled with the store.', 'RECONCILIATION_FAILED');
  }

  const deadline = new Date(Date.now() + config.PAYMENT_WINDOW_HOURS * 3600_000);
  const { next, orders } = await withTransaction(async (session) => {
    const [go] = await GroupOrder.create(
      [
        {
          group: group._id,
          store: group.store,
          status: 'AWAITING_PAYMENT',
          currency: group.offer.currency,
          bundlePrice: group.offer.bundlePrice,
          itemsAmount: rec.items,
          feesAmount: rec.fees,
          totalAmount: rec.items + rec.fees,
          reconciled: true,
          customerOrderCount: members.length,
          statusHistory: [{ status: 'AWAITING_PAYMENT', source: 'system' }],
        },
      ],
      { session },
    );
    // Local DealMate records only — nothing is sent to the merchant until every share is secured.
    const created = await CustomerOrder.create(
      members.map((m) => {
        const { sourceAddressId, ...address } = m.shippingAddress?.toObject?.() ?? m.shippingAddress ?? {};
        return {
          groupOrder: go._id,
          group: group._id,
          member: m._id,
          user: m.user._id,
          store: group.store,
          status: 'AWAITING_PAYMENT',
          statusHistory: [{ status: 'AWAITING_PAYMENT', source: 'system' }],
          product: { externalProductId: group.product.externalProductId, title: group.product.title, imageUrl: group.product.images?.[0] },
          offer: { externalOfferId: group.offer.externalOfferId, title: group.offer.title },
          lines: m.lines,
          currency: m.currency,
          itemsAmount: m.itemsAmount,
          fees: m.fees,
          feesAmount: m.feesAmount,
          totalAmount: m.totalAmount,
          shippingAddress: address,
          contact: { name: address.recipientName ?? m.user.displayName, email: m.user.email, phone: address.phone ?? m.user.phone },
        };
      }),
      { session, ordered: true },
    );
    const g = await transitionGroup(group._id, 'REVALIDATING', 'AWAITING_PAYMENT', {
      reason: 'Offer confirmed. Each member can now pay their share.',
      set: { paymentDeadline: deadline },
      session,
    });
    return { next: g, orders: created };
  });
  await resetRetry(group._id);
  for (const co of orders) {
    await notify(co.user, {
      type: 'PAYMENT_REQUIRED',
      params: { productTitle: group.product.title, deadline: deadline.toISOString(), amount: co.totalAmount, currency: co.currency },
      title: 'Pay your share to lock in the deal',
      body: `${group.product.title}: pay before ${deadline.toUTCString()} to keep your spot.`,
      link: `/orders/${co._id}`,
      dedupeKey: `payment-required:${co._id}`,
    });
  }
  return next;
}

// ---------------------------------------------------------------------------------------------------
// Abort (all-or-nothing)
// ---------------------------------------------------------------------------------------------------

/** Cancels all of the group's orders that exist at the merchant. Returns true once every one is cancelled. */
async function cancelMerchantOrders(sc, orders, reason) {
  let allDone = true;
  for (const co of orders) {
    if (['CANCELLED', 'MERCHANT_REJECTED', 'REFUNDED'].includes(co.status)) continue;
    if (!co.externalOrderId) {
      co.pushStatus('CANCELLED', 'system', reason);
      await co.save();
      continue;
    }
    try {
      await sc.adapter.cancelOrder(sc.ctx, co.externalOrderId, { reason });
      co.pushStatus('CANCELLED', 'system', reason);
      await co.save();
    } catch (err) {
      allDone = false;
      co.submission.lastError = `cancel: ${String(err.message).slice(0, 280)}`;
      await co.save();
      logger.error({ err, order: String(co._id) }, 'Failed to cancel merchant order');
    }
  }
  return allDone;
}

/**
 * Stops a purchase that can't complete. Merchant orders are cancelled first; then every open or
 * authorized payment is voided and every captured payment is refunded.
 */
async function abortPurchase(group, { reason, reasonCode, merchantRejected = false }) {
  const sc = await loadStoreContext(group.store);
  const orders = await CustomerOrder.find({ group: group._id });
  const done = await cancelMerchantOrders(sc, orders, reason);
  if (!done) {
    await scheduleRetry(group, new Error('Pending merchant cancellations'));
    return group;
  }
  await cancelOpenPayments(group._id);
  const captured = await Payment.find({ group: group._id, status: 'CAPTURED' });
  for (const p of captured) await requestRefund(p, { reasonKey: 'group-aborted', reason });
  for (const co of orders.filter((o) => captured.some((p) => String(p.customerOrder) === String(o._id)))) {
    co.pushStatus('REFUND_PENDING', 'system', reason);
    await co.save();
  }

  const to = captured.length ? 'REFUND_PENDING' : merchantRejected ? 'REJECTED' : 'CANCELLED';
  await GroupOrder.updateOne(
    { group: group._id },
    { $set: { status: captured.length ? 'REFUNDING' : merchantRejected ? 'FAILED' : 'CANCELLED' }, $push: { statusHistory: { status: to, source: 'system', note: reason } } },
  );
  const g = await transitionGroup(group._id, group.status, to, { reason });
  await notifyMany(await memberUserIds(group._id), {
    type: merchantRejected ? 'MERCHANT_REJECTED' : captured.length ? 'REFUND_STATUS' : 'GROUP_CANCELLED',
    params: { productTitle: group.product.title, storeName: group.storeName, reason: reasonCode, refunding: captured.length > 0 },
    title: merchantRejected ? `${group.storeName} couldn’t accept the group order` : 'Group cancelled',
    body: `${group.product.title}: ${reason}${captured.length ? ' Anyone who paid is being refunded.' : ' You weren’t charged.'}`,
    link: `/groups/${group._id}`,
    dedupeKey: `group-aborted:${group._id}`,
  });
  return g;
}

// ---------------------------------------------------------------------------------------------------
// AWAITING_PAYMENT → AWAITING_MERCHANT_CONFIRMATION | CANCELLED | REFUND_PENDING
// ---------------------------------------------------------------------------------------------------

async function handleAwaitingPayment(group) {
  const orders = await CustomerOrder.find({ group: group._id });
  const secured = await Payment.find({ group: group._id, status: { $in: SECURED_STATUSES } });
  const securedOrders = new Set(secured.map((p) => String(p.customerOrder)));
  const allSecured = orders.length > 0 && orders.every((o) => securedOrders.has(String(o._id)));

  if (!allSecured) {
    if (group.paymentDeadline && group.paymentDeadline <= new Date()) {
      return abortPurchase(group, { reason: 'Not everyone paid before the deadline.', reasonCode: 'PAYMENT_DEADLINE' });
    }
    return group;
  }

  // Every share is secured: now (and only now) the merchant orders may be created.
  await CustomerOrder.updateMany(
    { group: group._id, status: 'AWAITING_PAYMENT' },
    { $set: { status: 'PENDING_SUBMISSION' }, $push: { statusHistory: { status: 'PENDING_SUBMISSION', at: new Date(), source: 'system' } } },
  );
  await GroupOrder.updateOne({ group: group._id }, { $set: { status: 'SUBMITTING' }, $push: { statusHistory: { status: 'SUBMITTING', source: 'system' } } });
  return transitionGroup(group._id, 'AWAITING_PAYMENT', 'AWAITING_MERCHANT_CONFIRMATION', { reason: 'Every member’s share is secured. Placing orders with the store.' });
}

// ---------------------------------------------------------------------------------------------------
// AWAITING_MERCHANT_CONFIRMATION → PAID | REJECTED | CANCELLED | REFUND_PENDING
// ---------------------------------------------------------------------------------------------------

async function submitCustomerOrder(sc, group, co) {
  co.submission.attempts += 1;
  co.submission.lastAttemptAt = new Date();
  try {
    const result = await sc.adapter.createCustomerOrder(sc.ctx, {
      reference: String(co._id),
      groupReference: String(group._id),
      currency: co.currency,
      lines: co.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity, unitAmount: l.unitAmount, title: l.variantTitle ?? l.componentTitle })),
      fees: co.fees,
      customer: co.contact,
      // Building/floor/apartment folded into line 2; landmark + instructions travel as a delivery note.
      shippingAddress: { ...(co.shippingAddress?.toObject?.() ?? co.shippingAddress), line2: addressLine2(co.shippingAddress), deliveryNote: deliveryNote(co.shippingAddress) },
      reserveUntil: new Date(Date.now() + 72 * 3600_000),
    });
    co.externalOrderId = result.externalOrderId;
    co.externalOrderName = result.externalOrderName;
    co.merchantDecision = { result: result.merchantDecision, at: new Date(), reason: result.rejectionReason };
    if (result.merchantDecision === 'ACCEPTED') co.pushStatus('MERCHANT_ACCEPTED', 'integration');
    else if (result.merchantDecision === 'REJECTED') co.pushStatus('MERCHANT_REJECTED', 'integration', result.rejectionReason);
    else co.pushStatus('SUBMITTED', 'integration');
    co.submission.lastError = undefined;
  } catch (err) {
    co.submission.lastError = String(err.message).slice(0, 300);
    if (err instanceof PermanentIntegrationError) {
      co.merchantDecision = { result: 'REJECTED', at: new Date(), reason: err.message };
      co.pushStatus('MERCHANT_REJECTED', 'integration', err.message);
    } else {
      await co.save();
      throw err;
    }
  }
  await co.save();
  if (co.status === 'MERCHANT_ACCEPTED') {
    await notify(co.user, {
      type: 'MERCHANT_ACCEPTED',
      params: { productTitle: group.product.title, storeName: group.storeName, orderName: co.externalOrderName },
      title: `${group.storeName} accepted your order`,
      body: `Order ${co.externalOrderName ?? ''} for ${group.product.title} is confirmed by the store.`,
      link: `/orders/${co._id}`,
      dedupeKey: `merchant-accepted:${co._id}`,
    });
  }
}

async function accrueCommission(store, co) {
  if (store.commissionRateBps === null || store.commissionRateBps === undefined) return;
  await Commission.updateOne(
    { customerOrder: co._id },
    {
      $setOnInsert: {
        group: co.group,
        store: store._id,
        rateBps: store.commissionRateBps,
        baseAmount: co.itemsAmount,
        amount: calculateCommission(co.itemsAmount, store.commissionRateBps),
        currency: co.currency,
        status: 'ACCRUED',
      },
    },
    { upsert: true },
  );
}

async function handleMerchantConfirmation(group) {
  const sc = await loadStoreContext(group.store);
  const orders = await CustomerOrder.find({ group: group._id });

  // 1. Place / poll merchant orders.
  let transient = null;
  for (const co of orders) {
    if (co.status === 'PENDING_SUBMISSION' || (co.status === 'SUBMITTED' && !co.externalOrderId)) {
      try {
        await submitCustomerOrder(sc, group, co);
      } catch (err) {
        transient = err;
      }
    } else if (co.status === 'SUBMITTED' && co.externalOrderId) {
      try {
        const st = await sc.adapter.getOrderStatus(sc.ctx, co.externalOrderId);
        if (st.cancelled || st.merchantDecision === 'REJECTED') co.pushStatus('MERCHANT_REJECTED', 'integration', st.reason);
        else if (st.merchantDecision === 'ACCEPTED') co.pushStatus('MERCHANT_ACCEPTED', 'integration');
        co.lastSyncedAt = new Date();
        await co.save();
      } catch (err) {
        transient = err;
      }
    }
  }

  const rejected = orders.some((o) => ['MERCHANT_REJECTED', 'CANCELLED'].includes(o.status));
  const attempts = transient ? await scheduleRetry(group, transient) : 0;
  if (rejected || attempts >= MAX_ATTEMPTS) {
    return abortPurchase(group, {
      reason: rejected ? 'The store couldn’t accept every order in this group.' : 'The store didn’t respond.',
      reasonCode: rejected ? 'MERCHANT_REJECTED' : 'STORE_UNRESPONSIVE',
      merchantRejected: true,
    });
  }
  if (transient || !orders.every((o) => o.status === 'MERCHANT_ACCEPTED' || o.status === 'PAID')) return group;

  // 2. Every order accepted → capture authorized shares (no-op for already captured ones).
  const payments = await Payment.find({ group: group._id, status: { $in: [...SECURED_STATUSES, 'FAILED', 'CANCELLED'] } }).sort({ createdAt: -1 });
  const latest = new Map();
  for (const p of payments) if (!latest.has(String(p.customerOrder))) latest.set(String(p.customerOrder), p);
  if (orders.some((o) => ['FAILED', 'CANCELLED'].includes(latest.get(String(o._id))?.status) || !latest.get(String(o._id)))) {
    return abortPurchase(group, { reason: 'A member’s payment couldn’t be completed.', reasonCode: 'PAYMENT_FAILED' });
  }
  for (const p of latest.values()) if (p.status === 'AUTHORIZED') await requestCapture(p);
  if (![...latest.values()].every((p) => p.status === 'CAPTURED')) {
    await GroupOrder.updateOne({ group: group._id }, { $set: { status: 'CAPTURING' } });
    return group; // capture confirmations arrive via provider webhooks
  }

  // 3. Every share captured → record payment on each merchant order.
  let pending = null;
  for (const co of orders) {
    if (co.status !== 'MERCHANT_ACCEPTED') continue;
    const payment = latest.get(String(co._id));
    try {
      await sc.adapter.markOrderPaid(sc.ctx, co.externalOrderId, { amount: payment.amount, currency: payment.currency, reference: String(payment._id) });
      co.pushStatus('PAID', 'system');
      await co.save();
      await accrueCommission(sc.store, co);
    } catch (err) {
      pending = err;
    }
  }
  if (pending) {
    await scheduleRetry(group, pending);
    return group;
  }
  await GroupOrder.updateOne({ group: group._id }, { $set: { status: 'PAID' }, $push: { statusHistory: { status: 'PAID', source: 'system' } } });
  await CustomerOrder.updateMany({ group: group._id, status: 'PAID' }, { $set: { status: 'PROCESSING' }, $push: { statusHistory: { status: 'PROCESSING', at: new Date(), source: 'system' } } });
  await resetRetry(group._id);
  return transitionGroup(group._id, 'AWAITING_MERCHANT_CONFIRMATION', 'PAID', { reason: 'Everyone paid and the store accepted every order.' });
}

// ---------------------------------------------------------------------------------------------------
// Shipments — per customer order, monotonic
// ---------------------------------------------------------------------------------------------------

/** Fulfilment progress of a customer order only ever moves forward. */
const FULFILMENT_RANK = { PAID: 0, PROCESSING: 1, PARTIALLY_SHIPPED: 2, SHIPPED: 3, DELIVERED: 4 };
const advanceFulfilment = (co, next) => {
  if ((FULFILMENT_RANK[next] ?? -1) > (FULFILMENT_RANK[co.status] ?? 99)) co.pushStatus(next, 'integration');
};

/**
 * Pulls authoritative order + shipment state from the merchant and applies it to one customer order.
 * Used by webhooks (as a trigger) and by the polling fallback, before and after the group completes.
 */
export async function syncCustomerOrder(sc, co) {
  if (!co.externalOrderId) return co;
  const st = await sc.adapter.getOrderStatus(sc.ctx, co.externalOrderId);
  const shipments = await sc.adapter.getShipments(sc.ctx, co.externalOrderId);

  for (const s of shipments) {
    const existing = await Shipment.findOne({ store: co.store, externalShipmentId: s.externalShipmentId });
    const doc = existing ?? new Shipment({ customerOrder: co._id, user: co.user, store: co.store, externalShipmentId: s.externalShipmentId, events: [] });
    const statusChanged = doc.status !== s.status || !existing;
    Object.assign(doc, {
      carrier: s.carrier ?? undefined,
      trackingNumber: s.trackingNumber ?? undefined,
      trackingUrl: s.trackingUrl ?? undefined,
      status: s.status,
      estimatedDeliveryAt: s.estimatedDeliveryAt ? new Date(s.estimatedDeliveryAt) : undefined,
      deliveredAt: s.deliveredAt ? new Date(s.deliveredAt) : undefined,
    });
    if (statusChanged) doc.events.push({ status: s.status, at: new Date(), source: 'integration' });
    await doc.save();
    if (!existing) {
      await notify(co.user, {
        type: 'SHIPMENT_DISPATCHED',
        params: { productTitle: co.product.title, carrier: s.carrier ?? null, trackingNumber: s.trackingNumber ?? null },
        title: 'Your order is on its way',
        body: [co.product.title, s.carrier, s.trackingNumber].filter(Boolean).join(' — '),
        link: `/orders/${co._id}`,
        dedupeKey: `shipment:${doc._id}:dispatched`,
      });
    }
    if (s.status === 'DELIVERED' && statusChanged) {
      await notify(co.user, {
        type: 'SHIPMENT_DELIVERED',
        params: { productTitle: co.product.title },
        title: 'Delivered',
        body: `${co.product.title} was delivered.`,
        link: `/orders/${co._id}`,
        dedupeKey: `shipment:${doc._id}:delivered`,
      });
    }
  }

  if (st.cancelled) {
    if (co.status in FULFILMENT_RANK) {
      // Cancelled by the merchant after payment: refund this member only; the rest of the group continues.
      co.pushStatus('REFUND_PENDING', 'integration', 'Cancelled by the store');
      const payment = await Payment.findOne({ customerOrder: co._id, status: 'CAPTURED' });
      if (payment) await requestRefund(payment, { reasonKey: 'merchant-cancelled', reason: 'Cancelled by the store' });
      await Commission.updateOne({ customerOrder: co._id }, { $set: { status: 'VOIDED' } });
    } else if (!['CANCELLED', 'REFUNDED', 'REFUND_PENDING', 'MERCHANT_REJECTED'].includes(co.status)) {
      co.pushStatus(co.status === 'SUBMITTED' ? 'MERCHANT_REJECTED' : 'CANCELLED', 'integration', st.reason ?? 'Cancelled by the store');
    }
  } else if (co.status in FULFILMENT_RANK) {
    const active = shipments.filter((s) => s.status !== 'CANCELLED');
    if (st.fulfillmentStatus === 'FULFILLED' && active.length && active.every((s) => s.status === 'DELIVERED')) advanceFulfilment(co, 'DELIVERED');
    else if (st.fulfillmentStatus === 'FULFILLED') advanceFulfilment(co, 'SHIPPED');
    else if (st.fulfillmentStatus === 'PARTIAL' || active.length) advanceFulfilment(co, 'PARTIALLY_SHIPPED');
  }
  if (st.refunded && co.status === 'REFUND_PENDING') co.pushStatus('REFUNDED', 'integration');
  co.lastSyncedAt = new Date();
  await co.save();
  await audit({ actorType: 'integration', action: 'order.sync', entityType: 'CustomerOrder', entityId: co._id, to: co.status });
  return co;
}

async function handleShipping(group) {
  const sc = await loadStoreContext(group.store);
  const orders = await CustomerOrder.find({ group: group._id });
  const stale = Date.now() - SYNC_STALE_MS;
  for (const co of orders) {
    if (!co.lastSyncedAt || co.lastSyncedAt.getTime() < stale) {
      try {
        await syncCustomerOrder(sc, co);
      } catch (err) {
        logger.warn({ err, order: String(co._id) }, 'Order sync failed');
      }
    }
  }
  return evaluateShippingProgress(group._id);
}

const GROUP_FULFILMENT_RANK = { PROCESSING: 0, PARTIALLY_SHIPPED: 1, SHIPPED: 2, PARTIALLY_DELIVERED: 3, COMPLETED: 4 };

/**
 * Aggregates per-order progress into the group status. The group only moves forward:
 *   PARTIALLY_SHIPPED   some orders shipped
 *   SHIPPED             every remaining order shipped, none delivered yet
 *   PARTIALLY_DELIVERED at least one delivered, not all
 *   COMPLETED           every remaining order delivered (cancelled/refunded orders excluded)
 * Each customer order keeps its own status and tracking regardless of the aggregate.
 */
export async function evaluateShippingProgress(groupId) {
  const group = await GroupPost.findById(groupId);
  if (!group || !(group.status in GROUP_FULFILMENT_RANK) || group.status === 'COMPLETED') return group;
  const all = await CustomerOrder.find({ group: groupId });
  const live = all.filter((o) => o.status in FULFILMENT_RANK);
  const summary = {
    total: all.length,
    shipped: live.filter((o) => ['SHIPPED', 'DELIVERED'].includes(o.status)).length,
    delivered: live.filter((o) => o.status === 'DELIVERED').length,
    cancelled: all.length - live.length,
  };
  await GroupPost.updateOne({ _id: groupId }, { $set: { fulfillment: summary } });

  if (!live.length) {
    if (group.status === 'PROCESSING') {
      return transitionGroup(groupId, 'PROCESSING', 'REFUND_PENDING', { reason: 'The store cancelled every order.' });
    }
    return group;
  }
  let target = 'PROCESSING';
  if (summary.delivered === live.length) target = 'COMPLETED';
  else if (summary.delivered > 0) target = 'PARTIALLY_DELIVERED';
  else if (summary.shipped === live.length) target = 'SHIPPED';
  else if (live.some((o) => FULFILMENT_RANK[o.status] >= FULFILMENT_RANK.PARTIALLY_SHIPPED)) target = 'PARTIALLY_SHIPPED';

  if (GROUP_FULFILMENT_RANK[target] <= GROUP_FULFILMENT_RANK[group.status]) return group;
  if (target === 'COMPLETED') await GroupOrder.updateOne({ group: groupId }, { $set: { status: 'COMPLETED' } });
  else await GroupOrder.updateOne({ group: groupId }, { $set: { status: 'FULFILLING' } });
  const reasons = {
    PARTIALLY_SHIPPED: 'Some orders have shipped.',
    SHIPPED: 'Every order has shipped.',
    PARTIALLY_DELIVERED: 'Some orders have been delivered.',
    COMPLETED: 'Every order has been delivered.',
  };
  return transitionGroup(groupId, group.status, target, { reason: reasons[target] });
}

async function handleRefundPending(group) {
  const pending = await Payment.countDocuments({ group: group._id, status: { $in: ['AUTHORIZED', 'CAPTURED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED'] } });
  if (pending > 0) return group;
  await GroupOrder.updateOne({ group: group._id }, { $set: { status: 'REFUNDED' } });
  await CustomerOrder.updateMany({ group: group._id, status: { $in: ['CANCELLED', 'REFUND_PENDING'] } }, { $set: { status: 'REFUNDED' } });
  return transitionGroup(group._id, 'REFUND_PENDING', 'REFUNDED', { reason: 'All refunds completed.' });
}

// ---------------------------------------------------------------------------------------------------
// Store webhook events
// ---------------------------------------------------------------------------------------------------

/** Applies a verified, normalized store event. Returns 'PROCESSED' | 'IGNORED'. */
export async function handleStoreEvent(storeId, evt) {
  if (evt.type === 'APP_UNINSTALLED') {
    await StoreIntegration.updateOne({ store: storeId }, { $set: { connectionStatus: 'REVOKED', disconnectedAt: new Date(), 'health.status': 'UNHEALTHY' } });
    await Store.updateOne({ _id: storeId }, { $set: { groupBuyingEnabled: false, groupBuyingChangedAt: new Date() } });
    await audit({ actorType: 'integration', action: 'integration.revoked', entityType: 'Store', entityId: storeId });
    const open = await GroupPost.find({ store: storeId, status: 'OPEN' });
    for (const g of open) {
      await closeGroup(g, 'CANCELLED', {
        reason: 'The store disconnected from DealMate.',
        notifyType: 'GROUP_CANCELLED',
        params: { reason: 'STORE_UNAVAILABLE' },
        title: 'Group cancelled',
        body: `${g.product.title}: the store is no longer available on DealMate. You weren’t charged.`,
      });
    }
    return 'PROCESSED';
  }
  if (!['ORDER_UPDATED', 'ORDER_CANCELLED', 'FULFILLMENT_UPDATED', 'REFUND_CREATED'].includes(evt.type) || !evt.externalOrderId) {
    return 'IGNORED';
  }
  const co = await CustomerOrder.findOne({ store: storeId, externalOrderId: evt.externalOrderId });
  if (!co) return 'IGNORED';
  const sc = await loadStoreContext(storeId);
  await syncCustomerOrder(sc, co);
  await evaluateShippingProgress(co.group);
  await GroupPost.updateOne({ _id: co.group }, { $unset: { 'lifecycle.nextAttemptAt': 1 } });
  await advanceGroup(co.group);
  return 'PROCESSED';
}
