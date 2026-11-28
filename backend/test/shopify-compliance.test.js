import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { GroupMember } from '../src/modules/groups/groupMember.model.js';
import { ComplianceRequest } from '../src/modules/integrations/complianceRequest.model.js';
import { WebhookEvent } from '../src/modules/integrations/webhookEvent.model.js';
import { CustomerOrder } from '../src/modules/orders/order.models.js';
import { Store } from '../src/modules/stores/store.model.js';
import { StoreIntegration } from '../src/modules/stores/storeIntegration.model.js';
import { User } from '../src/modules/users/user.model.js';
import { api, registerUser, seedSandboxStore, useTestDatabase } from './helpers.js';

useTestDatabase();

const SHOP_A = 'shop-a.myshopify.com';
const SHOP_B = 'shop-b.myshopify.com';
const oid = () => new mongoose.Types.ObjectId();

const deliver = (topic, body, { secret = process.env.SHOPIFY_API_SECRET, shop = body.shop_domain, id = crypto.randomUUID(), hmac } = {}) => {
  const raw = JSON.stringify(body);
  const req = api()
    .post('/api/webhooks/shopify')
    .set('content-type', 'application/json')
    .set('x-shopify-topic', topic)
    .set('x-shopify-shop-domain', shop)
    .set('x-shopify-webhook-id', id); // compliance deliveries carry X-Shopify-Webhook-Id
  if (hmac !== null) req.set('x-shopify-hmac-sha256', hmac ?? crypto.createHmac('sha256', secret).update(raw).digest('base64'));
  return req.send(raw);
};

async function shopifyStore(domain) {
  const store = await seedSandboxStore({ domain: domain.replace('.myshopify.com', '.example') });
  await StoreIntegration.updateOne({ store: store._id }, { $set: { platform: 'shopify', externalShopId: domain } });
  return store;
}

/** A submitted order for `user` at `store`, with the personal data DealMate sends to the store. */
async function order(store, user, { email, phone = '+201001234567', shopifyOrder, status = 'MERCHANT_ACCEPTED' }) {
  const address = { recipientName: 'Mona Tester', phone, line1: '12 Nile St', city: 'Cairo', region: 'Cairo', regionCode: 'C', countryCode: 'EG' };
  const member = await GroupMember.create({ group: oid(), user: user._id, quantity: 1, itemsAmount: 50000, totalAmount: 50000, currency: 'EGP', shippingAddressId: oid(), shippingAddress: address });
  return CustomerOrder.create({
    groupOrder: oid(), group: member.group, member: member._id, user: user._id, store: store._id, status,
    product: { title: 'Cotton tee' }, offer: { title: '3 for 1,500' }, currency: 'EGP',
    itemsAmount: 50000, feesAmount: 0, totalAmount: 50000,
    shippingAddress: address, contact: { name: 'Mona Tester', email, phone },
    externalOrderId: shopifyOrder ? `gid://shopify/Order/${shopifyOrder}` : undefined, externalOrderName: shopifyOrder ? `#${shopifyOrder}` : undefined,
  });
}

async function world() {
  const a = await shopifyStore(SHOP_A);
  const b = await shopifyStore(SHOP_B);
  const mona = await registerUser({ name: 'Mona Tester' });
  const other = await registerUser({ name: 'Karim Other' });
  const monaUser = await User.findById(mona.user.id);
  const otherUser = await User.findById(other.user.id);
  const aOrder = await order(a, monaUser, { email: mona.email, shopifyOrder: 1001 });
  const aOrderByIdOnly = await order(a, monaUser, { email: 'old-address@example.com', phone: '+201009999999', shopifyOrder: 1002 });
  const aOther = await order(a, otherUser, { email: other.email, phone: '+201005555555', shopifyOrder: 1003 });
  const bOrder = await order(b, monaUser, { email: mona.email, shopifyOrder: 1001 }); // same person + same order number, other store
  return { a, b, mona, monaUser, aOrder, aOrderByIdOnly, aOther, bOrder };
}

const customerBody = (shop, mona, extra = {}) => ({
  shop_id: 954889,
  shop_domain: shop,
  customer: { id: 191167, email: mona.email, phone: '+201001234567' },
  ...extra,
});

describe('Shopify compliance webhooks — security', () => {
  it.each(['customers/data_request', 'customers/redact', 'shop/redact'])('%s: rejects invalid and missing HMAC with 401 and changes nothing', async (topic) => {
    const { mona, aOrder } = await world();
    const body = customerBody(SHOP_A, mona, { orders_requested: [1001], orders_to_redact: [1001] });
    expect((await deliver(topic, body, { secret: 'wrong-secret' })).status).toBe(401);
    expect((await deliver(topic, body, { hmac: null })).status).toBe(401);
    expect((await deliver(topic, body, { hmac: 'not-base64!!' })).status).toBe(401);
    expect(await ComplianceRequest.countDocuments()).toBe(0);
    expect((await CustomerOrder.findById(aOrder._id)).contact.email).toBe(mona.email);
    expect(await StoreIntegration.countDocuments({ connectionStatus: 'REVOKED' })).toBe(0);
  });

  it('rejects a signed request whose body names a different shop than the header', async () => {
    const { mona, bOrder } = await world();
    const res = await deliver('customers/redact', customerBody(SHOP_B, mona, { orders_to_redact: [1001] }), { shop: SHOP_A });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('SHOP_MISMATCH');
    expect((await CustomerOrder.findById(bOrder._id)).contact).toBeTruthy();
  });

  it('acknowledges an unknown shop with 200 and stores nothing', async () => {
    await world();
    const res = await deliver('shop/redact', { shop_id: 1, shop_domain: 'never-installed.myshopify.com' });
    expect(res.status).toBe(200);
    expect(await ComplianceRequest.countDocuments()).toBe(0);
  });

  it('processes a duplicate delivery once', async () => {
    const { mona } = await world();
    const body = customerBody(SHOP_A, mona, { orders_to_redact: [1001] });
    expect((await deliver('customers/redact', body, { id: 'dup-1' })).status).toBe(200);
    expect((await deliver('customers/redact', body, { id: 'dup-1' })).status).toBe(200);
    expect(await ComplianceRequest.countDocuments()).toBe(1);
    expect(await WebhookEvent.countDocuments({ source: 'shopify', eventId: 'dup-1' })).toBe(1);
  });
});

describe('customers/data_request', () => {
  it('builds an encrypted, store-scoped report that only admins can read', async () => {
    const { mona, aOrder, aOrderByIdOnly, aOther, bOrder } = await world();
    const res = await deliver('customers/data_request', customerBody(SHOP_A, mona, { orders_requested: [1002], data_request: { id: 9999 } }));
    expect(res.status).toBe(200);

    const record = await ComplianceRequest.findOne({ topic: 'customers/data_request' }).select('+reportEnc');
    expect(record.status).toBe('COMPLETED');
    expect(record.externalCustomerId).toBe('191167'); // Shopify id kept as such, never as a DealMate user id
    expect(record.matched.customerOrders).toBe(2);
    expect(record.reportEnc).toMatch(/^v1\./);
    expect(record.reportEnc).not.toContain(mona.email); // encrypted at rest
    expect(JSON.stringify(await ComplianceRequest.findById(record._id).lean())).not.toContain(mona.email);

    const admin = await registerUser({ admin: true });
    const list = await api().get('/api/admin/compliance-requests').set(admin.auth);
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain(mona.email);
    const report = await api().get(`/api/admin/compliance-requests/${record._id}/report`).set(admin.auth);
    expect(report.status).toBe(200);
    expect(report.headers['cache-control']).toBe('no-store');
    const ids = report.body.report.customerOrders.map((o) => o.dealmateOrderId).sort();
    expect(ids).toEqual([String(aOrder._id), String(aOrderByIdOnly._id)].sort()); // by email and by order id
    expect(ids).not.toContain(String(bOrder._id)); // other store
    expect(ids).not.toContain(String(aOther._id)); // other customer
    expect(report.body.report.customerOrders[0].shippingAddress.line1).toBe('12 Nile St');
    expect(report.body.report.groupMemberships).toHaveLength(2);
    expect(report.body.report.request.dataRequestId).toBe(9999);

    const notAdmin = await registerUser();
    expect((await api().get(`/api/admin/compliance-requests/${record._id}/report`).set(notAdmin.auth)).status).toBe(403);
    expect((await api().get(`/api/admin/compliance-requests/${record._id}/report`)).status).toBe(401);
  });

  it('records NO_MATCH for an unknown customer', async () => {
    await world();
    const res = await deliver('customers/data_request', { shop_id: 1, shop_domain: SHOP_A, customer: { id: 5, email: 'nobody@example.com' }, orders_requested: [424242] });
    expect(res.status).toBe(200);
    const record = await ComplianceRequest.findOne().select('+reportEnc');
    expect(record.status).toBe('NO_MATCH');
    expect(record.getReport().customerOrders).toEqual([]);
  });
});

describe('customers/redact', () => {
  it('removes personal data from that store only, keeps financial records and the DealMate account', async () => {
    const { mona, monaUser, aOrder, aOrderByIdOnly, aOther, bOrder } = await world();
    const res = await deliver('customers/redact', customerBody(SHOP_A, mona, { orders_to_redact: [1002] }));
    expect(res.status).toBe(200);

    for (const id of [aOrder._id, aOrderByIdOnly._id]) {
      const o = await CustomerOrder.findById(id).lean();
      expect(o.contact).toBeUndefined();
      expect(o.shippingAddress).toBeUndefined();
      expect(o.redactedAt).toBeInstanceOf(Date);
      // Legal retention: the financial record and the store's order reference remain.
      expect(o.totalAmount).toBe(50000);
      expect(o.status).toBe('MERCHANT_ACCEPTED');
      expect(o.externalOrderId).toMatch(/^gid:\/\/shopify\/Order\//);
      const m = await GroupMember.findById(o.member).select('+shippingAddress').lean();
      expect(m.shippingAddress).toBeUndefined();
      expect(m.redactedAt).toBeInstanceOf(Date);
    }
    // Isolation: same customer at another store, and other customers of this store, are untouched.
    expect((await CustomerOrder.findById(bOrder._id)).contact.email).toBe(mona.email);
    expect((await CustomerOrder.findById(aOther._id)).contact.email).toBeTruthy();
    // The DealMate account is the user's own relationship with DealMate — never deleted by a store.
    const user = await User.findById(monaUser._id);
    expect(user.email).toBe(mona.email);
    expect(await User.countDocuments()).toBe(2);

    const record = await ComplianceRequest.findOne({ topic: 'customers/redact' });
    expect(record.redacted.customerOrders).toBe(2);
    expect(record.redacted.groupMembers).toBe(2);
  });

  it('is idempotent across separate requests for the same customer', async () => {
    const { mona } = await world();
    const body = customerBody(SHOP_A, mona, { orders_to_redact: [1001] });
    await deliver('customers/redact', body);
    const again = await deliver('customers/redact', body);
    expect(again.status).toBe(200);
    const [, second] = await ComplianceRequest.find({ topic: 'customers/redact' }).sort({ createdAt: 1 });
    // Still matched through the store's order id (kept), but nothing left to remove.
    expect(second.status).toBe('COMPLETED');
    expect(second.matched.customerOrders).toBe(1);
    expect(second.redacted.customerOrders).toBe(0);
    // Once contact data is gone, an email-only request finds nothing — correctly reported as NO_MATCH.
    await deliver('customers/redact', customerBody(SHOP_A, mona));
    expect((await ComplianceRequest.findOne({ topic: 'customers/redact' }).sort({ createdAt: -1 })).status).toBe('NO_MATCH');
  });

  it('never matches every order when the payload identifies nobody', async () => {
    const { aOrder } = await world();
    const res = await deliver('customers/redact', { shop_id: 1, shop_domain: SHOP_A, customer: { id: 7 } });
    expect(res.status).toBe(200);
    expect((await ComplianceRequest.findOne()).status).toBe('NO_MATCH');
    expect((await CustomerOrder.findById(aOrder._id)).contact).toBeTruthy();
  });

  it('counts in-progress orders it had to redact for operations follow-up', async () => {
    const { a, monaUser, mona } = await world();
    await order(a, monaUser, { email: mona.email, status: 'PENDING_SUBMISSION' });
    await deliver('customers/redact', customerBody(SHOP_A, mona));
    expect((await ComplianceRequest.findOne()).inFlightOrders).toBe(1);
  });
});

describe('shop/redact', () => {
  it('revokes credentials and removes the store’s personal data, keeping financial records and other stores', async () => {
    const { a, b, mona, aOrder, aOther, bOrder } = await world();
    const integration = await StoreIntegration.findOne({ store: a._id });
    integration.setCredentials({ accessToken: 'shpat_secret', refreshToken: 'shprt_secret' });
    await integration.save();
    await deliver('customers/data_request', customerBody(SHOP_A, mona));

    const res = await deliver('shop/redact', { shop_id: 954889, shop_domain: SHOP_A });
    expect(res.status).toBe(200);

    const after = await StoreIntegration.findOne({ store: a._id }).select('+credentialsEnc +webhookSecretEnc').lean();
    expect(after.credentialsEnc).toBeUndefined();
    expect(after.webhookSecretEnc).toBeUndefined();
    expect(after.connectionStatus).toBe('REVOKED');
    expect((await Store.findById(a._id)).groupBuyingEnabled).toBe(false);
    expect(await Store.countDocuments({ _id: a._id })).toBe(1); // referenced by financial records

    for (const id of [aOrder._id, aOther._id]) {
      const o = await CustomerOrder.findById(id).lean();
      expect(o.contact).toBeUndefined();
      expect(o.shippingAddress).toBeUndefined();
      expect(o.totalAmount).toBe(50000);
    }
    // Earlier export reports for this store are purged.
    const dr = await ComplianceRequest.findOne({ topic: 'customers/data_request' }).select('+reportEnc');
    expect(dr.reportEnc).toBeUndefined();
    expect(dr.reportPurgedAt).toBeInstanceOf(Date);
    const admin = await registerUser({ admin: true });
    expect((await api().get(`/api/admin/compliance-requests/${dr._id}/report`).set(admin.auth)).status).toBe(409);

    // Other store untouched.
    expect((await CustomerOrder.findById(bOrder._id)).contact.email).toBe(mona.email);
    expect((await StoreIntegration.findOne({ store: b._id })).connectionStatus).not.toBe('REVOKED');

    // Idempotent on a fresh delivery.
    expect((await deliver('shop/redact', { shop_id: 954889, shop_domain: SHOP_A })).status).toBe(200);
    const [, second] = await ComplianceRequest.find({ topic: 'shop/redact' }).sort({ createdAt: 1 });
    expect(second.redacted.customerOrders).toBe(0);
  });
});
