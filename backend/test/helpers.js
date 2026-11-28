import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, inject } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { refreshIntegrationHealth } from '../src/modules/integrations/health.service.js';
import { registerPaymentProvider, setActivePaymentProvider } from '../src/modules/payments/providers/index.js';
import { Store } from '../src/modules/stores/store.model.js';
import { StoreIntegration } from '../src/modules/stores/storeIntegration.model.js';
import { User } from '../src/modules/users/user.model.js';

export const SANDBOX_DOMAIN = 'sandbox.dealmate.test';
export const TEE_URL = `https://${SANDBOX_DOMAIN}/products/everyday-cotton-tee`;
export const BREW_URL = `https://${SANDBOX_DOMAIN}/products/home-brew-starter-set`;

let app;
export const api = () => request(app);

/** Connects to a fresh database per test file and wipes collections between tests. */
export function useTestDatabase() {
  beforeAll(async () => {
    const base = inject('mongoUri');
    const dbName = `t_${crypto.randomBytes(5).toString('hex')}`;
    const uri = base.replace(/\/(\?|$)/, `/${dbName}$1`);
    await connectDatabase(uri);
    app = createApp();
  });
  beforeEach(async () => {
    const collections = await mongoose.connection.db.collections();
    await Promise.all(collections.map((c) => c.deleteMany({})));
  });
  afterAll(async () => {
    await mongoose.connection.db.dropDatabase();
    await disconnectDatabase();
  });
}

let userSeq = 0;
export async function registerUser({ admin = false, name } = {}) {
  userSeq += 1;
  const email = `user${userSeq}-${crypto.randomBytes(3).toString('hex')}@example.com`;
  const res = await api().post('/api/auth/register').send({ email, password: 'correct-horse-42', displayName: name ?? `Test User${userSeq}` });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  let token = res.body.accessToken;
  if (admin) {
    await User.updateOne({ email }, { $set: { role: 'admin' } });
    token = (await api().post('/api/auth/login').send({ email, password: 'correct-horse-42' })).body.accessToken;
  }
  return { token, user: res.body.user, email, auth: { Authorization: `Bearer ${token}` } };
}

export async function addAddress(auth, overrides = {}) {
  const res = await api()
    .post('/api/me/addresses')
    .set(auth)
    .send({ recipientName: 'Test Person', phone: '+20 100 000 0000', line1: `${crypto.randomInt(1, 999)} Nile St`, city: 'Cairo', countryCode: 'EG', regionCode: 'C', ...overrides });
  if (res.status !== 201) throw new Error(`address failed: ${JSON.stringify(res.body)}`);
  return res.body.address;
}

/** Creates the sandbox store in a given readiness state. */
export async function seedSandboxStore({ verified = true, connected = true, healthy = true, enabled = true, suspended = false, domain = SANDBOX_DOMAIN } = {}) {
  const store = await Store.create({
    name: 'Sandbox Store',
    slug: `sandbox-${crypto.randomBytes(3).toString('hex')}`,
    platform: 'sandbox',
    domains: [domain],
    currency: 'EGP',
    verificationStatus: verified ? 'VERIFIED' : 'PENDING_REVIEW',
    status: suspended ? 'SUSPENDED' : 'ACTIVE',
    groupBuyingEnabled: enabled,
  });
  const integration = new StoreIntegration({
    store: store._id,
    platform: 'sandbox',
    externalShopId: `sandbox-${store._id}`,
    connectionStatus: connected ? 'CONNECTED' : 'DISCONNECTED',
  });
  integration.setCredentials({ apiSecret: 'super-secret-credential-value' });
  await integration.save();
  if (healthy) await refreshIntegrationHealth(store._id);
  return store;
}

export const idem = () => ({ 'Idempotency-Key': crypto.randomBytes(12).toString('hex') });

export async function resolveDeal(auth, url = TEE_URL) {
  return api().post('/api/deals/resolve').set(auth).send({ url });
}

export async function createGroup(auth, { url = TEE_URL, selection, durationHours = 24, addressId } = {}) {
  const resolved = await resolveDeal(auth, url);
  if (resolved.status !== 200) return resolved;
  const offer = resolved.body.offers[0];
  const firstVariant = offer.offer.components[0].variantIds[0];
  return api()
    .post('/api/groups')
    .set(auth)
    .set(idem())
    .send({
      url,
      externalOfferId: offer.offer.externalOfferId,
      offerFingerprint: offer.fingerprint,
      selection: selection ?? [{ componentKey: offer.offer.components[0].key, variantId: firstVariant, quantity: 1 }],
      durationHours,
      shippingAddressId: addressId,
    });
}

export async function joinGroup(auth, groupId, selection, addressId) {
  const hold = await api().post(`/api/groups/${groupId}/reservations`).set(auth).set(idem()).send({ selection });
  if (hold.status !== 201) return { hold };
  const confirm = await api()
    .post(`/api/reservations/${hold.body.reservation.id}/confirm`)
    .set(auth)
    .set(idem())
    .send({ shippingAddressId: addressId, acceptTerms: true });
  return { hold, confirm };
}

// ---- Test-only payment provider (exercises the provider abstraction; never registered in the app) ----
export const TEST_PROVIDER_SECRET = 'test-payment-webhook-secret';
export const providerCalls = { capture: [], cancel: [], refund: [] };
export const testPaymentProvider = {
  name: 'testpay',
  testOnly: true,
  capabilities: { authorizeThenCapture: true },
  isConfigured: () => true,
  async createPayment({ payment }) {
    return { providerPaymentId: `tp_${payment._id}`, status: 'REQUIRES_ACTION', nextAction: { type: 'redirect', url: 'https://pay.example.test/checkout' } };
  },
  async capture({ payment, idempotencyKey }) {
    providerCalls.capture.push({ payment: String(payment._id), idempotencyKey });
    return { status: 'PROCESSING' };
  },
  verifyWebhook({ rawBody, headers }) {
    const sig = crypto.createHmac('sha256', TEST_PROVIDER_SECRET).update(rawBody).digest('hex');
    return headers['x-testpay-signature'] === sig;
  },
  parseWebhook({ rawBody }) {
    return JSON.parse(rawBody.toString('utf8')).events;
  },
  async refund({ payment, idempotencyKey }) {
    providerCalls.refund.push({ payment: String(payment._id), idempotencyKey });
    return { providerRefundId: `tr_${payment._id}_${providerCalls.refund.length}`, status: 'PENDING' };
  },
  async cancel({ payment }) {
    providerCalls.cancel.push({ payment: String(payment._id) });
  },
};

/** Variant for providers that cannot authorize: shares are captured up front. */
export const testDirectProvider = { ...testPaymentProvider, name: 'testpay-direct', capabilities: { authorizeThenCapture: false } };

export function enableTestPayments(name = 'testpay') {
  registerPaymentProvider(testPaymentProvider);
  registerPaymentProvider(testDirectProvider);
  setActivePaymentProvider(name);
  for (const k of Object.keys(providerCalls)) providerCalls[k].length = 0;
}
export function disableTestPayments() {
  setActivePaymentProvider(null);
}

export function signTestPayment(body) {
  const raw = JSON.stringify(body);
  return { raw, signature: crypto.createHmac('sha256', TEST_PROVIDER_SECRET).update(raw).digest('hex') };
}
