import { afterEach, describe, expect, it } from 'vitest';
import { revalidateOpenGroups } from '../src/jobs/scheduler.js';
import { acquireLease, releaseLease } from '../src/jobs/jobLock.js';
import { GroupPost } from '../src/modules/groups/groupPost.model.js';
import { SANDBOX_PRODUCTS } from '../src/modules/integrations/sandbox/catalog.js';
import { signRequest } from '../src/modules/integrations/woocommerce/signing.js';
import { WebhookEvent } from '../src/modules/integrations/webhookEvent.model.js';
import { Notification } from '../src/modules/notifications/notification.model.js';
import { GroupReservation } from '../src/modules/reservations/reservation.model.js';
import { StoreIntegration } from '../src/modules/stores/storeIntegration.model.js';
import { hmacHex } from '../src/utils/crypto.js';
import { addAddress, api, createGroup, idem, joinGroup, registerUser, seedSandboxStore, useTestDatabase } from './helpers.js';

useTestDatabase();

const tee = SANDBOX_PRODUCTS.find((p) => p.id === 'p-tee');
const snapshot = structuredClone({ offers: tee.offers, variants: tee.variants });
afterEach(() => {
  tee.offers = structuredClone(snapshot.offers);
  tee.variants = structuredClone(snapshot.variants);
});

const sel = (variantId, quantity = 1) => [{ componentKey: 'tee', variantId, quantity }];

async function person() {
  const u = await registerUser();
  u.address = await addAddress(u.auth);
  return u;
}

async function openGroup() {
  await seedSandboxStore();
  const creator = await person();
  const g = (await createGroup(creator.auth, { addressId: creator.address.id, selection: sel('tee-black-m') })).body.group;
  return { creator, g };
}

describe('group integrity', () => {
  it('a temporary stock shortage refuses the join but does not close the group', async () => {
    const { g } = await openGroup();
    for (const v of tee.variants) v.inventory = 0; // store temporarily out of stock
    const m = await person();
    const res = await api().post(`/api/groups/${g.id}/reservations`).set(m.auth).set(idem()).send({ selection: sel('tee-navy-m') });
    expect(res.status).toBe(422);
    expect(['INSUFFICIENT_STOCK', 'VARIANT_UNAVAILABLE']).toContain(res.body.error.code);
    expect((await GroupPost.findById(g.id)).status).toBe('OPEN');
  });

  it('periodic revalidation closes open groups whose offer was disabled, keeping the snapshot and notifying members', async () => {
    const { g, creator } = await openGroup();
    tee.offers[0].active = false;
    const closed = await revalidateOpenGroups({ now: new Date(Date.now() + 2 * 3600_000) });
    expect(closed).toBe(1);
    const doc = await GroupPost.findById(g.id);
    expect(doc.status).toBe('REJECTED');
    expect(doc.offer.bundlePrice).toBe(150000); // snapshot kept for audit
    const n = await Notification.findOne({ user: creator.user.id, type: 'GROUP_REJECTED' });
    expect(n.params).toMatchObject({ reason: 'OFFER_CHANGED' });
  });

  it('periodic revalidation leaves groups alone when the store is merely unreachable', async () => {
    const { g } = await openGroup();
    await StoreIntegration.updateMany({}, { $set: { 'health.status': 'DEGRADED' } });
    expect(await revalidateOpenGroups({ now: new Date(Date.now() + 2 * 3600_000) })).toBe(0);
    expect((await GroupPost.findById(g.id)).status).toBe('OPEN');
  });

  it('cannot join a full group', async () => {
    const { g } = await openGroup();
    const a = await person();
    await joinGroup(a.auth, g.id, sel('tee-navy-m', 2), a.address.id);
    expect((await GroupPost.findById(g.id)).status).toBe('FULL');
    const b = await person();
    const res = await api().post(`/api/groups/${g.id}/reservations`).set(b.auth).set(idem()).send({ selection: sel('tee-navy-s') });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('GROUP_NOT_OPEN');
  });

  it('users cannot confirm or release someone else’s reservation, or leave a group they are not in', async () => {
    const { g } = await openGroup();
    const owner = await person();
    const other = await person();
    const hold = await api().post(`/api/groups/${g.id}/reservations`).set(owner.auth).set(idem()).send({ selection: sel('tee-navy-m') });
    const id = hold.body.reservation.id;
    expect((await api().post(`/api/reservations/${id}/confirm`).set(other.auth).set(idem()).send({ shippingAddressId: other.address.id, acceptTerms: true })).status).toBe(404);
    expect((await api().delete(`/api/reservations/${id}`).set(other.auth)).status).toBe(404);
    expect((await GroupReservation.findById(id)).status).toBe('HELD');
    expect((await api().post(`/api/groups/${g.id}/leave`).set(other.auth)).status).toBe(404);
  });

  it('leave and re-join with a different selection keeps one active membership and correct counts', async () => {
    const { g } = await openGroup();
    const m = await person();
    await joinGroup(m.auth, g.id, sel('tee-navy-m'), m.address.id);
    await api().post(`/api/groups/${g.id}/leave`).set(m.auth);
    const again = await joinGroup(m.auth, g.id, sel('tee-white-s'), m.address.id);
    expect(again.confirm.status).toBe(200);
    expect(again.confirm.body.group).toMatchObject({ confirmedQuantity: 2, memberCount: 2, remainingQuantity: 1 });
    expect(again.confirm.body.viewer.membership.lines[0].variantId).toBe('tee-white-s');
  });

  it('Egyptian addresses require a valid governorate (store platforms need it)', async () => {
    const u = await registerUser();
    const base = { recipientName: 'A B', phone: '+201000000000', line1: '1 Nile St', city: 'Cairo', countryCode: 'EG' };
    const missing = await api().post('/api/me/addresses').set(u.auth).send(base);
    expect(missing.status).toBe(400);
    expect(missing.body.error.details.fieldCodes.regionCode).toBeDefined();
    const bad = await api().post('/api/me/addresses').set(u.auth).send({ ...base, regionCode: 'XX' });
    expect(bad.status).toBe(400);
    const ok = await api().post('/api/me/addresses').set(u.auth).send({ ...base, regionCode: 'GZ' });
    expect(ok.body.address).toMatchObject({ regionCode: 'GZ', region: 'Giza' });
  });
});

describe('webhook and OAuth hardening', () => {
  it('WooCommerce webhooks: event id must be signed, and a captured request cannot be replayed', async () => {
    const store = await seedSandboxStore();
    const integration = await StoreIntegration.findOne({ store: store._id });
    integration.platform = 'woocommerce';
    integration.setWebhookSecret({ webhookSecret: 'woo-webhook-secret' });
    await integration.save();
    const path = `/api/webhooks/woocommerce/${integration._id}`;
    const send = (body, extra = {}) => {
      const raw = JSON.stringify(body);
      const headers = signRequest('woo-webhook-secret', { method: 'POST', path, body: raw });
      return { headers, go: (h = headers) => api().post(path).set('content-type', 'application/json').set({ ...h, ...extra }).send(raw) };
    };

    const unsignedId = send({ event: 'order.updated', order_id: '1' }, { 'x-dealmate-event-id': 'forged' });
    expect((await unsignedId.go()).status).toBe(400); // id only in unsigned header

    const good = send({ event: 'order.updated', order_id: '1', event_id: 'evt-a' });
    expect((await good.go()).status).toBe(200);
    expect((await good.go()).status).toBe(401); // exact replay
    expect(await WebhookEvent.countDocuments({ source: 'woocommerce', eventId: 'evt-a' })).toBe(1);
  });

  it('Shopify OAuth callback requires the state cookie from the installing browser', async () => {
    const q = { code: 'abc', shop: 'demo.myshopify.com', state: 'some-state-value', timestamp: '1700000000' };
    const msg = Object.keys(q).sort().map((k) => `${k}=${q[k]}`).join('&');
    const hmac = hmacHex(process.env.SHOPIFY_API_SECRET, msg);
    const res = await api().get('/api/integrations/shopify/callback').query({ ...q, hmac });
    expect(res.status).toBe(400);
    expect(res.text).toContain('expired');
  });
});

describe('background jobs across instances', () => {
  it('only one instance obtains a job lease at a time', async () => {
    const results = await Promise.all([1, 2, 3, 4].map(() => acquireLease('test-job', { leaseMs: 60_000 })));
    expect(results.filter(Boolean)).toHaveLength(1);
    await releaseLease('test-job');
    expect(await acquireLease('test-job', { leaseMs: 60_000, minIntervalMs: 60_000 })).toBe(false); // ran too recently
  });
});
