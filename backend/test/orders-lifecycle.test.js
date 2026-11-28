import crypto from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { Commission } from '../src/modules/commissions/commission.model.js';
import { GroupPost } from '../src/modules/groups/groupPost.model.js';
import { PermanentIntegrationError } from '../src/modules/integrations/contract.js';
import { SandboxOrder, sandboxAdapter } from '../src/modules/integrations/sandbox/adapter.js';
import { WebhookEvent } from '../src/modules/integrations/webhookEvent.model.js';
import { advanceGroup, handleStoreEvent } from '../src/modules/orders/fulfillment.service.js';
import { CustomerOrder, GroupOrder } from '../src/modules/orders/order.models.js';
import { Payment, PaymentTransaction, Refund } from '../src/modules/payments/payment.models.js';
import { Shipment } from '../src/modules/shipments/shipment.model.js';
import { Store } from '../src/modules/stores/store.model.js';
import { StoreIntegration } from '../src/modules/stores/storeIntegration.model.js';
import {
  addAddress,
  api,
  createGroup,
  disableTestPayments,
  enableTestPayments,
  idem,
  joinGroup,
  providerCalls,
  registerUser,
  seedSandboxStore,
  signTestPayment,
  TEE_URL,
  useTestDatabase,
} from './helpers.js';

useTestDatabase();

const originalCreate = sandboxAdapter.createCustomerOrder;
afterEach(() => {
  sandboxAdapter.createCustomerOrder = originalCreate;
  disableTestPayments();
});

const sel = (variantId, quantity = 1) => [{ componentKey: 'tee', variantId, quantity }];

/** A FULL group of three customers with three different addresses. */
async function fullGroup() {
  const store = await seedSandboxStore();
  const people = [];
  for (const [name, city, variant] of [['Amira H', 'Cairo', 'tee-black-xl'], ['Karim S', 'Alexandria', 'tee-white-l'], ['Laila M', 'Giza', 'tee-navy-m']]) {
    const u = await registerUser({ name });
    u.address = await addAddress(u.auth, { city, line1: `${city} street 1` });
    u.variant = variant;
    people.push(u);
  }
  const [a, b, c] = people;
  const g = (await createGroup(a.auth, { addressId: a.address.id, selection: sel(a.variant) })).body.group;
  await joinGroup(b.auth, g.id, sel(b.variant), b.address.id);
  const last = await joinGroup(c.auth, g.id, sel(c.variant), c.address.id);
  expect(last.confirm.body.group.status).toBe('FULL');
  return { store, group: g, people };
}

/** Sends one signed provider webhook covering the given payments. */
async function providerEvent(payments, type, { status = 'SUCCEEDED', provider = 'testpay', suffix = '' } = {}) {
  const events = payments.map((p) => ({
    eventId: `evt_${type}_${p._id}${suffix}`,
    providerPaymentId: p.providerPaymentId,
    providerTransactionId: `txn_${type}_${p._id}${suffix}`,
    providerRefundId: type === 'REFUND' ? `tr_${p._id}_1` : undefined,
    type,
    status,
    amount: p.amount,
    currency: p.currency,
  }));
  const { raw, signature } = signTestPayment({ events });
  return api().post(`/api/webhooks/payments/${provider}`).set('content-type', 'application/json').set('x-testpay-signature', signature).send(raw);
}

async function startAll(group, people) {
  for (const p of people) {
    const res = await api().post(`/api/groups/${group.id}/payments`).set(p.auth).set(idem());
    expect(res.status).toBe(201);
  }
  return Payment.find({ group: group.id });
}

/** Full happy path up to PROCESSING with an authorize-then-capture provider. */
async function paidGroup() {
  enableTestPayments('testpay');
  const ctx = await fullGroup();
  await advanceGroup(ctx.group.id);
  const payments = await startAll(ctx.group, ctx.people);
  await providerEvent(payments, 'AUTHORIZATION');
  await providerEvent(await Payment.find({ group: ctx.group.id }), 'CAPTURE');
  expect((await GroupPost.findById(ctx.group.id)).status).toBe('PROCESSING');
  return ctx;
}

describe('without a payment provider', () => {
  it('stops at FULL with a visible reason, never contacts the merchant, and keeps the deal locked', async () => {
    const { group, people } = await fullGroup();
    await advanceGroup(group.id);
    const g = await GroupPost.findById(group.id);
    expect(g).toMatchObject({ status: 'FULL', blockedReason: 'PAYMENTS_UNAVAILABLE', activeDealKey: g.dealKey });
    expect(await CustomerOrder.countDocuments()).toBe(0);
    expect(await SandboxOrder.countDocuments()).toBe(0);
    // Regression: a FULL group used to release the deal, allowing a competing group.
    const dup = await createGroup(people[0].auth, { addressId: people[0].address.id, selection: sel('tee-black-s') });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('DEAL_IN_PROGRESS');
  });

  it('cancels a FULL group that waited too long for payments, releasing the deal', async () => {
    const { group, people } = await fullGroup();
    await GroupPost.updateOne({ _id: group.id }, { $set: { fullAt: new Date(Date.now() - 100 * 3600_000) } });
    await advanceGroup(group.id);
    const g = await GroupPost.findById(group.id);
    expect(g.status).toBe('CANCELLED');
    expect(g.activeDealKey).toBeUndefined();
    expect((await createGroup(people[0].auth, { addressId: people[0].address.id, selection: sel('tee-black-s') })).status).toBe(201);
  });
});

describe('payment before merchant orders', () => {
  it('creates no merchant order until every share is secured; then one linked order per customer and address', async () => {
    enableTestPayments('testpay');
    const { group, people } = await fullGroup();
    await advanceGroup(group.id);

    let g = await GroupPost.findById(group.id);
    expect(g.status).toBe('AWAITING_PAYMENT');
    expect(await SandboxOrder.countDocuments()).toBe(0);
    const local = await CustomerOrder.find({ group: group.id });
    expect(local.map((o) => o.status)).toEqual(['AWAITING_PAYMENT', 'AWAITING_PAYMENT', 'AWAITING_PAYMENT']);

    const payments = await startAll(group, people);
    expect(payments.every((p) => p.amount === 50000 && p.status === 'REQUIRES_ACTION')).toBe(true);

    // Two of three authorized: still nothing at the merchant.
    await providerEvent(payments.slice(0, 2), 'AUTHORIZATION');
    expect((await GroupPost.findById(group.id)).status).toBe('AWAITING_PAYMENT');
    expect(await SandboxOrder.countDocuments()).toBe(0);

    await providerEvent(payments.slice(2), 'AUTHORIZATION');
    g = await GroupPost.findById(group.id);
    expect(g.status).toBe('AWAITING_MERCHANT_CONFIRMATION');
    const orders = await CustomerOrder.find({ group: group.id });
    expect(new Set(orders.map((o) => o.shippingAddress.city))).toEqual(new Set(['Cairo', 'Alexandria', 'Giza']));
    expect(new Set(orders.map((o) => o.externalOrderId)).size).toBe(3);
    expect(await SandboxOrder.countDocuments()).toBe(3);
    // Capture is requested only now, after every merchant order was accepted.
    expect(providerCalls.capture).toHaveLength(3);

    await providerEvent(await Payment.find({ group: group.id }), 'CAPTURE');
    g = await GroupPost.findById(group.id);
    expect(g.status).toBe('PROCESSING');
    expect(g.activeDealKey).toBeUndefined(); // purchase resolved → deal released
    expect((await SandboxOrder.find()).every((o) => o.paid)).toBe(true);
    expect((await GroupOrder.findOne({ group: group.id })).reconciled).toBe(true);

    const mine = await api().get('/api/me/orders').set(people[1].auth);
    expect(mine.body.orders).toHaveLength(1);
    expect(mine.body.orders[0].shippingAddress.city).toBe('Alexandria');
  });

  it('the client cannot mark a payment as paid; duplicate provider events are ignored', async () => {
    enableTestPayments('testpay');
    const { group, people } = await fullGroup();
    await advanceGroup(group.id);
    const res = await api().post(`/api/groups/${group.id}/payments`).set(people[0].auth).set(idem()).send({ status: 'CAPTURED', amount: 1 });
    expect(res.body.payment).toMatchObject({ status: 'REQUIRES_ACTION', amount: 50000 });
    // A second start (different key) returns the same live payment rather than a second one.
    const again = await api().post(`/api/groups/${group.id}/payments`).set(people[0].auth).set(idem());
    expect(again.body.payment.id).toBe(res.body.payment.id);

    const payments = await startAll(group, people);
    await providerEvent(payments, 'AUTHORIZATION');
    await providerEvent(payments, 'AUTHORIZATION'); // replay
    expect(await PaymentTransaction.countDocuments({ type: 'AUTHORIZATION' })).toBe(3);
    expect(await SandboxOrder.countDocuments()).toBe(3);
  });

  it('rejects provider events whose amount differs from the allocation', async () => {
    enableTestPayments('testpay');
    const { group, people } = await fullGroup();
    await advanceGroup(group.id);
    const [p] = await startAll(group, people);
    p.amount = 1; // tampered amount in the event
    await providerEvent([p], 'AUTHORIZATION');
    expect((await Payment.findById(p._id)).status).toBe('REQUIRES_ACTION');
  });

  it('payment deadline with partial payment: voids authorizations, cancels, never contacts the merchant', async () => {
    enableTestPayments('testpay');
    const { group, people } = await fullGroup();
    await advanceGroup(group.id);
    const payments = await startAll(group, people);
    await providerEvent(payments.slice(0, 1), 'AUTHORIZATION');
    await providerEvent(payments.slice(1, 2), 'FAILURE', { status: 'FAILED' });
    await GroupPost.updateOne({ _id: group.id }, { $set: { paymentDeadline: new Date(Date.now() - 1000) } });
    await advanceGroup(group.id);

    const g = await GroupPost.findById(group.id);
    expect(g.status).toBe('CANCELLED');
    expect(await SandboxOrder.countDocuments()).toBe(0);
    expect(providerCalls.cancel.length).toBeGreaterThanOrEqual(2); // authorized + pending attempts voided
    expect(await Payment.countDocuments({ group: group.id, status: 'CAPTURED' })).toBe(0);
  });

  it('a late capture after the purchase was cancelled is refunded automatically', async () => {
    enableTestPayments('testpay');
    const { group, people } = await fullGroup();
    await advanceGroup(group.id);
    const payments = await startAll(group, people);
    await GroupPost.updateOne({ _id: group.id }, { $set: { paymentDeadline: new Date(Date.now() - 1000) } });
    await advanceGroup(group.id);
    expect((await GroupPost.findById(group.id)).status).toBe('CANCELLED');
    await providerEvent(payments.slice(0, 1), 'CAPTURE');
    expect(await Refund.countDocuments({ payment: payments[0]._id })).toBe(1);
    expect((await Payment.findById(payments[0]._id)).status).toBe('REFUND_PENDING');
  });

  it('merchant rejection after authorization: voids every authorization, nothing is captured', async () => {
    enableTestPayments('testpay');
    let calls = 0;
    sandboxAdapter.createCustomerOrder = async (ctx, input) => {
      calls += 1;
      if (calls === 2) throw new PermanentIntegrationError('OUT_OF_STOCK', 'Variant sold out');
      return originalCreate(ctx, input);
    };
    const { group, people } = await fullGroup();
    await advanceGroup(group.id);
    await providerEvent(await startAll(group, people), 'AUTHORIZATION');

    const g = await GroupPost.findById(group.id);
    expect(g.status).toBe('REJECTED');
    expect((await GroupOrder.findOne({ group: group.id })).status).toBe('FAILED');
    expect((await SandboxOrder.find()).every((o) => o.cancelled)).toBe(true);
    expect(providerCalls.capture).toHaveLength(0);
    expect(await Payment.countDocuments({ group: group.id, status: 'CANCELLED' })).toBe(3);
  });

  it('capture-first providers: merchant rejection refunds every captured share (REFUND_PENDING → REFUNDED)', async () => {
    enableTestPayments('testpay-direct');
    sandboxAdapter.createCustomerOrder = async () => {
      throw new PermanentIntegrationError('REJECTED', 'Store declined');
    };
    const { group, people } = await fullGroup();
    await advanceGroup(group.id);
    const payments = await startAll(group, people);
    await providerEvent(payments, 'CAPTURE', { provider: 'testpay-direct' });

    expect((await GroupPost.findById(group.id)).status).toBe('REFUND_PENDING');
    expect(await Refund.countDocuments()).toBe(3);
    await providerEvent(await Payment.find({ group: group.id }), 'REFUND', { provider: 'testpay-direct' });
    await providerEvent(await Payment.find({ group: group.id }), 'REFUND', { provider: 'testpay-direct' }); // replay
    expect(await Refund.countDocuments()).toBe(3);
    await advanceGroup(group.id);
    expect((await GroupPost.findById(group.id)).status).toBe('REFUNDED');
  });

  it('accrues commission only when the store has an agreed rate', async () => {
    enableTestPayments('testpay');
    const { store, group, people } = await fullGroup();
    await Store.updateOne({ _id: store._id }, { $set: { commissionRateBps: 500 } });
    await advanceGroup(group.id);
    await providerEvent(await startAll(group, people), 'AUTHORIZATION');
    await providerEvent(await Payment.find({ group: group.id }), 'CAPTURE');
    const commissions = await Commission.find();
    expect(commissions).toHaveLength(3);
    expect(commissions.every((c) => c.amount === 2500)).toBe(true);
  });

  it('retrying order submission does not duplicate merchant orders', async () => {
    enableTestPayments('testpay');
    let fail = true;
    sandboxAdapter.createCustomerOrder = async (ctx, input) => {
      const result = await originalCreate(ctx, input);
      if (fail) {
        fail = false;
        throw new Error('Connection reset after the order was created');
      }
      return result;
    };
    const { group, people } = await fullGroup();
    await advanceGroup(group.id);
    await providerEvent(await startAll(group, people), 'AUTHORIZATION');
    await GroupPost.updateOne({ _id: group.id }, { $unset: { 'lifecycle.nextAttemptAt': 1 } });
    await advanceGroup(group.id);
    expect(await SandboxOrder.countDocuments()).toBe(3);
    expect(providerCalls.capture).toHaveLength(3);
  });
});

describe('fulfilment and delivery semantics', () => {
  const ship = (co, id, status) => SandboxOrder.updateOne({ _id: co.externalOrderId }, { $push: { shipments: { id, carrier: 'Bosta', trackingNumber: `TRK-${id}`, status } } });
  const setShipment = (co, status) => SandboxOrder.updateOne({ _id: co.externalOrderId }, { $set: { 'shipments.0.status': status } });

  it('moves through partially shipped → shipped → partially delivered → completed, per order', async () => {
    const { store, group, people } = await paidGroup();
    const orders = await CustomerOrder.find({ group: group.id }).sort({ createdAt: 1 });
    const event = (co) => handleStoreEvent(store._id, { type: 'FULFILLMENT_UPDATED', externalOrderId: co.externalOrderId });

    await ship(orders[0], 's1', 'IN_TRANSIT');
    await event(orders[0]);
    expect((await GroupPost.findById(group.id)).status).toBe('PARTIALLY_SHIPPED');

    await ship(orders[1], 's2', 'IN_TRANSIT');
    await ship(orders[2], 's3', 'IN_TRANSIT');
    await event(orders[1]);
    await event(orders[2]);
    expect((await GroupPost.findById(group.id)).status).toBe('SHIPPED');

    await setShipment(orders[0], 'DELIVERED');
    await event(orders[0]);
    let g = await GroupPost.findById(group.id);
    // Regression: the group used to be "completed" while shipments were still in transit.
    expect(g.status).toBe('PARTIALLY_DELIVERED');
    expect(g.fulfillment).toMatchObject({ total: 3, shipped: 3, delivered: 1 });

    for (const co of orders.slice(1)) {
      await setShipment(co, 'DELIVERED');
      await event(co);
    }
    g = await GroupPost.findById(group.id);
    expect(g.status).toBe('COMPLETED');
    const final = await CustomerOrder.find({ group: group.id });
    expect(final.every((o) => o.status === 'DELIVERED')).toBe(true);
    expect(await Shipment.countDocuments()).toBe(3);

    const detail = await api().get(`/api/orders/${final[1]._id}`).set(people[1].auth);
    expect(detail.body.order.shipments).toHaveLength(1);
    expect((await api().get(`/api/orders/${final[1]._id}`).set(people[0].auth)).status).toBe(404);
  });

  it('customer order status never moves backwards on stale merchant data', async () => {
    const { store, group } = await paidGroup();
    const [co] = await CustomerOrder.find({ group: group.id }).sort({ createdAt: 1 });
    await ship(co, 's1', 'DELIVERED');
    await handleStoreEvent(store._id, { type: 'FULFILLMENT_UPDATED', externalOrderId: co.externalOrderId });
    expect((await CustomerOrder.findById(co._id)).status).toBe('DELIVERED');
    // The merchant later reports an extra, undelivered shipment for the same order.
    await ship(co, 's9', 'IN_TRANSIT');
    await handleStoreEvent(store._id, { type: 'FULFILLMENT_UPDATED', externalOrderId: co.externalOrderId });
    expect((await CustomerOrder.findById(co._id)).status).toBe('DELIVERED');
    expect(await Shipment.countDocuments({ customerOrder: co._id })).toBe(2); // tracking still recorded
  });

  it('a merchant cancelling one paid order refunds only that member; the group continues', async () => {
    const { store, group } = await paidGroup();
    const [co, ...rest] = await CustomerOrder.find({ group: group.id }).sort({ createdAt: 1 });
    await SandboxOrder.updateOne({ _id: co.externalOrderId }, { $set: { cancelled: true } });
    await handleStoreEvent(store._id, { type: 'ORDER_CANCELLED', externalOrderId: co.externalOrderId });
    expect((await CustomerOrder.findById(co._id)).status).toBe('REFUND_PENDING');
    expect(await Refund.countDocuments({ customerOrder: co._id })).toBe(1);
    for (const o of rest) {
      await ship(o, `s-${o._id}`, 'DELIVERED');
      await handleStoreEvent(store._id, { type: 'FULFILLMENT_UPDATED', externalOrderId: o.externalOrderId });
    }
    expect((await GroupPost.findById(group.id)).status).toBe('COMPLETED');
  });
});

describe('store webhooks', () => {
  const shopifyWebhook = (body, { secret = process.env.SHOPIFY_API_SECRET, eventId = 'evt-1', topic = 'orders/updated' } = {}) => {
    const raw = JSON.stringify(body);
    const hmac = crypto.createHmac('sha256', secret).update(raw).digest('base64');
    return api()
      .post('/api/webhooks/shopify')
      .set('content-type', 'application/json')
      .set('x-shopify-hmac-sha256', hmac)
      .set('x-shopify-topic', topic)
      .set('x-shopify-shop-domain', 'demo.myshopify.com')
      .set('x-shopify-event-id', eventId)
      .send(raw);
  };

  it('rejects invalid Shopify signatures and records the attempt', async () => {
    const res = await shopifyWebhook({ id: 1 }, { secret: 'wrong-secret' });
    expect(res.status).toBe(401);
    expect(await WebhookEvent.countDocuments({ status: 'REJECTED' })).toBe(1);
  });

  it('processes a verified event once, even if delivered twice', async () => {
    const store = await seedSandboxStore();
    await StoreIntegration.updateOne({ store: store._id }, { $set: { platform: 'shopify', externalShopId: 'demo.myshopify.com' } });
    expect((await shopifyWebhook({ id: 42, admin_graphql_api_id: 'gid://shopify/Order/42' })).status).toBe(200);
    expect((await shopifyWebhook({ id: 42, admin_graphql_api_id: 'gid://shopify/Order/42' })).status).toBe(200);
    expect(await WebhookEvent.countDocuments({ source: 'shopify', eventId: 'evt-1' })).toBe(1);
  });

  it('rejects unsigned WooCommerce and payment webhooks', async () => {
    const store = await seedSandboxStore();
    const integration = await StoreIntegration.findOne({ store: store._id });
    expect((await api().post(`/api/webhooks/woocommerce/${integration._id}`).send({ event: 'order.updated' })).status).toBe(401);
    enableTestPayments();
    expect((await api().post('/api/webhooks/payments/testpay').set('x-testpay-signature', 'nope').send({ events: [] })).status).toBe(401);
    expect((await api().post('/api/webhooks/payments/none').send({})).status).toBe(401);
  });
});

describe('deal lock across the lifecycle', () => {
  it('stays locked through payment and merchant confirmation, and releases once paid', async () => {
    enableTestPayments('testpay');
    const { group, people } = await fullGroup();
    await advanceGroup(group.id);
    const attempt = () => createGroup(people[0].auth, { url: `${TEE_URL}?ref=x`, addressId: people[0].address.id, selection: sel('tee-black-s') });
    expect((await attempt()).body.error.code).toBe('DEAL_IN_PROGRESS');
    await providerEvent(await startAll(group, people), 'AUTHORIZATION');
    expect((await GroupPost.findById(group.id)).status).toBe('AWAITING_MERCHANT_CONFIRMATION');
    expect((await attempt()).body.error.code).toBe('DEAL_IN_PROGRESS');
    await providerEvent(await Payment.find({ group: group.id }), 'CAPTURE');
    expect((await attempt()).status).toBe(201);
  });
});
