import mongoose from 'mongoose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GroupPost } from '../src/modules/groups/groupPost.model.js';
import { SANDBOX_PRODUCTS } from '../src/modules/integrations/sandbox/catalog.js';
import { Notification } from '../src/modules/notifications/notification.model.js';
import { advanceGroup } from '../src/modules/orders/fulfillment.service.js';
import { CustomerOrder, GroupOrder } from '../src/modules/orders/order.models.js';
import { Commission } from '../src/modules/commissions/commission.model.js';
import { Payment } from '../src/modules/payments/payment.models.js';
import { applyProviderEvent } from '../src/modules/payments/payments.service.js';
import { csvCell } from '../src/modules/prelaunch/analytics.service.js';
import { extractProductMetadata, parseDisplayedPrice } from '../src/modules/prelaunch/metadata.js';
import { ExternalStore, PrelaunchGroup, PrelaunchMember, PrelaunchProduct } from '../src/modules/prelaunch/prelaunch.models.js';
import { clearPageCache, expirePrelaunchGroups, pageFetcher } from '../src/modules/prelaunch/prelaunch.service.js';
import { PRELAUNCH_TRANSITIONS, transitionPrelaunch } from '../src/modules/prelaunch/stateMachine.js';
import { Shipment } from '../src/modules/shipments/shipment.model.js';
import { User } from '../src/modules/users/user.model.js';
import { fetchProductPage } from '../src/utils/pageFetch.js';
import { addAddress, api, createGroup, disableTestPayments, enableTestPayments, idem, registerUser, resolveDeal, seedSandboxStore, TEE_URL, useTestDatabase } from './helpers.js';

useTestDatabase();

const SHOP = 'example-fashion.com';
const DRESS_URL = `https://www.${SHOP}/products/linen-dress?utm_source=instagram&fbclid=abc`;
const BAG_URL = `https://${SHOP}/products/canvas-tote`;

function html({ title = 'Linen Summer Dress', image = 'https://cdn.example-fashion.com/dress.jpg', price = '1,250.00', currency = 'EGP', siteName = 'Example Fashion Store', canonical, extra = '' } = {}) {
  return `<!doctype html><html><head>
    <title>${title} | ${siteName}</title>
    <meta property="og:title" content="${title}">
    <meta property="og:site_name" content="${siteName}">
    <meta property="og:image" content="${image}">
    <meta property="product:price:amount" content="${price}">
    <meta property="product:price:currency" content="${currency}">
    ${canonical ? `<link rel="canonical" href="${canonical}">` : ''}
    ${extra}
  </head><body><script>window.evil = true</script></body></html>`;
}

const fetched = [];
function servePage(pages = {}) {
  fetched.length = 0;
  pageFetcher.fetch = async (url) => {
    fetched.push(url);
    const body = Object.entries(pages).find(([k]) => url.includes(k))?.[1];
    if (body === undefined) return { ok: false, reason: 'UNREACHABLE' };
    return { ok: true, finalUrl: url, html: body };
  };
}
const realFetch = pageFetcher.fetch;
beforeEach(() => {
  clearPageCache();
  servePage({ 'linen-dress': html(), 'canvas-tote': html({ title: 'Canvas Tote', price: '300' }) });
});
afterEach(() => {
  pageFetcher.fetch = realFetch;
});

async function customer(name) {
  return registerUser(name ? { name } : {});
}

const DRESS_PRODUCT = { title: 'Linen Summer Dress', imageUrl: 'https://cdn.example-fashion.com/dress.jpg', expectedPrice: { amount: 125000, currency: 'EGP' }, options: [{ name: 'Size', values: ['S', 'M', 'L'] }] };

async function createPrelaunch(auth, { url = DRESS_URL, product = DRESS_PRODUCT, targetQuantity = 6, durationDays = 14, lines = [{ options: { Size: 'M' }, quantity: 1 }] } = {}) {
  return api().post('/api/prelaunch/groups').set(auth).set(idem()).send({ url, product: product ?? undefined, targetQuantity, durationDays, lines });
}
const join = (auth, id, lines = [{ options: { Size: 'S' }, quantity: 1 }]) => api().post(`/api/prelaunch/groups/${id}/join`).set(auth).set(idem()).send({ lines });

// ---------------------------------------------------------------------------------------------------
describe('A. product submission from any website', () => {
  it('previews an arbitrary product URL with unverified extracted details', async () => {
    const u = await customer();
    const res = await api().post('/api/prelaunch/preview').set(u.auth).send({ url: DRESS_URL });
    expect(res.status).toBe(200);
    expect(res.body.canonicalUrl).toBe(`https://${SHOP}/products/linen-dress`);
    expect(res.body.store).toMatchObject({ domain: SHOP, name: 'Example Fashion Store', partnershipStatus: 'NOT_CONTACTED', isPartner: false });
    expect(res.body.extraction).toBe('EXTRACTED');
    expect(res.body.suggested).toMatchObject({ title: 'Linen Summer Dress', imageUrl: 'https://cdn.example-fashion.com/dress.jpg', expectedPrice: { amount: 125000, currency: 'EGP' } });
    expect(fetched).toEqual([`https://${SHOP}/products/linen-dress`]); // tracking params never sent out
  });

  it('creates a Pre-Launch Group that is explicitly not purchasable', async () => {
    const u = await customer();
    const res = await createPrelaunch(u.auth);
    expect(res.status).toBe(201);
    expect(res.body.group).toMatchObject({ kind: 'PRE_LAUNCH', status: 'OPEN', purchasable: false, requiredQuantity: 6, requestedQuantity: 1, memberCount: 1, finalOffer: null });
    expect(res.body.group.product).toMatchObject({ detailsSource: 'EXTRACTED', detailsReviewed: false, expectedPrice: { amount: 125000, currency: 'EGP' } });
    expect(res.body.viewer.membership).toMatchObject({ role: 'CREATOR', quantity: 1, lines: [{ label: 'Size: M', quantity: 1 }] });
    // No address, order, payment or partner-group record was created.
    expect(await GroupPost.countDocuments()).toBe(0);
    expect(await CustomerOrder.countDocuments()).toBe(0);
    expect(await Payment.countDocuments()).toBe(0);
  });

  it('rejects invalid and non-product links', async () => {
    const u = await customer();
    for (const url of ['not a link', 'ftp://example.com/x', 'https://user:pw@shop.example/p']) {
      const r = await api().post('/api/prelaunch/preview').set(u.auth).send({ url });
      expect(r.status, url).toBe(400);
      expect(r.body.error.code).toBe('INVALID_URL');
    }
    const home = await api().post('/api/prelaunch/preview').set(u.auth).send({ url: 'https://example-fashion.com/' });
    expect(home.status).toBe(422);
    expect(home.body.error.code).toBe('NOT_A_PRODUCT_LINK');
  });

  it('refuses unsafe (SSRF) targets before any network request', async () => {
    const u = await customer();
    for (const url of ['https://localhost/products/x', 'https://127.0.0.1/products/x', 'https://10.0.0.5/p/1', 'https://169.254.169.254/latest/meta-data', 'https://[::1]/x', 'https://intranet.corp/x', 'https://shop.internal/products/x', 'https://shop.example:8443/products/x']) {
      const r = await api().post('/api/prelaunch/preview').set(u.auth).send({ url });
      expect(r.status, url).toBe(400);
      expect(r.body.error.code).toBe('INVALID_URL');
      expect(JSON.stringify(r.body)).not.toMatch(/ECONN|ENOTFOUND|EPRIVATE/);
    }
    expect(fetched).toHaveLength(0);
  });

  it('the page fetcher itself refuses private / internal addresses and plain http', async () => {
    for (const url of ['https://127.0.0.1/x', 'https://localhost/x', 'http://example.com/x', 'https://192.168.1.10/x']) {
      expect(await fetchProductPage(url), url).toEqual({ ok: false, reason: 'BLOCKED' });
    }
  });

  it('normalizes the store: www, tracking params and different products map to one store', async () => {
    const a = await customer();
    const b = await customer();
    expect((await createPrelaunch(a.auth)).status).toBe(201);
    expect((await createPrelaunch(b.auth, { url: `${BAG_URL}/?utm_campaign=x`, product: { title: 'Canvas Tote' }, lines: [{ options: {}, quantity: 1 }] })).status).toBe(201);
    expect(await ExternalStore.countDocuments()).toBe(1);
    expect(await PrelaunchProduct.countDocuments()).toBe(2);
    const other = await createPrelaunch(b.auth, { url: 'https://shop-b.myshopify.com/products/linen-dress', product: { title: 'Dress' }, lines: [{ options: {}, quantity: 1 }] });
    expect(other.status).toBe(201);
    expect(await ExternalStore.countDocuments()).toBe(2); // different subdomains are different stores
  });

  it('recognizes the same product across tracking, variant and collection URLs (one active group)', async () => {
    const a = await customer();
    const b = await customer();
    const first = await createPrelaunch(a.auth);
    const sameUrls = [`https://${SHOP}/products/linen-dress?variant=123&gclid=x`, `https://${SHOP}/collections/summer/products/linen-dress`, `https://${SHOP}/en/products/linen-dress/`];
    for (const url of sameUrls) {
      const p = await api().post('/api/prelaunch/preview').set(b.auth).send({ url });
      expect(p.body.product?.id, url).toBe(first.body.group.product.id);
      expect(p.body.existingGroup).toMatchObject({ id: first.body.group.id, joinable: true, remainingQuantity: 5 });
    }
    const dup = await createPrelaunch(b.auth, { url: sameUrls[0] });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ACTIVE_GROUP_EXISTS');
    expect(dup.body.error.details.group.id).toBe(first.body.group.id);
    expect(await PrelaunchProduct.countDocuments()).toBe(1);
  });

  it('uses the page’s own same-store canonical link to merge product URLs', async () => {
    servePage({ 'item.php': html({ title: 'Wool Scarf', canonical: `https://${SHOP}/products/wool-scarf` }) });
    const a = await customer();
    await createPrelaunch(a.auth, { url: `https://${SHOP}/products/wool-scarf`, product: { title: 'Wool Scarf' }, lines: [{ options: {}, quantity: 1 }] });
    const p = await api().post('/api/prelaunch/preview').set(a.auth).send({ url: `https://${SHOP}/item.php?id=77` });
    expect(p.body.extraction).toBe('EXISTING');
    expect(p.body.existingGroup).not.toBeNull();
  });

  it('extraction failure falls back to manual details (still a Pre-Launch Group)', async () => {
    servePage({});
    const u = await customer();
    const p = await api().post('/api/prelaunch/preview').set(u.auth).send({ url: 'https://unknown-shop.eg/p/123' });
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ extraction: 'FAILED', suggested: null, product: null });
    const missing = await createPrelaunch(u.auth, { url: 'https://unknown-shop.eg/p/123', product: null, lines: [{ options: {}, quantity: 1 }] });
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('PRODUCT_DETAILS_REQUIRED');
    const ok = await createPrelaunch(u.auth, {
      url: 'https://unknown-shop.eg/p/123',
      product: { title: 'Hand-made <b>lamp</b><script>alert(1)</script>', description: 'Brass, 40 cm', options: [{ name: 'Finish', values: ['Gold', 'Silver'] }], notes: 'Seen at their Zamalek shop' },
      lines: [{ options: { Finish: 'Gold' }, quantity: 2 }],
    });
    expect(ok.status).toBe(201);
    expect(ok.body.group.product).toMatchObject({ detailsSource: 'MANUAL', title: 'Hand-made lamp alert(1)' });
    expect(ok.body.group.store.name).toBe('unknown-shop.eg');
  });

  it('rejects unsafe image links and inconsistent options', async () => {
    const u = await customer();
    const badImg = await createPrelaunch(u.auth, { product: { ...DRESS_PRODUCT, imageUrl: 'http://10.0.0.1/x.png' } });
    expect(badImg.body.error.code).toBe('INVALID_IMAGE_URL');
    const badOpt = await createPrelaunch(u.auth, { lines: [{ options: { Size: 'XXL' }, quantity: 1 }] });
    expect(badOpt.status).toBe(422);
    expect(badOpt.body.error.code).toBe('INVALID_OPTION');
    const tooLow = await createPrelaunch(u.auth, { targetQuantity: 2, lines: [{ options: { Size: 'M' }, quantity: 2 }] });
    expect(tooLow.body.error.code).toBe('TARGET_TOO_LOW');
  });

  it('partner stores keep the integrated flow; unknown stores get the pre-launch hint', async () => {
    await seedSandboxStore();
    const u = await customer();
    const partner = await api().post('/api/prelaunch/preview').set(u.auth).send({ url: TEE_URL });
    expect(partner.status).toBe(409);
    expect(partner.body.error.code).toBe('PARTNER_STORE');
    const unknown = await resolveDeal(u.auth, DRESS_URL);
    expect(unknown.status).toBe(422);
    expect(unknown.body.error).toMatchObject({ code: 'STORE_NOT_SUPPORTED', details: { prelaunch: true } });
  });

  it('merchant accounts cannot create or join Pre-Launch Groups', async () => {
    const m = await customer();
    await User.updateOne({ email: m.email }, { $set: { role: 'merchant' } });
    const login = await api().post('/api/auth/login').send({ email: m.email, password: 'correct-horse-42' });
    const res = await createPrelaunch({ Authorization: `Bearer ${login.body.accessToken}` });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('MERCHANT_ACCOUNT');
  });
});

describe('metadata extraction (text only, sanitized)', () => {
  it('reads JSON-LD Product data, decodes entities and resolves relative images', () => {
    const page = `<html><head><title>x</title><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product","name":"Tom &amp; Jerry Mug","image":["/img/mug.png"],"description":"<p>Ceramic</p>","offers":{"price":"99.50","priceCurrency":"egp"}}]}</script></head></html>`;
    const m = extractProductMetadata(page, 'https://mugs.example/products/mug');
    expect(m).toMatchObject({ title: 'Tom & Jerry Mug', description: 'Ceramic', imageUrl: 'https://mugs.example/img/mug.png', expectedPrice: { amount: 9950, currency: 'EGP' } });
  });

  it('drops insecure images, bidi/control characters and never evaluates scripts', () => {
    const m = extractProductMetadata(html({ title: 'Safe‮ name', image: 'http://cdn.example/x.jpg' }), 'https://s.example/p');
    expect(m.title).toBe('Safe name');
    expect(m.imageUrl).toBeNull();
    expect(globalThis.evil).toBeUndefined();
  });

  it('parses displayed prices conservatively', () => {
    expect(parseDisplayedPrice('1,250.00')).toBe(125000);
    expect(parseDisplayedPrice('1.250,50')).toBe(125050);
    expect(parseDisplayedPrice('EGP 450')).toBe(45000);
    expect(parseDisplayedPrice('12,5')).toBe(1250);
    expect(parseDisplayedPrice('free')).toBeNull();
    expect(parseDisplayedPrice('0')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------
describe('B. group participation', () => {
  it('members request several units; units and participants are counted separately', async () => {
    const a = await customer('Mona Adel');
    const b = await customer();
    const g = (await createPrelaunch(a.auth, { targetQuantity: 10 })).body.group;
    const res = await join(b.auth, g.id, [{ options: { Size: 'S' }, quantity: 2 }, { options: { Size: 'L' }, quantity: 1 }, { options: { Size: 'S' }, quantity: 1 }]);
    expect(res.status).toBe(200);
    expect(res.body.group).toMatchObject({ requestedQuantity: 5, memberCount: 2, remainingQuantity: 5 });
    expect(res.body.viewer.membership.lines).toEqual([
      { options: [{ name: 'Size', value: 'S' }], label: 'Size: S', quantity: 3 },
      { options: [{ name: 'Size', value: 'L' }], label: 'Size: L', quantity: 1 },
    ]);
    expect(res.body.variantDemand).toEqual(expect.arrayContaining([{ label: 'Size: S', quantity: 3 }, { label: 'Size: M', quantity: 1 }, { label: 'Size: L', quantity: 1 }]));
    // Public member list: first name + initial, no contact data.
    expect(res.body.members[0].user.name).toBe('Mona A.');
    expect(JSON.stringify(res.body)).not.toContain(a.email);
    expect(await Notification.countDocuments({ type: 'PRELAUNCH_JOINED' })).toBe(1);
  });

  it('prevents overfilling and duplicate membership', async () => {
    const a = await customer();
    const b = await customer();
    const g = (await createPrelaunch(a.auth, { targetQuantity: 4 })).body.group;
    const over = await join(b.auth, g.id, [{ options: { Size: 'S' }, quantity: 4 }]);
    expect(over.status).toBe(409);
    expect(over.body.error).toMatchObject({ code: 'NOT_ENOUGH_SPOTS', details: { count: 3 } });
    expect((await join(b.auth, g.id)).status).toBe(200);
    const again = await join(b.auth, g.id);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_MEMBER');
    const self = await join(a.auth, g.id);
    expect(self.body.error.code).toBe('ALREADY_MEMBER');
  });

  it('concurrent joins never exceed the target and counters match memberships', async () => {
    const a = await customer();
    const g = (await createPrelaunch(a.auth, { targetQuantity: 6 })).body.group;
    const users = await Promise.all(Array.from({ length: 6 }, () => customer()));
    const results = await Promise.all(users.map((u) => join(u.auth, g.id, [{ options: { Size: 'M' }, quantity: 2 }])));
    expect(results.filter((r) => r.status === 200)).toHaveLength(2);
    const doc = await PrelaunchGroup.findById(g.id);
    const members = await PrelaunchMember.find({ group: g.id, status: 'ACTIVE' });
    expect(doc.requestedQuantity).toBe(members.reduce((s, m) => s + m.quantity, 0));
    expect(doc.requestedQuantity).toBe(5);
    expect(doc.memberCount).toBe(members.length);
  });

  it('reaching the target completes the group (interest only) and frees the product for a new group', async () => {
    const a = await customer();
    const b = await customer();
    const g = (await createPrelaunch(a.auth, { targetQuantity: 3 })).body.group;
    const res = await join(b.auth, g.id, [{ options: { Size: 'L' }, quantity: 2 }]);
    expect(res.body.group).toMatchObject({ status: 'COMPLETED', requestedQuantity: 3, purchasable: false });
    expect((await PrelaunchGroup.findById(g.id)).activeProductKey).toBeUndefined();
    expect(await Notification.countDocuments({ type: 'PRELAUNCH_COMPLETED' })).toBe(2);
    expect((await join(await customer().then((c) => c.auth), g.id)).body.error.code).toBe('GROUP_NOT_OPEN');
    const next = await createPrelaunch(b.auth);
    expect(next.status).toBe(201);
    expect(await Payment.countDocuments()).toBe(0);
    expect(await CustomerOrder.countDocuments()).toBe(0);
  });

  it('leaving and cancelling update counts; expiry closes open groups', async () => {
    const a = await customer();
    const b = await customer();
    const g = (await createPrelaunch(a.auth, { targetQuantity: 10 })).body.group;
    await join(b.auth, g.id, [{ options: { Size: 'S' }, quantity: 3 }]);
    const left = await api().post(`/api/prelaunch/groups/${g.id}/leave`).set(b.auth);
    expect(left.body.group).toMatchObject({ requestedQuantity: 1, memberCount: 1 });
    expect((await api().post(`/api/prelaunch/groups/${g.id}/leave`).set(a.auth)).body.error.code).toBe('CREATOR_CANNOT_LEAVE');
    expect((await api().post(`/api/prelaunch/groups/${g.id}/cancel`).set(b.auth)).status).toBe(403);

    await PrelaunchGroup.updateOne({ _id: g.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await expirePrelaunchGroups()).toBe(1);
    expect((await PrelaunchGroup.findById(g.id)).status).toBe('EXPIRED');
  });

  it('lists the customer’s Pre-Launch Groups', async () => {
    const a = await customer();
    await createPrelaunch(a.auth);
    const mine = await api().get('/api/me/prelaunch-groups').set(a.auth);
    expect(mine.body.groups).toHaveLength(1);
    expect(mine.body.groups[0]).toMatchObject({ kind: 'PRE_LAUNCH', membership: { role: 'CREATOR' } });
    const feed = await api().get(`/api/prelaunch/groups?store=${SHOP}`);
    expect(feed.body.groups).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------
describe('C. payment and order restrictions', () => {
  afterEach(() => disableTestPayments());

  async function prelaunchId() {
    const a = await customer();
    const res = await createPrelaunch(a.auth);
    return { id: res.body.group.id, a };
  }

  it('the payment API refuses Pre-Launch Groups even with a live payment provider', async () => {
    enableTestPayments();
    const { id, a } = await prelaunchId();
    const res = await api().post(`/api/groups/${id}/payments`).set(a.auth).set(idem());
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PRE_LAUNCH_NOT_PURCHASABLE');
    expect(await Payment.countDocuments()).toBe(0);
  });

  it('partner reservation / checkout endpoints cannot address a Pre-Launch Group', async () => {
    const { id, a } = await prelaunchId();
    const hold = await api().post(`/api/groups/${id}/reservations`).set(a.auth).set(idem()).send({ selection: [{ componentKey: 'x', variantId: 'y', quantity: 1 }] });
    expect(hold.status).toBe(404);
    expect((await api().get(`/api/groups/${id}`)).status).toBe(404);
  });

  it('payments, orders, group orders, commissions and shipments cannot be created for it, even directly', async () => {
    const { id, a } = await prelaunchId();
    const oid = () => new mongoose.Types.ObjectId();
    const store = oid();
    await expect(Payment.create({ user: a.user.id, group: id, member: oid(), customerOrder: oid(), provider: 'testpay', amount: 100, currency: 'EGP', idempotencyKey: 'k1' })).rejects.toMatchObject({ code: 'PRE_LAUNCH_NOT_PURCHASABLE' });
    await expect(CustomerOrder.create({ groupOrder: oid(), group: id, member: oid(), user: a.user.id, store, status: 'AWAITING_PAYMENT', currency: 'EGP', itemsAmount: 1, totalAmount: 1 })).rejects.toMatchObject({ code: 'PRE_LAUNCH_NOT_PURCHASABLE' });
    await expect(GroupOrder.create({ group: id, store, status: 'AWAITING_PAYMENT', currency: 'EGP', totalAmount: 1 })).rejects.toMatchObject({ code: 'PRE_LAUNCH_NOT_PURCHASABLE' });
    await expect(Commission.create({ customerOrder: oid(), group: id, store, rateBps: 100, baseAmount: 1, amount: 0, currency: 'EGP' })).rejects.toMatchObject({ code: 'PRE_LAUNCH_NOT_PURCHASABLE' });
    // Even a customer order smuggled in below the model layer can't get a shipment.
    const coId = oid();
    await mongoose.connection.collection('customerorders').insertOne({ _id: coId, group: new mongoose.Types.ObjectId(id) });
    await expect(Shipment.create({ customerOrder: coId, user: a.user.id, store, externalShipmentId: 's1' })).rejects.toMatchObject({ code: 'PRE_LAUNCH_NOT_PURCHASABLE' });
    expect(await Payment.countDocuments()).toBe(0);
    expect(await GroupOrder.countDocuments()).toBe(0);
    expect(await Shipment.countDocuments()).toBe(0);
  });

  it('a provider webhook can never move a Pre-Launch payment to paid', async () => {
    const { id, a } = await prelaunchId();
    const pid = new mongoose.Types.ObjectId();
    await mongoose.connection.collection('payments').insertOne({ _id: pid, user: new mongoose.Types.ObjectId(a.user.id), group: new mongoose.Types.ObjectId(id), provider: 'testpay', providerPaymentId: 'tp_x', amount: 100, currency: 'EGP', status: 'CREATED' });
    const r = await applyProviderEvent('testpay', { providerPaymentId: 'tp_x', providerTransactionId: 't1', type: 'CAPTURE', status: 'SUCCEEDED', amount: 100, currency: 'EGP' });
    expect(r).toMatchObject({ applied: false, ignored: true });
    expect((await mongoose.connection.collection('payments').findOne({ _id: pid })).status).toBe('CREATED');
  });

  it('the purchase lifecycle never runs for a Pre-Launch Group and no state is a payment state', async () => {
    const { id } = await prelaunchId();
    expect(await advanceGroup(id)).toBeNull();
    const states = new Set(Object.entries(PRELAUNCH_TRANSITIONS).flatMap(([from, to]) => [from, ...to]));
    for (const s of ['FULL', 'AWAITING_PAYMENT', 'PAID', 'PROCESSING', 'SHIPPED', 'AWAITING_MERCHANT_CONFIRMATION', 'REFUND_PENDING']) expect(states.has(s)).toBe(false);
    await expect(transitionPrelaunch(id, 'OPEN', 'PAID')).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  it('customers cannot use admin controls; admins cannot set arbitrary states', async () => {
    const { id, a } = await prelaunchId();
    const store = await ExternalStore.findOne();
    expect((await api().patch(`/api/admin/prelaunch/stores/${store._id}`).set(a.auth).send({ partnershipStatus: 'ACTIVE_PARTNER' })).status).toBe(403);
    expect((await api().post(`/api/admin/prelaunch/groups/${id}/revalidation`).set(a.auth)).status).toBe(403);
    expect((await api().get('/api/admin/prelaunch/stores').set(a.auth)).status).toBe(403);
    const admin = await registerUser({ admin: true });
    const paid = await api().post(`/api/admin/prelaunch/groups/${id}/status`).set(admin.auth).send({ to: 'PAID', reason: 'try it' });
    expect(paid.status).toBe(400);
    expect((await PrelaunchGroup.findById(id)).status).toBe('OPEN');
  });
});

// ---------------------------------------------------------------------------------------------------
describe('D. partner conversion', () => {
  const tee = SANDBOX_PRODUCTS.find((p) => p.id === 'p-tee');
  const original = structuredClone(tee.variants);
  afterEach(() => {
    tee.variants.splice(0, tee.variants.length, ...structuredClone(original));
  });

  /** A completed Pre-Launch Group for a tee on example-fashion.com, which later partners (sandbox). */
  async function completedGroup({ expected = 50000 } = {}) {
    const a = await customer();
    const b = await customer();
    const res = await createPrelaunch(a.auth, {
      url: `https://${SHOP}/products/everyday-cotton-tee`,
      product: { title: 'Cotton Tee', expectedPrice: { amount: expected, currency: 'EGP' }, options: [{ name: 'Size', values: ['S', 'M'] }] },
      targetQuantity: 3,
    });
    await join(b.auth, res.body.group.id, [{ options: { Size: 'S' }, quantity: 2 }]);
    const admin = await registerUser({ admin: true });
    const ext = await ExternalStore.findOne({ domain: SHOP });
    return { a, b, admin, id: res.body.group.id, ext };
  }
  const patchStore = (admin, ext, body) => api().patch(`/api/admin/prelaunch/stores/${ext._id}`).set(admin.auth).send(body);
  const revalidate = (admin, id, body = {}) =>
    api()
      .post(`/api/admin/prelaunch/groups/${id}/revalidate`)
      .set(admin.auth)
      .send({ partnerProductUrl: `https://${SHOP}/products/everyday-cotton-tee`, shippingConfirmed: true, shippingNote: 'Free delivery in Cairo within 5 days', ...body });

  it('partnership statuses move reached-target groups through outreach, without any purchase', async () => {
    const { admin, id, ext } = await completedGroup();
    expect((await patchStore(admin, ext, { partnershipStatus: 'CONTACTED' })).status).toBe(200);
    expect((await PrelaunchGroup.findById(id)).status).toBe('STORE_OUTREACH');
    await patchStore(admin, ext, { partnershipStatus: 'IN_NEGOTIATION' });
    expect((await PrelaunchGroup.findById(id)).status).toBe('PARTNERSHIP_PENDING');
    expect(await Notification.countDocuments({ type: 'PRELAUNCH_STATUS' })).toBe(4);
    const audit = await api().get(`/api/admin/prelaunch/stores/${ext._id}`).set(admin.auth);
    expect(audit.body.audit.map((x) => x.to)).toEqual(['IN_NEGOTIATION', 'CONTACTED']);
  });

  it('ACTIVE_PARTNER requires an eligible DealMate store whose verified domains include the store', async () => {
    const { admin, id, ext } = await completedGroup();
    expect((await patchStore(admin, ext, { partnershipStatus: 'ACTIVE_PARTNER' })).body.error.code).toBe('PARTNER_STORE_REQUIRED');
    const notReady = await seedSandboxStore({ domain: SHOP, enabled: false });
    expect((await patchStore(admin, ext, { partnershipStatus: 'ACTIVE_PARTNER', partnerStoreId: String(notReady._id) })).body.error.code).toBe('PARTNER_NOT_ELIGIBLE');
    const elsewhere = await seedSandboxStore({ domain: 'other-shop.example' });
    expect((await patchStore(admin, ext, { partnershipStatus: 'ACTIVE_PARTNER', partnerStoreId: String(elsewhere._id) })).body.error.code).toBe('PARTNER_DOMAIN_MISMATCH');
    expect((await PrelaunchGroup.findById(id)).status).toBe('COMPLETED');
  });

  it('full conversion: approval → revalidation (price change, stock) → explicit member acceptance; never an order', async () => {
    const { a, b, admin, id, ext } = await completedGroup({ expected: 45000 });
    // Revalidation can't happen before the store is an active partner.
    expect((await api().post(`/api/admin/prelaunch/groups/${id}/revalidation`).set(admin.auth)).body.error.code).toBe('STORE_NOT_PARTNER');

    await PrelaunchGroup.updateOne({ _id: id }, {}); // no-op, keeps ordering explicit
    const partner = await seedSandboxStore({ domain: SHOP });
    const approved = await patchStore(admin, ext, { partnershipStatus: 'ACTIVE_PARTNER', partnerStoreId: String(partner._id) });
    expect(approved.status).toBe(200);
    expect((await PrelaunchGroup.findById(id)).status).toBe('PARTNER_APPROVED');
    // New groups for a partner domain use the integrated flow from now on.
    expect((await createPrelaunch(a.auth, { url: `https://${SHOP}/products/home-brew-starter-set` })).body.error.code).toBe('PARTNER_STORE');

    expect((await revalidate(admin, id)).body.error.code).toBe('GROUP_NOT_REVALIDATING');
    expect((await api().post(`/api/admin/prelaunch/stores/${ext._id}/revalidation`).set(admin.auth)).body.marked).toBe(1);
    expect((await revalidate(admin, id, { shippingConfirmed: false })).body.error.code).toBe('SHIPPING_NOT_CONFIRMED');

    // Out of stock at the partner: the group stays blocked and members are told.
    for (const v of tee.variants) v.available = false;
    const oos = await revalidate(admin, id);
    expect(oos.status).toBe(200);
    expect(oos.body.result.code).toBe('OUT_OF_STOCK');
    expect(oos.body.group).toMatchObject({ status: 'REVALIDATION_REQUIRED', blockedReason: 'OUT_OF_STOCK' });
    tee.variants.splice(0, tee.variants.length, ...structuredClone(original));

    // Price is higher (500) than what members saw (450): blocked until operations set final terms.
    const changed = await revalidate(admin, id);
    expect(changed.body.result.code).toBe('PRICE_CHANGED');
    expect(await Notification.countDocuments({ type: 'PRELAUNCH_REVALIDATION_BLOCKED' })).toBe(4);
    const ready = await revalidate(admin, id, { acceptPriceChange: true, terms: 'Bundle of 3 tees at EGP 500 each.' });
    expect(ready.status).toBe(200);
    expect(ready.body.group).toMatchObject({ status: 'READY_FOR_CONFIRMATION', purchasable: false, confirmedQuantity: 0 });
    expect(ready.body.group.finalOffer).toMatchObject({ currency: 'EGP', unitPriceFrom: 50000, unitPriceTo: 50000, priceChanged: true, partnerProductUrl: `https://${SHOP}/products/everyday-cotton-tee` });
    expect(await Notification.countDocuments({ type: 'PRELAUNCH_FINAL_OFFER' })).toBe(2);

    // Each member must explicitly accept.
    const noConsent = await api().post(`/api/prelaunch/groups/${id}/final-offer`).set(b.auth).send({ decision: 'ACCEPT' });
    expect(noConsent.status).toBe(400);
    const accepted = await api().post(`/api/prelaunch/groups/${id}/final-offer`).set(b.auth).send({ decision: 'ACCEPT', acceptTerms: true });
    expect(accepted.status).toBe(200);
    expect(accepted.body.group.confirmedQuantity).toBe(2);
    expect(accepted.body.viewer.membership.decision).toBe('ACCEPTED');
    expect(accepted.body.next.partnerProductUrl).toBe(`https://${SHOP}/products/everyday-cotton-tee`);
    const declined = await api().post(`/api/prelaunch/groups/${id}/final-offer`).set(b.auth).send({ decision: 'DECLINE' });
    expect(declined.body.group.confirmedQuantity).toBe(0);
    expect(declined.body.next).toBeNull();

    // Nothing was ordered or charged at any point.
    expect(await GroupPost.countDocuments()).toBe(0);
    expect(await CustomerOrder.countDocuments()).toBe(0);
    expect(await Payment.countDocuments()).toBe(0);

    // Accepting members join the partner through the normal flow (its own holds, address and payment).
    const address = await addAddress(b.auth);
    const partnerGroup = await createGroup(b.auth, { url: accepted.body.next.partnerProductUrl, addressId: address.id, selection: [{ componentKey: 'tee', variantId: 'tee-black-s', quantity: 1 }] });
    expect(partnerGroup.status).toBe(201);
    expect(partnerGroup.body.group.status).toBe('OPEN');
    expect(await Payment.countDocuments()).toBe(0);

    // If the partnership ends, the final offer is withdrawn.
    await patchStore(admin, ext, { partnershipStatus: 'INTEGRATION_PENDING' });
    const after = await PrelaunchGroup.findById(id);
    expect(after.status).toBe('PARTNERSHIP_PENDING');
    expect(after.finalOffer?.revalidatedAt).toBeUndefined();
  });

  it('a product the partner no longer offers keeps the group blocked', async () => {
    const { admin, id, ext } = await completedGroup();
    const partner = await seedSandboxStore({ domain: SHOP });
    await patchStore(admin, ext, { partnershipStatus: 'ACTIVE_PARTNER', partnerStoreId: String(partner._id) });
    await api().post(`/api/admin/prelaunch/groups/${id}/revalidation`).set(admin.auth);
    const gone = await revalidate(admin, id, { partnerProductUrl: `https://${SHOP}/products/discontinued-item` });
    expect(gone.body.result.code).toBe('PRODUCT_UNAVAILABLE');
    expect((await PrelaunchGroup.findById(id)).status).toBe('REVALIDATION_REQUIRED');
    const wrongDomain = await revalidate(admin, id, { partnerProductUrl: 'https://elsewhere.example/products/everyday-cotton-tee' });
    expect(wrongDomain.body.error.code).toBe('PARTNER_DOMAIN_MISMATCH');
  });
});

// ---------------------------------------------------------------------------------------------------
describe('E. demand analytics', () => {
  it('aggregates unique customers, units, groups and products accurately, without identities', async () => {
    const [a, b, c, d] = await Promise.all([customer('Ahmed Samir'), customer(), customer(), customer()]);
    const dress = (await createPrelaunch(a.auth, { targetQuantity: 4 })).body.group; // a: 1
    await join(b.auth, dress.id, [{ options: { Size: 'S' }, quantity: 3 }]); // b: 3 → completed (4/4)
    const tote = (await createPrelaunch(a.auth, { url: BAG_URL, product: { title: 'Canvas Tote' }, targetQuantity: 10, lines: [{ options: {}, quantity: 2 }] })).body.group; // a again: 2
    await join(c.auth, tote.id, [{ options: {}, quantity: 1 }]); // c: 1
    await join(d.auth, tote.id, [{ options: {}, quantity: 4 }]);
    await api().post(`/api/prelaunch/groups/${tote.id}/leave`).set(d.auth); // d left: not counted
    // A cancelled group in the same store is excluded.
    const scarf = (await createPrelaunch(b.auth, { url: `https://${SHOP}/products/scarf`, product: { title: 'Scarf' }, lines: [{ options: {}, quantity: 1 }] })).body.group;
    await api().post(`/api/prelaunch/groups/${scarf.id}/cancel`).set(b.auth);
    // Another store.
    await createPrelaunch(c.auth, { url: 'https://other-store.eg/products/x', product: { title: 'Other' }, lines: [{ options: {}, quantity: 1 }] });

    const admin = await registerUser({ admin: true });
    const list = await api().get('/api/admin/prelaunch/stores').set(admin.auth);
    expect(list.status).toBe(200);
    const row = list.body.stores.find((s) => s.domain === SHOP);
    expect(row.demand).toMatchObject({ interestedCustomers: 3, requestedUnits: 7, groupsCreated: 2, productsRequested: 2, activeGroups: 1, completedGroups: 1, expiredGroups: 0, acceptedUnits: 0 });
    expect(list.body.stores[0].domain).toBe(SHOP); // sorted by requested units

    const detail = await api().get(`/api/admin/prelaunch/stores/${row.id}`).set(admin.auth);
    expect(detail.body.demand.interestedCustomers).toBe(3);
    const byTitle = Object.fromEntries(detail.body.products.map((p) => [p.title, p]));
    expect(byTitle['Linen Summer Dress'].demand).toMatchObject({ interestedCustomers: 2, requestedUnits: 4, completedGroups: 1 });
    expect(byTitle['Linen Summer Dress'].variants).toEqual([{ label: 'Size: S', units: 3 }, { label: 'Size: M', units: 1 }]);
    expect(byTitle['Canvas Tote'].demand).toMatchObject({ interestedCustomers: 2, requestedUnits: 3 });
    expect(byTitle.Scarf.demand).toMatchObject({ groupsCreated: 0, requestedUnits: 0 });

    const json = JSON.stringify([list.body, detail.body]);
    for (const u of [a, b, c, d]) expect(json).not.toContain(u.email);
    expect(json).not.toContain('Ahmed');

    const filtered = await api().get('/api/admin/prelaunch/stores?search=other').set(admin.auth);
    expect(filtered.body.stores.map((s) => s.domain)).toEqual(['other-store.eg']);
    const byStatus = await api().get('/api/admin/prelaunch/stores?status=CONTACTED').set(admin.auth);
    expect(byStatus.body.stores).toEqual([]);

    const outreach = await api().get(`/api/admin/prelaunch/stores/${row.id}/outreach`).set(admin.auth);
    expect(outreach.body.message.en).toContain('Interested customers: 3');
    expect(outreach.body.message.en).toContain('Requested units: 7');
    expect(outreach.body.message.en).toContain('No orders have been placed and no payments have been collected');
    expect(outreach.body.message.ar).toContain('عملاء مهتمين: 3');
    expect(outreach.body.message.en).not.toMatch(/revenue|sales/i);

    const csv = await api().get('/api/admin/prelaunch/stores.csv').set(admin.auth);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain('Example Fashion Store,example-fashion.com,NOT_CONTACTED,3,2,2,1,1,0,7,0');
    const storeCsv = await api().get(`/api/admin/prelaunch/stores/${row.id}/export.csv`).set(admin.auth);
    expect(storeCsv.text).toContain('Size: S (3); Size: M (1)');
    expect(storeCsv.text).not.toContain(a.email);
  });

  it('CSV cells are quoted and can’t become formulas', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell(7)).toBe('7');
  });

  it('reports surface links for review; admins can review or block a product', async () => {
    const a = await customer();
    const b = await customer();
    const g = (await createPrelaunch(a.auth)).body.group;
    expect((await api().post(`/api/prelaunch/groups/${g.id}/report`).set(b.auth).send({ reason: 'SCAM', details: 'Fake shop' })).status).toBe(201);
    expect((await api().post(`/api/prelaunch/groups/${g.id}/report`).set(b.auth).send({ reason: 'SCAM' })).body.duplicate).toBe(true);
    const admin = await registerUser({ admin: true });
    const reported = await api().get('/api/admin/prelaunch/products?reported=true').set(admin.auth);
    expect(reported.body.products).toHaveLength(1);
    expect(reported.body.products[0]).toMatchObject({ reportCount: 1, openReports: { SCAM: 1 } });
    const blocked = await api().patch(`/api/admin/prelaunch/products/${g.product.id}`).set(admin.auth).send({ blocked: true, blockedReason: 'Fraudulent site', resolveReports: true });
    expect(blocked.status).toBe(200);
    expect((await PrelaunchGroup.findById(g.id)).status).toBe('CANCELLED');
    const again = await createPrelaunch(b.auth);
    expect(again.body.error.code).toBe('PRELAUNCH_BLOCKED');
    const reviewed = await api().patch(`/api/admin/prelaunch/products/${g.product.id}`).set(admin.auth).send({ reviewed: true });
    expect(reviewed.body.product.detailsReviewed).toBe(true);
  });
});

