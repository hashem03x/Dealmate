import { describe, expect, it } from 'vitest';
import { GroupPost } from '../src/modules/groups/groupPost.model.js';
import { onboardingChecklist } from '../src/modules/merchant/onboarding.service.js';
import { Store } from '../src/modules/stores/store.model.js';
import { StoreIntegration } from '../src/modules/stores/storeIntegration.model.js';
import { User } from '../src/modules/users/user.model.js';
import { addAddress, api, createGroup, idem, registerUser, SANDBOX_DOMAIN, seedSandboxStore, useTestDatabase } from './helpers.js';

// One test database for the whole file (collections are emptied between tests).
useTestDatabase();

let seq = 0;
const signupBody = (over = {}) => {
  seq += 1;
  return {
    displayName: 'Hala Merchant',
    email: `merchant${seq}@shop.example`,
    phone: '+20 100 123 4567',
    password: 'strong-pass-123',
    storeName: 'Hala Store',
    platform: 'woocommerce',
    websiteUrl: `https://hala-${seq}.example.com`,
    country: 'eg',
    acceptTerms: true,
    ...over,
  };
};
async function signupMerchant(over) {
  const body = signupBody(over);
  const res = await api().post('/api/merchant/register').send(body);
  if (res.status !== 201) throw new Error(`merchant signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  const auth = { Authorization: `Bearer ${res.body.accessToken}` };
  const stores = (await api().get('/api/merchant/stores').set(auth)).body.stores;
  return { res, body, auth, user: res.body.user, store: stores[0] };
}
/** An eligible sandbox store owned by a merchant (the sandbox adapter stands in for a real platform). */
async function ownedEligibleStore(merchantUserId, { domain } = {}) {
  const store = await seedSandboxStore(domain ? { domain } : {});
  await Store.updateOne({ _id: store._id }, { $set: { owner: merchantUserId, websiteUrl: `https://${domain ?? SANDBOX_DOMAIN}`, country: 'EG' } });
  return Store.findById(store._id);
}

describe('merchant signup', () => {

  it('creates a merchant account and a pending store that claims no domain', async () => {
    const { res, auth, user, store } = await signupMerchant();
    expect(user.role).toBe('merchant');
    expect(res.headers['set-cookie'].some((c) => c.startsWith('dm_rt='))).toBe(true);
    expect(store).toMatchObject({ platform: 'woocommerce', domains: [], verificationStatus: 'PENDING_REVIEW', groupBuyingEnabled: false, country: 'EG' });
    expect(store.onboarding.status).toBe('NOT_READY');
    expect(store.onboarding.items.find((i) => i.key === 'account').status).toBe('COMPLETED');
    expect(store.onboarding.items.find((i) => i.key === 'platformConnected')).toMatchObject({ status: 'ACTION_REQUIRED', action: 'CONNECT' });
    expect(store.integration.connectionStatus).toBe('PENDING');
    expect(JSON.stringify(store)).not.toMatch(/credentialsEnc|apiSecret|webhookSecret|accessToken|connectionCodeHash/i);
    expect((await api().get('/api/me').set(auth)).body.user.role).toBe('merchant');
  });

  it('validates input and never leaves a half-created account', async () => {
    const bad = await api().post('/api/merchant/register').send(signupBody({ email: 'nope', phone: 'x', password: 'short', acceptTerms: false, websiteUrl: 'ftp://x' }));
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.error.details.fields)).toEqual(expect.arrayContaining(['email', 'phone', 'password', 'acceptTerms', 'websiteUrl']));

    const mismatch = await api().post('/api/merchant/register').send(signupBody({ platform: 'woocommerce', websiteUrl: 'https://cool.myshopify.com', email: 'mismatch@shop.example' }));
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.error.code).toBe('PLATFORM_MISMATCH');
    expect(await User.exists({ email: 'mismatch@shop.example' })).toBeNull();
  });

  it('prevents duplicate accounts and registering a store that is already on DealMate', async () => {
    const { body } = await signupMerchant();
    const dup = await api().post('/api/merchant/register').send(signupBody({ email: body.email }));
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_TAKEN');

    const owner = await registerUser();
    const taken = await seedSandboxStore(); // a connected store that owns SANDBOX_DOMAIN…
    await Store.updateOne({ _id: taken._id }, { $set: { owner: owner.user.id } }); // …managed by a merchant
    const claim = await api().post('/api/merchant/register').send(signupBody({ email: 'squatter@shop.example', websiteUrl: `https://www.${SANDBOX_DOMAIN}` }));
    expect(claim.status).toBe(409);
    expect(claim.body.error.code).toBe('STORE_ALREADY_REGISTERED');
    expect(await User.exists({ email: 'squatter@shop.example' })).toBeNull();
  });

  it('keeps account types separate', async () => {
    const customer = await api().post('/api/auth/register').send({ email: 'c@shop.example', password: 'strong-pass-123', displayName: 'Cust Omer', role: 'admin' });
    expect(customer.body.user.role).toBe('user');
    const m = await signupMerchant();
    expect((await api().get('/api/admin/stores').set(m.auth)).status).toBe(403);
    const cAuth = { Authorization: `Bearer ${customer.body.accessToken}` };
    expect((await api().get('/api/merchant/stores').set(cAuth)).status).toBe(403);
    const admin = await registerUser({ admin: true });
    expect((await api().get('/api/merchant/stores').set(admin.auth)).status).toBe(403);
    expect((await api().get('/api/merchant/stores')).status).toBe(401);
  });
});

describe('merchant store management and ownership', () => {

  it('edits the public profile only; protected fields are refused', async () => {
    const { auth, store } = await signupMerchant();
    const ok = await api()
      .patch(`/api/merchant/stores/${store.id}`)
      .set(auth)
      .send({ name: 'Hala Home', description: 'Cotton basics', logoUrl: 'https://cdn.example.com/logo.png', publicContact: { email: 'hello@hala.example', phone: '' } });
    expect(ok.status).toBe(200);
    expect(ok.body.store).toMatchObject({ name: 'Hala Home', description: 'Cotton basics', publicContact: { email: 'hello@hala.example', phone: null } });
    for (const body of [{ groupBuyingEnabled: true }, { verificationStatus: 'VERIFIED' }, { domains: ['x.com'] }, { owner: 'x' }, { status: 'ACTIVE' }]) {
      expect((await api().patch(`/api/merchant/stores/${store.id}`).set(auth).send(body)).status).toBe(400);
    }
    const db = await Store.findById(store.id);
    expect(db.groupBuyingEnabled).toBe(false);
    expect(db.verificationStatus).toBe('PENDING_REVIEW');
  });

  it("can't see or touch another merchant's store", async () => {
    const a = await signupMerchant();
    const b = await signupMerchant();
    for (const [m, path] of [
      ['get', `/api/merchant/stores/${a.store.id}`],
      ['patch', `/api/merchant/stores/${a.store.id}`],
      ['get', `/api/merchant/stores/${a.store.id}/dashboard`],
      ['get', `/api/merchant/stores/${a.store.id}/groups`],
      ['post', `/api/merchant/stores/${a.store.id}/woocommerce/connection-code`],
      ['post', `/api/merchant/stores/${a.store.id}/health-check`],
    ]) {
      const res = await api()[m](path).set(b.auth).send(m === 'patch' ? { name: 'Hijacked' } : {});
      expect(res.status, `${m} ${path}`).toBe(404);
    }
    expect((await Store.findById(a.store.id)).name).toBe('Hala Store');
  });
});

describe('WooCommerce connection from the merchant portal', () => {

  it('issues a one-time code; the plugin must connect from the declared site', async () => {
    const { auth, store, body } = await signupMerchant();
    const code = await api().post(`/api/merchant/stores/${store.id}/woocommerce/connection-code`).set(auth);
    expect(code.status).toBe(200);
    expect(code.body.code).toMatch(/^dmwc_/);
    expect(code.headers['cache-control']).toBe('no-store');
    const pending = (await api().get(`/api/merchant/stores/${store.id}`).set(auth)).body.store;
    expect(pending.onboarding.connection).toBe('CONNECTION_PENDING');

    const wrongSite = await api().post('/api/integrations/woocommerce/connect').send({ code: code.body.code, site_url: 'https://someone-else.example.com', plugin_version: '1.1.0' });
    expect(wrongSite.status).toBe(400);
    expect(wrongSite.body.error.code).toBe('DOMAIN_MISMATCH');
    const bogus = await api().post('/api/integrations/woocommerce/connect').send({ code: 'dmwc_' + 'x'.repeat(32), site_url: body.websiteUrl, plugin_version: '1.1.0' });
    expect(bogus.body.error.code).toBe('INVALID_CONNECTION_CODE');

    const ok = await api().post('/api/integrations/woocommerce/connect').send({ code: code.body.code, site_url: body.websiteUrl, plugin_version: '1.1.0' });
    expect(ok.status).toBe(201);
    // Connected, but the domain isn't claimed until DealMate's signed check reaches the plugin.
    const after = (await api().get(`/api/merchant/stores/${store.id}`).set(auth)).body.store;
    expect(after.domains).toEqual([]);
    expect(after.onboarding.connection).toBe('VERIFICATION_REQUIRED');
    expect(after.onboarding.items.find((i) => i.key === 'ownershipVerified').status).toBe('ACTION_REQUIRED');
    expect(after.onboarding.eligible).toBe(false);
    // No new code while connected (it would reset the live connection).
    expect((await api().post(`/api/merchant/stores/${store.id}/woocommerce/connection-code`).set(auth)).body.error.code).toBe('ALREADY_CONNECTED');
  });

  it('an unreachable plugin fails verification and claims nothing', async () => {
    const { auth, store, body } = await signupMerchant({ websiteUrl: 'https://unreachable-store.invalid' });
    const code = (await api().post(`/api/merchant/stores/${store.id}/woocommerce/connection-code`).set(auth)).body.code;
    await api().post('/api/integrations/woocommerce/connect').send({ code, site_url: body.websiteUrl, plugin_version: '1.1.0' });
    const check = await api().post(`/api/merchant/stores/${store.id}/health-check`).set(auth);
    expect(check.status).toBe(200);
    expect(check.body.store.domains).toEqual([]);
    expect(check.body.store.onboarding.connection).toBe('CONNECTION_ERROR');
    expect(check.body.store.onboarding.items.find((i) => i.key === 'credentialsValidated').status).toBe('FAILED');
    expect(check.body.store.onboarding.eligible).toBe(false);
    expect((await api().post(`/api/merchant/stores/${store.id}/health-check`).set(auth)).body.error.code).toBe('CHECK_TOO_SOON');
  });

  it('a disconnected integration asks the merchant to reconnect', async () => {
    const { auth, store } = await signupMerchant();
    await StoreIntegration.updateOne({ store: store.id }, { $set: { connectionStatus: 'DISCONNECTED' } });
    const s = (await api().get(`/api/merchant/stores/${store.id}`).set(auth)).body.store;
    expect(s.onboarding.connection).toBe('DISCONNECTED');
    expect(s.onboarding.items.find((i) => i.key === 'platformConnected')).toMatchObject({ status: 'ACTION_REQUIRED', action: 'RECONNECT' });
  });
});

describe('store eligibility as the merchant sees it', () => {

  const checklist = async (store) => onboardingChecklist(await Store.findById(store._id), await StoreIntegration.findOne({ store: store._id }));
  const item = (c, key) => c.items.find((i) => i.key === key);

  it('fully eligible store is "Active on DealMate" with nothing left to do', async () => {
    const m = await registerUser();
    const store = await ownedEligibleStore(m.user.id);
    const c = await checklist(store);
    expect(c).toMatchObject({ status: 'ACTIVE', eligible: true, remaining: 0, connection: 'CONNECTED' });
  });

  it('connected but unhealthy, missing capabilities or webhooks → not eligible, with the failing step', async () => {
    const m = await registerUser();
    const store = await ownedEligibleStore(m.user.id);
    await StoreIntegration.updateOne({ store: store._id }, { $set: { 'health.status': 'UNHEALTHY', 'health.lastError': 'timeout' } });
    let c = await checklist(store);
    expect(c.eligible).toBe(false);
    expect(c.connection).toBe('CONNECTION_ERROR');
    expect(item(c, 'healthCheck').status).toBe('FAILED');

    await StoreIntegration.updateOne({ store: store._id }, { $set: { 'health.status': 'HEALTHY', 'capabilities.orderStatusWebhooks.supported': false } });
    c = await checklist(store);
    expect(c.eligible).toBe(false);
    expect(item(c, 'webhooksConfigured').status).toBe('FAILED');

    await StoreIntegration.updateOne({ store: store._id }, { $set: { 'capabilities.orderStatusWebhooks.supported': true, 'capabilities.refunds.supported': false } });
    c = await checklist(store);
    expect(c.eligible).toBe(false);
    expect(item(c, 'groupBuyingCapabilities')).toMatchObject({ status: 'FAILED', detail: 'Not available: refunds' });
  });

  it('unverified, not yet enabled, or suspended stores are not eligible', async () => {
    const m = await registerUser();
    const store = await ownedEligibleStore(m.user.id);
    await Store.updateOne({ _id: store._id }, { $set: { verificationStatus: 'PENDING_REVIEW' } });
    let c = await checklist(store);
    expect(c).toMatchObject({ eligible: false, status: 'NOT_READY' });
    expect(item(c, 'dealmateApproval')).toMatchObject({ status: 'PENDING', detail: 'IN_REVIEW' });

    await Store.updateOne({ _id: store._id }, { $set: { verificationStatus: 'VERIFIED', groupBuyingEnabled: false } });
    c = await checklist(store);
    expect(c).toMatchObject({ eligible: false, status: 'AWAITING_ACTIVATION' });

    await Store.updateOne({ _id: store._id }, { $set: { groupBuyingEnabled: true, status: 'SUSPENDED' } });
    c = await checklist(store);
    expect(c).toMatchObject({ eligible: false, status: 'SUSPENDED' });
    expect(item(c, 'dealmateApproval')).toMatchObject({ status: 'FAILED', detail: 'SUSPENDED' });
  });
});

describe('merchant dashboard and permissions', () => {

  async function setup() {
    const merchantA = await signupMerchant();
    const merchantB = await signupMerchant();
    const storeA = await ownedEligibleStore(merchantA.user.id);
    const customer = await registerUser({ name: 'Mona Buyer' });
    const address = await addAddress(customer.auth);
    const created = await createGroup(customer.auth, { addressId: address.id });
    expect(created.status).toBe(201);
    const groupId = created.body.group.id;
    // A finished group and another store's group, to prove they're excluded.
    const { _id, activeDealKey, ...doc } = await GroupPost.findById(groupId).lean();
    await GroupPost.collection.insertOne({ ...doc, status: 'COMPLETED' });
    await GroupPost.collection.insertOne({ ...doc, status: 'EXPIRED' });
    const storeB = await Store.create({ name: 'Other', slug: 'other-b1', platform: 'woocommerce', domains: [], owner: merchantB.user.id });
    await GroupPost.collection.insertOne({ ...doc, store: storeB._id, status: 'OPEN' });
    return { merchantA, merchantB, storeA, storeB, customer, groupId };
  }

  it('counts real groups of the merchant’s own store; terminal groups are not active', async () => {
    const { merchantA, storeA } = await setup();
    const stats = (await api().get(`/api/merchant/stores/${storeA._id}/dashboard`).set(merchantA.auth)).body.stats;
    expect(stats).toEqual({ activeGroups: 1, openGroups: 1, fullGroups: 0, completedGroups: 1, activeParticipants: 1 });
  });

  it('lists groups with quantity progress and no customer personal data', async () => {
    const { merchantA, storeA, groupId, customer } = await setup();
    const list = await api().get(`/api/merchant/stores/${storeA._id}/groups`).set(merchantA.auth);
    expect(list.body).toMatchObject({ total: 1, page: 1, pageSize: 20 });
    const row = list.body.groups[0];
    expect(row).toMatchObject({ id: groupId, status: 'OPEN', memberCount: 1, requiredQuantity: 3, confirmedQuantity: 1, progress: 33 });
    expect(row.reference).toMatch(/^DM-[0-9A-F]{6}$/);
    expect((await api().get(`/api/merchant/stores/${storeA._id}/groups?status=all`).set(merchantA.auth)).body.total).toBe(3);

    const detail = await api().get(`/api/merchant/stores/${storeA._id}/groups/${groupId}`).set(merchantA.auth);
    expect(detail.status).toBe(200);
    expect(detail.body.group.components[0]).toMatchObject({ requiredQuantity: 3, confirmedQuantity: 1, openQuantity: 2 });
    expect(detail.body.group.components[0].byVariant).toEqual([expect.objectContaining({ quantity: 1 })]);
    const text = JSON.stringify([list.body, detail.body]);
    expect(text).not.toContain(customer.email);
    expect(text).not.toContain('Mona');
    expect(text).not.toMatch(/Nile St|shippingAddress|"user"/);
  });

  it('isolates stores: no cross-merchant group visibility', async () => {
    const { merchantA, merchantB, storeA, storeB, groupId } = await setup();
    expect((await api().get(`/api/merchant/stores/${storeA._id}/groups`).set(merchantB.auth)).status).toBe(404);
    // Merchant B's own store doesn't expose A's group either.
    expect((await api().get(`/api/merchant/stores/${storeB._id}/groups/${groupId}`).set(merchantB.auth)).status).toBe(404);
    const bStats = (await api().get(`/api/merchant/stores/${storeB._id}/dashboard`).set(merchantB.auth)).body.stats;
    expect(bStats.activeGroups).toBe(1);
    expect(bStats.completedGroups).toBe(0);
    expect((await api().get(`/api/merchant/stores/${storeA._id}/groups/${groupId}`).set(merchantA.auth)).status).toBe(200);
  });

  it('merchants cannot create, join or change groups', async () => {
    const { merchantA, groupId } = await setup();
    await User.updateOne({ _id: merchantA.user.id }, { $set: { emailVerifiedAt: new Date() } });
    const create = await api().post('/api/groups').set(merchantA.auth).set(idem()).send({});
    expect(create.status).toBe(403);
    expect(create.body.error.code).toBe('MERCHANT_ACCOUNT');
    const join = await api().post(`/api/groups/${groupId}/reservations`).set(merchantA.auth).set(idem()).send({ selection: [] });
    expect(join.body.error.code).toBe('MERCHANT_ACCOUNT');
    const confirm = await api().post(`/api/reservations/${groupId}/confirm`).set(merchantA.auth).set(idem()).send({});
    expect(confirm.body.error.code).toBe('MERCHANT_ACCOUNT');
    expect((await api().post(`/api/admin/groups/${groupId}/cancel`).set(merchantA.auth).send({ reason: 'x' })).status).toBe(403);
    expect((await api().patch(`/api/admin/stores/${(await Store.findOne({ owner: merchantA.user.id }))._id}/group-buying`).set(merchantA.auth).send({ enabled: true })).status).toBe(403);
    expect((await GroupPost.findById(groupId)).status).toBe('OPEN');
  });
});

describe('public store page and badge', () => {

  it('badge says "available" only for an eligible store and exposes nothing sensitive', async () => {
    const m = await registerUser();
    const store = await ownedEligibleStore(m.user.id);
    const res = await api().get('/api/public/badge').query({ shop: `https://www.${SANDBOX_DOMAIN}/products/x` });
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.body).toEqual({ active: true, name: 'Sandbox Store', url: `http://localhost:5173/stores/${store.slug}` });

    for (const change of [{ status: 'SUSPENDED' }, { groupBuyingEnabled: false }, { verificationStatus: 'PENDING_REVIEW' }]) {
      await Store.updateOne({ _id: store._id }, { $set: change });
      expect((await api().get('/api/public/badge').query({ shop: SANDBOX_DOMAIN })).body, JSON.stringify(change)).toEqual({ active: false });
      await Store.updateOne({ _id: store._id }, { $set: { status: 'ACTIVE', groupBuyingEnabled: true, verificationStatus: 'VERIFIED' } });
    }
    await StoreIntegration.updateOne({ store: store._id }, { $set: { connectionStatus: 'DISCONNECTED' } });
    expect((await api().get('/api/public/badge').query({ shop: SANDBOX_DOMAIN })).body).toEqual({ active: false });
    expect((await api().get('/api/public/badge').query({ shop: 'unknown-store.example' })).body).toEqual({ active: false });
    expect((await api().get('/api/public/badge').query({ shop: '<script>' })).body).toEqual({ active: false });
  });

  it('store page shows verified stores only, with their groups', async () => {
    const m = await registerUser();
    const store = await ownedEligibleStore(m.user.id);
    await Store.updateOne({ _id: store._id }, { $set: { description: 'Basics', publicContact: { email: 'hi@store.example' } } });
    const page = await api().get(`/api/stores/${store.slug}`);
    expect(page.status).toBe(200);
    expect(page.body.store).toMatchObject({ name: 'Sandbox Store', slug: store.slug, description: 'Basics', verified: true, active: true, contact: { email: 'hi@store.example', phone: null } });
    expect(JSON.stringify(page.body)).not.toMatch(/"id"|owner|integration|secret|_id/);

    const customer = await registerUser();
    const address = await addAddress(customer.auth);
    await createGroup(customer.auth, { addressId: address.id });
    const feed = await api().get('/api/groups').query({ store: store.slug });
    expect(feed.body.groups).toHaveLength(1);
    expect((await api().get('/api/groups').query({ store: 'nope-123' })).body.groups).toHaveLength(0);

    await Store.updateOne({ _id: store._id }, { $set: { verificationStatus: 'PENDING_REVIEW' } });
    expect((await api().get(`/api/stores/${store.slug}`)).status).toBe(404);
  });
});

describe('admin view of merchants', () => {

  it('shows owners, onboarding and active group counts per store, and lists merchants', async () => {
    const admin = await registerUser({ admin: true });
    const m = await signupMerchant();
    const stores = (await api().get('/api/admin/stores').set(admin.auth)).body.stores;
    const s = stores.find((x) => x.id === m.store.id);
    expect(s.owner).toMatchObject({ email: m.body.email, displayName: 'Hala Merchant' });
    expect(s.onboarding.status).toBe('NOT_READY');
    expect(s.activeGroups).toBe(0);
    const merchants = (await api().get('/api/admin/users').query({ role: 'merchant' }).set(admin.auth)).body.users;
    expect(merchants.map((u) => [u.email, u.storesOwned])).toEqual([[m.body.email, 1]]);
  });
});
