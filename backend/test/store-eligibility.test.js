import { describe, expect, it } from 'vitest';
import { GroupPost } from '../src/modules/groups/groupPost.model.js';
import { Payment } from '../src/modules/payments/payment.models.js';
import { GroupReservation } from '../src/modules/reservations/reservation.model.js';
import { evaluateReadiness } from '../src/modules/stores/readiness.service.js';
import { Store } from '../src/modules/stores/store.model.js';
import { StoreIntegration } from '../src/modules/stores/storeIntegration.model.js';
import { addAddress, api, createGroup, registerUser, resolveDeal, seedSandboxStore, TEE_URL, useTestDatabase } from './helpers.js';

useTestDatabase();

const UNSUPPORTED = "This store isn't supported by DealMate yet. We're continuously adding new stores. Check back later!";

async function expectRejected(res) {
  expect(res.status).toBe(422);
  expect(res.body.error.code).toBe('STORE_NOT_SUPPORTED');
  expect(res.body.error.message).toBe(UNSUPPORTED);
  // Nothing may be created for an unsupported store.
  expect(await GroupPost.countDocuments()).toBe(0);
  expect(await GroupReservation.countDocuments()).toBe(0);
  expect(await Payment.countDocuments()).toBe(0);
}

describe('store eligibility', () => {
  it('accepts a verified, connected, healthy, fully capable store with group buying enabled', async () => {
    await seedSandboxStore();
    const { auth } = await registerUser();
    const res = await resolveDeal(auth);
    expect(res.status).toBe(200);
    expect(res.body.store.platform).toBe('sandbox');
    expect(res.body.offers[0].eligible).toBe(true);
    expect(res.body.offers[0].offer.bundlePrice).toBe(150000);
  });

  it('rejects a store that is not registered with DealMate', async () => {
    const { auth } = await registerUser();
    const address = await addAddress(auth);
    await expectRejected(await resolveDeal(auth, 'https://random-shop.example.com/products/tee'));
    await expectRejected(await createGroup(auth, { url: 'https://random-shop.example.com/products/tee', addressId: address.id }));
  });

  it.each([
    ['disconnected', { connected: false }],
    ['incomplete (unverified health/capabilities)', { healthy: false }],
    ['suspended', { suspended: true }],
    ['unverified', { verified: false }],
    ['group buying switched off', { enabled: false }],
  ])('rejects a %s store and creates nothing', async (_label, state) => {
    await seedSandboxStore(state);
    const { auth } = await registerUser();
    await expectRejected(await resolveDeal(auth));
  });

  it('rejects a store missing a mandatory capability', async () => {
    const store = await seedSandboxStore();
    await StoreIntegration.updateOne({ store: store._id }, { $set: { 'capabilities.refunds.supported': false } });
    const { auth } = await registerUser();
    await expectRejected(await resolveDeal(auth));
  });

  it('rejects a store whose health check is stale', async () => {
    const store = await seedSandboxStore();
    await StoreIntegration.updateOne({ store: store._id }, { $set: { 'health.checkedAt': new Date(Date.now() - 24 * 3600_000) } });
    const { auth } = await registerUser();
    await expectRejected(await resolveDeal(auth));
  });

  it('rejects group creation when the store becomes ineligible between preview and publish', async () => {
    const store = await seedSandboxStore();
    const { auth } = await registerUser();
    const address = await addAddress(auth);
    const preview = await resolveDeal(auth);
    expect(preview.status).toBe(200);
    await Store.updateOne({ _id: store._id }, { $set: { status: 'SUSPENDED' } });
    const offer = preview.body.offers[0];
    const res = await api()
      .post('/api/groups')
      .set(auth)
      .set({ 'Idempotency-Key': 'abcdefgh12345' })
      .send({
        url: TEE_URL,
        externalOfferId: offer.offer.externalOfferId,
        offerFingerprint: offer.fingerprint,
        selection: [{ componentKey: 'tee', variantId: 'tee-black-m', quantity: 1 }],
        durationHours: 24,
        shippingAddressId: address.id,
      });
    await expectRejected(res);
  });

  it('readiness reports each failing concept separately', async () => {
    const store = await seedSandboxStore({ verified: false, connected: false });
    const integration = await StoreIntegration.findOne({ store: store._id });
    const r = evaluateReadiness(store, integration);
    const failed = r.checks.filter((c) => !c.ok).map((c) => c.key);
    expect(r.ready).toBe(false);
    expect(failed).toEqual(expect.arrayContaining(['store.verified', 'integration.connected']));
  });
});
