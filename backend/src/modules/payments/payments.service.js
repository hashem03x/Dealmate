import { config } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { conflict, notFound, unavailable } from '../../utils/errors.js';
import { audit } from '../audit/audit.js';
import { GroupMember } from '../groups/groupMember.model.js';
import { GroupPost } from '../groups/groupPost.model.js';
import { notify } from '../notifications/notifications.service.js';
import { CustomerOrder } from '../orders/order.models.js';
import { assertNotPrelaunchGroup, isPrelaunchGroupId } from '../prelaunch/guards.js';
import { Payment, PaymentTransaction, Refund } from './payment.models.js';
import { activePaymentProvider, getPaymentProvider, paymentsAvailable } from './providers/index.js';

export const publicPayment = (p) =>
  p && {
    id: String(p._id),
    status: p.status,
    amount: p.amount,
    currency: p.currency,
    provider: p.provider,
    nextAction: p.nextAction?.type ? { type: p.nextAction.type, url: p.nextAction.url } : null,
    refundedAmount: p.refundedAmount,
    createdAt: p.createdAt,
  };

/** A share is "secured" once authorized (held) or captured. Merchant orders require every share secured. */
export const SECURED_STATUSES = ['AUTHORIZED', 'CAPTURED'];
const LIVE_STATUSES = ['CREATED', 'REQUIRES_ACTION', 'PROCESSING', 'AUTHORIZED', 'CAPTURED'];
/** Statuses after which a payment no longer occupies its order's single live slot. */
const RELEASES_LIVE_SLOT = ['FAILED', 'CANCELLED'];

/**
 * Starts (or resumes) the payment of a member's own allocated share. Only possible while the group
 * is AWAITING_PAYMENT and a provider is configured. No merchant order exists at this point: orders
 * are only placed once every member's share is secured.
 */
export async function startPayment(user, groupId, idempotencyKey) {
  // Pre-Launch Groups (non-partner stores) collect interest only: never a payment, whatever the client sends.
  await assertNotPrelaunchGroup(groupId);
  if (!paymentsAvailable()) {
    throw unavailable('PAYMENTS_UNAVAILABLE', 'Payments aren’t available yet. We’ll notify you as soon as checkout opens.');
  }
  const group = await GroupPost.findById(groupId);
  if (!group) throw notFound('Group');
  if (group.status !== 'AWAITING_PAYMENT') throw conflict('PAYMENT_NOT_OPEN', 'Payment isn’t open for this group.');
  if (group.paymentDeadline && group.paymentDeadline <= new Date()) throw conflict('PAYMENT_WINDOW_CLOSED', 'The payment window for this group has closed.');

  const member = await GroupMember.findOne({ group: group._id, user: user._id, status: 'ACTIVE' });
  if (!member) throw notFound('Membership');
  const order = await CustomerOrder.findOne({ group: group._id, member: member._id });
  if (!order || order.status !== 'AWAITING_PAYMENT') throw conflict('ORDER_NOT_READY', 'Your order isn’t ready for payment.');

  const live = await Payment.findOne({ customerOrder: order._id, status: { $in: LIVE_STATUSES } });
  if (live) return publicPayment(live);

  const provider = activePaymentProvider();
  let payment;
  try {
    payment = await Payment.create({
      user: user._id,
      group: group._id,
      member: member._id,
      customerOrder: order._id,
      // Unique: at most one live payment per customer order, even under concurrent requests.
      liveFor: String(order._id),
      provider: provider.name,
      // Amount is the server-side allocation snapshot; the client never sends an amount.
      amount: order.totalAmount,
      currency: order.currency,
      idempotencyKey,
      statusHistory: [{ status: 'CREATED', at: new Date(), source: 'api' }],
    });
  } catch (err) {
    if (err?.code === 11000) {
      const existing = (await Payment.findOne({ user: user._id, idempotencyKey })) ?? (await Payment.findOne({ liveFor: String(order._id) }));
      return publicPayment(existing);
    }
    throw err;
  }

  try {
    const result = await provider.createPayment({ payment, user, returnUrl: `${config.PUBLIC_APP_URL}/orders/${order._id}` });
    payment.providerPaymentId = result.providerPaymentId;
    payment.status = result.status;
    payment.nextAction = result.nextAction;
    payment.statusHistory.push({ status: result.status, at: new Date(), source: 'provider' });
    await payment.save();
    await GroupMember.updateOne({ _id: member._id }, { $set: { paymentStatus: 'PENDING' } });
  } catch (err) {
    payment.status = 'FAILED';
    payment.liveFor = undefined;
    payment.statusHistory.push({ status: 'FAILED', at: new Date(), source: 'provider' });
    await payment.save();
    throw err;
  }
  await audit({ actorType: 'user', actor: user._id, action: 'payment.start', entityType: 'Payment', entityId: payment._id, to: payment.status });
  return publicPayment(payment);
}

const MEMBER_STATUS = {
  CAPTURED: 'PAID',
  AUTHORIZED: 'AUTHORIZED',
  FAILED: 'FAILED',
  CANCELLED: 'NOT_STARTED',
  REFUNDED: 'REFUNDED',
  REFUND_PENDING: 'REFUND_PENDING',
};

/** Allowed payment status moves. Anything else (late or out-of-order events) is recorded but ignored. */
const PAYMENT_TRANSITIONS = {
  CREATED: ['REQUIRES_ACTION', 'PROCESSING', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'CANCELLED'],
  REQUIRES_ACTION: ['PROCESSING', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'CANCELLED'],
  PROCESSING: ['AUTHORIZED', 'CAPTURED', 'FAILED', 'CANCELLED'],
  AUTHORIZED: ['CAPTURED', 'CANCELLED', 'FAILED'],
  CAPTURED: ['REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED'],
  REFUND_PENDING: ['PARTIALLY_REFUNDED', 'REFUNDED'],
  PARTIALLY_REFUNDED: ['REFUND_PENDING', 'REFUNDED'],
  // A capture can still land after DealMate gave up on a payment (e.g. the customer finished a hosted
  // checkout after the deadline). That money is never kept: it is refunded immediately.
  FAILED: ['CAPTURED'],
  CANCELLED: ['CAPTURED'],
  REFUNDED: [],
};

/** Group states in which captured money belongs to a live purchase. */
const PURCHASE_LIVE = ['AWAITING_PAYMENT', 'AWAITING_MERCHANT_CONFIRMATION', 'PAID', 'PROCESSING', 'PARTIALLY_SHIPPED', 'SHIPPED', 'PARTIALLY_DELIVERED', 'COMPLETED'];

/**
 * Applies one verified provider event. Idempotent: the unique (provider, providerTransactionId)
 * index guarantees each money movement is recorded exactly once.
 * @returns {Promise<{ applied: boolean, groupId?: string }>}
 */
export async function applyProviderEvent(providerName, evt) {
  const payment = await Payment.findOne({ provider: providerName, providerPaymentId: evt.providerPaymentId });
  if (!payment) return { applied: false };
  // Defence in depth: a payment can never be tied to a Pre-Launch Group, so no event may move one to paid.
  if (await isPrelaunchGroupId(payment.group)) {
    await audit({ actorType: 'payment_provider', action: 'payment.prelaunch_refused', entityType: 'Payment', entityId: payment._id });
    return { applied: false, ignored: true };
  }

  try {
    await PaymentTransaction.create({
      payment: payment._id,
      provider: providerName,
      providerTransactionId: evt.providerTransactionId,
      type: evt.type,
      status: evt.status,
      amount: evt.amount,
      currency: evt.currency,
      occurredAt: evt.occurredAt ? new Date(evt.occurredAt) : new Date(),
    });
  } catch (err) {
    if (err?.code === 11000) return { applied: false, duplicate: true };
    throw err;
  }

  let next = null;
  if (evt.status === 'SUCCEEDED') {
    if (evt.type === 'CAPTURE' || evt.type === 'AUTHORIZATION') {
      if (evt.amount !== payment.amount || evt.currency !== payment.currency) {
        logger.error({ payment: String(payment._id) }, 'Provider amount does not match the allocation');
        await audit({ actorType: 'payment_provider', action: 'payment.amount_mismatch', entityType: 'Payment', entityId: payment._id, metadata: { type: evt.type } });
        return { applied: false, mismatch: true };
      }
      next = evt.type === 'CAPTURE' ? 'CAPTURED' : 'AUTHORIZED';
    } else if (evt.type === 'VOID') next = 'CANCELLED';
    else if (evt.type === 'REFUND') {
      payment.refundedAmount += evt.amount;
      next = payment.refundedAmount >= payment.amount ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
      if (evt.providerRefundId) await Refund.updateOne({ providerRefundId: evt.providerRefundId }, { $set: { status: 'SUCCEEDED' } });
    }
  } else if (evt.status === 'FAILED') {
    if (evt.type === 'REFUND') {
      if (evt.providerRefundId) await Refund.updateOne({ providerRefundId: evt.providerRefundId }, { $set: { status: 'FAILED' } });
      await audit({ actorType: 'payment_provider', action: 'refund.failed', entityType: 'Payment', entityId: payment._id });
    } else {
      next = 'FAILED';
    }
  }

  if (!next || next === payment.status) {
    if (payment.isModified()) await payment.save();
    return { applied: true, groupId: String(payment.group) };
  }
  if (!PAYMENT_TRANSITIONS[payment.status]?.includes(next)) {
    await audit({ actorType: 'payment_provider', action: 'payment.event_ignored', entityType: 'Payment', entityId: payment._id, from: payment.status, to: next });
    return { applied: false, ignored: true, groupId: String(payment.group) };
  }

  const from = payment.status;
  payment.status = next;
  payment.statusHistory.push({ status: next, at: new Date(), source: 'webhook' });
  if (RELEASES_LIVE_SLOT.includes(next)) payment.liveFor = undefined;
  await payment.save();
  await audit({ actorType: 'payment_provider', action: 'payment.status', entityType: 'Payment', entityId: payment._id, from, to: next });
  if (MEMBER_STATUS[next]) await GroupMember.updateOne({ _id: payment.member }, { $set: { paymentStatus: MEMBER_STATUS[next] } });

  // Money captured for a payment DealMate already abandoned, or for a purchase that no longer
  // exists, is refunded immediately.
  if (next === 'CAPTURED') {
    const group = await GroupPost.findById(payment.group).select('status');
    if (['FAILED', 'CANCELLED'].includes(from) || !PURCHASE_LIVE.includes(group?.status)) {
      await requestRefund(payment, { reasonKey: 'late-capture', reason: 'Payment completed after the purchase was cancelled' });
    }
  }

  await notify(payment.user, {
    type: 'PAYMENT_STATUS',
    params: { status: next, amount: payment.amount, currency: payment.currency },
    title: next === 'CAPTURED' ? 'Payment received' : next === 'AUTHORIZED' ? 'Payment approved' : next === 'FAILED' ? 'Payment failed' : next.startsWith('REFUND') ? 'Refund update' : 'Payment update',
    body: next === 'FAILED' ? 'Your payment didn’t go through. You can try again before the payment window closes.' : undefined,
    link: `/orders/${payment.customerOrder}`,
    dedupeKey: `payment:${payment._id}:${next}`,
  });
  return { applied: true, groupId: String(payment.group) };
}

/** Asks the provider to capture an authorized share. Idempotent: requested at most once per payment. */
export async function requestCapture(payment) {
  if (payment.status !== 'AUTHORIZED') return;
  const claimed = await Payment.findOneAndUpdate(
    { _id: payment._id, status: 'AUTHORIZED', captureRequestedAt: null },
    { $set: { captureRequestedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!claimed) return;
  const provider = getPaymentProvider(payment.provider);
  try {
    await provider.capture({ payment: claimed, idempotencyKey: `capture:${payment._id}` });
    await audit({ actorType: 'system', action: 'payment.capture_requested', entityType: 'Payment', entityId: payment._id });
  } catch (err) {
    // Release the claim so the lifecycle retries; providers deduplicate by idempotency key.
    await Payment.updateOne({ _id: payment._id }, { $unset: { captureRequestedAt: 1 } });
    throw err;
  }
}

/** Requests a refund of a captured payment through its provider. Idempotent per (payment, reason key). */
export async function requestRefund(payment, { amount = payment.amount - payment.refundedAmount, reasonKey, reason }) {
  if (amount <= 0) return null;
  const idempotencyKey = `refund:${payment._id}:${reasonKey}`;
  let refund = await Refund.findOne({ idempotencyKey });
  if (refund) return refund;
  try {
    refund = await Refund.create({ payment: payment._id, customerOrder: payment.customerOrder, user: payment.user, amount, currency: payment.currency, reason, idempotencyKey });
  } catch (err) {
    if (err?.code === 11000) return Refund.findOne({ idempotencyKey });
    throw err;
  }
  const provider = getPaymentProvider(payment.provider);
  const result = await provider.refund({ payment, amount, idempotencyKey, reason });
  refund.providerRefundId = result.providerRefundId;
  if (result.status) refund.status = result.status;
  await refund.save();
  await Payment.updateOne(
    { _id: payment._id, status: { $in: ['CAPTURED', 'PARTIALLY_REFUNDED'] } },
    { $set: { status: 'REFUND_PENDING' }, $push: { statusHistory: { status: 'REFUND_PENDING', at: new Date(), source: 'system' } } },
  );
  await GroupMember.updateOne({ _id: payment.member }, { $set: { paymentStatus: 'REFUND_PENDING' } });
  await audit({ actorType: 'system', action: 'refund.request', entityType: 'Refund', entityId: refund._id, metadata: { reasonKey } });
  await notify(payment.user, {
    type: 'REFUND_STATUS',
    params: { status: 'REFUND_PENDING', amount, currency: payment.currency },
    title: 'Refund on the way',
    body: 'Your payment is being refunded.',
    link: `/orders/${payment.customerOrder}`,
    dedupeKey: `refund:${refund._id}`,
  });
  return refund;
}

/** Voids authorizations and abandons unfinished attempts. Captured payments are refunded separately. */
export async function cancelOpenPayments(groupId) {
  const open = await Payment.find({ group: groupId, status: { $in: ['CREATED', 'REQUIRES_ACTION', 'PROCESSING', 'AUTHORIZED'] } });
  for (const p of open) {
    const provider = getPaymentProvider(p.provider);
    try {
      if (provider && p.providerPaymentId) await provider.cancel({ payment: p });
      p.status = 'CANCELLED';
      p.liveFor = undefined;
      p.statusHistory.push({ status: 'CANCELLED', at: new Date(), source: 'system' });
      await p.save();
      await GroupMember.updateOne({ _id: p.member }, { $set: { paymentStatus: 'NOT_STARTED' } });
    } catch (err) {
      logger.error({ err, payment: String(p._id) }, 'Failed to cancel open payment');
    }
  }
}

