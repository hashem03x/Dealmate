import { afterEach, describe, expect, it } from 'vitest';
import { GroupMember } from '../src/modules/groups/groupMember.model.js';
import { GroupPost } from '../src/modules/groups/groupPost.model.js';
import { SANDBOX_PRODUCTS } from '../src/modules/integrations/sandbox/catalog.js';
import { GroupReservation } from '../src/modules/reservations/reservation.model.js';
import { releaseExpiredReservations } from '../src/modules/reservations/reservations.service.js';
import { addAddress, api, BREW_URL, createGroup, idem, joinGroup, registerUser, resolveDeal, seedSandboxStore, TEE_URL, useTestDatabase } from './helpers.js';

useTestDatabase();

const tee = SANDBOX_PRODUCTS.find((p) => p.id === 'p-tee');
const originalTeeOffers = structuredClone(tee.offers);
afterEach(() => {
  tee.offers = structuredClone(originalTeeOffers);
});

async function setup() {
  await seedSandboxStore();
  const creator = await registerUser({ name: 'Amira Hassan' });
  creator.address = await addAddress(creator.auth);
  return creator;
}

async function member() {
  const m = await registerUser();
  m.address = await addAddress(m.auth);
  return m;
}

const sel = (variantId, quantity = 1, componentKey = 'tee') => [{ componentKey, variantId, quantity }];

describe('deal identity and duplicate prevention', () => {
  it('equivalent URLs (tracking params, www, trailing slash) resolve to the same deal identity', async () => {
    const { auth } = await setup();
    const a = await resolveDeal(auth, TEE_URL);
    const b = await resolveDeal(auth, `https://www.sandbox.dealmate.test/products/everyday-cotton-tee/?utm_source=fb&fbclid=1#top`);
    expect(a.body.offers[0].dealKey).toBe(b.body.offers[0].dealKey);
  });

  it('different bundle promotions on the same product get different identities', async () => {
    tee.offers.push({ ...structuredClone(originalTeeOffers[0]), externalOfferId: 'o-tee-6', title: '6 for 2,700', bundlePrice: 270000, components: [{ ...originalTeeOffers[0].components[0], quantity: 6, unitAmount: 45000 }] });
    const { auth } = await setup();
    const r = await resolveDeal(auth);
    expect(r.body.offers).toHaveLength(2);
    expect(r.body.offers[0].dealKey).not.toBe(r.body.offers[1].dealKey);
  });

  it('returns the existing active group instead of creating a duplicate', async () => {
    const creator = await setup();
    const first = await createGroup(creator.auth, { addressId: creator.address.id, selection: sel('tee-black-m') });
    expect(first.status).toBe(201);
    const other = await member();
    const preview = await resolveDeal(other.auth, `${TEE_URL}?utm_campaign=x`);
    expect(preview.body.offers[0].existingGroup.id).toBe(first.body.group.id);
    const dup = await createGroup(other.auth, { url: `${TEE_URL}?utm_campaign=x`, addressId: other.address.id, selection: sel('tee-navy-l') });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ACTIVE_GROUP_EXISTS');
    expect(dup.body.error.details.group.id).toBe(first.body.group.id);
  });

  it('concurrent creation for the same deal produces exactly one active group', async () => {
    await seedSandboxStore();
    const users = await Promise.all([member(), member(), member(), member(), member()]);
    const results = await Promise.all(users.map((u) => createGroup(u.auth, { addressId: u.address.id, selection: sel('tee-black-s') })));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(4);
    expect(await GroupPost.countDocuments({ status: 'OPEN' })).toBe(1);
  });
});

describe('creating a group', () => {
  it('uses integration prices — client cannot inject prices', async () => {
    const creator = await setup();
    const res = await createGroup(creator.auth, {
      addressId: creator.address.id,
      selection: [{ componentKey: 'tee', variantId: 'tee-black-m', quantity: 2, unitAmount: 1, price: 1 }],
    });
    expect(res.status).toBe(201);
    expect(res.body.viewer.membership.totalAmount).toBe(100000);
    expect(res.body.group.confirmedQuantity).toBe(2);
    expect(res.body.group.remainingQuantity).toBe(1);
  });

  it('rejects a stale offer fingerprint (price changed since preview)', async () => {
    const creator = await setup();
    const preview = await resolveDeal(creator.auth);
    tee.offers[0].bundlePrice = 135000;
    tee.offers[0].components[0].unitAmount = 45000;
    const o = preview.body.offers[0];
    const res = await api().post('/api/groups').set(creator.auth).set(idem()).send({
      url: TEE_URL,
      externalOfferId: o.offer.externalOfferId,
      offerFingerprint: o.fingerprint,
      selection: sel('tee-black-m'),
      durationHours: 24,
      shippingAddressId: creator.address.id,
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('OFFER_CHANGED');
  });

  it('rejects ineligible offers (indivisible allocation) without creating anything', async () => {
    const creator = await setup();
    const r = await resolveDeal(creator.auth, 'https://sandbox.dealmate.test/products/stoneware-mug');
    expect(r.body.offers[0].eligible).toBe(false);
    expect(r.body.offers[0].problems.map((p) => p.code)).toContain('ALLOCATION_MISMATCH');
    const c = await createGroup(creator.auth, { url: 'https://sandbox.dealmate.test/products/stoneware-mug', addressId: creator.address.id, selection: sel('mug-ivory', 1, 'mug') });
    expect(c.status).toBe(422);
    expect(await GroupPost.countDocuments()).toBe(0);
  });

  it('requires leaving at least one unit for others and enforces per-member limits', async () => {
    const creator = await setup();
    const all = await createGroup(creator.auth, { url: BREW_URL, addressId: creator.address.id, selection: [
      { componentKey: 'grinder', variantId: 'brew-grinder', quantity: 1 },
      { componentKey: 'beans', variantId: 'brew-beans', quantity: 1 },
      { componentKey: 'filters', variantId: 'brew-filters', quantity: 1 },
    ] });
    expect(all.body.error.code).toBe('NOTHING_TO_SHARE');
    const tooMany = await createGroup(creator.auth, { addressId: creator.address.id, selection: sel('tee-black-m', 3) });
    expect(tooMany.status).toBe(422);
  });

  it('rejects someone else’s address', async () => {
    await seedSandboxStore();
    const a = await member();
    const b = await member();
    const res = await createGroup(a.auth, { addressId: b.address.id, selection: sel('tee-black-m') });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('ADDRESS_REQUIRED');
  });
});

describe('joining and quantities', () => {
  it('one member may take multiple units; completion is by quantity, not head count', async () => {
    const creator = await setup();
    const g = (await createGroup(creator.auth, { addressId: creator.address.id, selection: sel('tee-black-m') })).body.group;
    const m = await member();
    const { hold, confirm } = await joinGroup(m.auth, g.id, [
      { componentKey: 'tee', variantId: 'tee-white-l', quantity: 1 },
      { componentKey: 'tee', variantId: 'tee-navy-m', quantity: 1 },
    ], m.address.id);
    expect(hold.status).toBe(201);
    expect(hold.body.reservation.quote.totalAmount).toBe(100000);
    expect(confirm.status).toBe(200);
    expect(confirm.body.group.status).toBe('FULL');
    expect(confirm.body.group.memberCount).toBe(2);
    expect(confirm.body.group.confirmedQuantity).toBe(3);
  });

  it('multiple members join; reserved and confirmed are tracked separately', async () => {
    const creator = await setup();
    const g = (await createGroup(creator.auth, { url: 'https://sandbox.dealmate.test/products/bamboo-bath-towel', addressId: creator.address.id, selection: sel('towel-sand', 1, 'towel') })).body.group;
    const a = await member();
    const hold = await api().post(`/api/groups/${g.id}/reservations`).set(a.auth).set(idem()).send({ selection: sel('towel-sage', 1, 'towel') });
    let detail = (await api().get(`/api/groups/${g.id}`)).body.group;
    expect(detail).toMatchObject({ requiredQuantity: 4, confirmedQuantity: 1, reservedQuantity: 1, remainingQuantity: 2 });
    await api().post(`/api/reservations/${hold.body.reservation.id}/confirm`).set(a.auth).set(idem()).send({ shippingAddressId: a.address.id, acceptTerms: true });
    const b = await member();
    await joinGroup(b.auth, g.id, sel('towel-slate', 1, 'towel'), b.address.id);
    detail = (await api().get(`/api/groups/${g.id}`)).body.group;
    expect(detail).toMatchObject({ status: 'OPEN', confirmedQuantity: 3, reservedQuantity: 0, remainingQuantity: 1, memberCount: 3 });
  });

  it('rejects over-reservation', async () => {
    const creator = await setup();
    const g = (await createGroup(creator.auth, { addressId: creator.address.id, selection: sel('tee-black-m', 2) })).body.group;
    const m = await member();
    const res = await api().post(`/api/groups/${g.id}/reservations`).set(m.auth).set(idem()).send({ selection: sel('tee-black-l', 2) });
    expect(res.status).toBe(409); // member limit 2 is fine, but only 1 unit left
    const res2 = await api().post(`/api/groups/${g.id}/reservations`).set(m.auth).set(idem()).send({ selection: [{ componentKey: 'tee', variantId: 'tee-black-l', quantity: 1 }, { componentKey: 'tee', variantId: 'tee-navy-l', quantity: 1 }] });
    expect(res2.status).toBe(409);
    expect(res2.body.error.code).toBe('NOT_ENOUGH_SPOTS');
  });

  it('concurrent holds for the last unit: exactly one wins, nothing is overfilled', async () => {
    const creator = await setup();
    const g = (await createGroup(creator.auth, { addressId: creator.address.id, selection: sel('tee-black-m', 2) })).body.group;
    const users = await Promise.all([member(), member(), member(), member(), member(), member()]);
    const results = await Promise.all(users.map((u) => api().post(`/api/groups/${g.id}/reservations`).set(u.auth).set(idem()).send({ selection: sel('tee-navy-s') })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    const doc = await GroupPost.findById(g.id);
    expect(doc.components[0]).toMatchObject({ openQuantity: 0, reservedQuantity: 1, confirmedQuantity: 2 });
  });

  it('component-level capacity: a component that is taken cannot be over-joined', async () => {
    const creator = await setup();
    const g = (await createGroup(creator.auth, { url: BREW_URL, addressId: creator.address.id, selection: [{ componentKey: 'grinder', variantId: 'brew-grinder', quantity: 1 }] })).body.group;
    const m = await member();
    const res = await api().post(`/api/groups/${g.id}/reservations`).set(m.auth).set(idem()).send({ selection: [{ componentKey: 'grinder', variantId: 'brew-grinder', quantity: 1 }] });
    expect(res.status).toBe(409);
    const ok = await joinGroup(m.auth, g.id, [{ componentKey: 'filters', variantId: 'brew-filters', quantity: 1 }], m.address.id);
    expect(ok.confirm.status).toBe(200);
    const mine = ok.confirm.body.viewer.membership;
    expect(mine).toMatchObject({ itemsAmount: 0, feesAmount: 4000, totalAmount: 4000 });
  });

  it('expired reservations are released by the sweeper and cannot be confirmed', async () => {
    const creator = await setup();
    const g = (await createGroup(creator.auth, { addressId: creator.address.id, selection: sel('tee-black-m') })).body.group;
    const m = await member();
    const hold = await api().post(`/api/groups/${g.id}/reservations`).set(m.auth).set(idem()).send({ selection: sel('tee-navy-m', 2) });
    expect(hold.status).toBe(201);
    await GroupReservation.updateOne({ _id: hold.body.reservation.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const confirm = await api().post(`/api/reservations/${hold.body.reservation.id}/confirm`).set(m.auth).set(idem()).send({ shippingAddressId: m.address.id, acceptTerms: true });
    expect(confirm.status).toBe(410);
    expect(await releaseExpiredReservations()).toBe(1);
    expect(await releaseExpiredReservations()).toBe(0); // never released twice
    const doc = await GroupPost.findById(g.id);
    expect(doc.components[0]).toMatchObject({ openQuantity: 2, reservedQuantity: 0, confirmedQuantity: 1 });
  });

  it('idempotent join: replaying the same request does not double-reserve', async () => {
    const creator = await setup();
    const g = (await createGroup(creator.auth, { addressId: creator.address.id, selection: sel('tee-black-m') })).body.group;
    const m = await member();
    const key = idem();
    const a = await api().post(`/api/groups/${g.id}/reservations`).set(m.auth).set(key).send({ selection: sel('tee-navy-m') });
    const b = await api().post(`/api/groups/${g.id}/reservations`).set(m.auth).set(key).send({ selection: sel('tee-navy-m') });
    expect(b.body.reservation.id).toBe(a.body.reservation.id);
    expect((await GroupPost.findById(g.id)).reservedQuantity).toBe(1);
  });

  it('a price change at the store closes the group on revalidation', async () => {
    const creator = await setup();
    const g = (await createGroup(creator.auth, { addressId: creator.address.id, selection: sel('tee-black-m') })).body.group;
    tee.offers[0].components[0].unitAmount = 55000;
    tee.offers[0].bundlePrice = 165000;
    const m = await member();
    const res = await api().post(`/api/groups/${g.id}/reservations`).set(m.auth).set(idem()).send({ selection: sel('tee-navy-m') });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('OFFER_CHANGED');
    expect((await GroupPost.findById(g.id)).status).toBe('REJECTED');
    // With the old group closed, a new group can be started at the new price.
    const fresh = await createGroup(m.auth, { addressId: m.address.id, selection: sel('tee-navy-m') });
    expect(fresh.status).toBe(201);
    expect(fresh.body.viewer.membership.totalAmount).toBe(55000);
  });

  it('members can leave an open group, releasing their units', async () => {
    const creator = await setup();
    const g = (await createGroup(creator.auth, { addressId: creator.address.id, selection: sel('tee-black-m') })).body.group;
    const m = await member();
    await joinGroup(m.auth, g.id, sel('tee-navy-m'), m.address.id);
    const res = await api().post(`/api/groups/${g.id}/leave`).set(m.auth);
    expect(res.status).toBe(200);
    expect(res.body.group).toMatchObject({ confirmedQuantity: 1, memberCount: 1, remainingQuantity: 2 });
    expect(await GroupMember.countDocuments({ group: g.id, status: 'ACTIVE' })).toBe(1);
  });
});
