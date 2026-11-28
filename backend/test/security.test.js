import { describe, expect, it } from 'vitest';
import { GroupPost } from '../src/modules/groups/groupPost.model.js';
import { StoreIntegration } from '../src/modules/stores/storeIntegration.model.js';
import { addAddress, api, createGroup, joinGroup, registerUser, resolveDeal, seedSandboxStore, useTestDatabase } from './helpers.js';

useTestDatabase();

const sel = (variantId) => [{ componentKey: 'tee', variantId, quantity: 1 }];

describe('authorization and state integrity', () => {
  it('there is no API that lets a user change group state', async () => {
    await seedSandboxStore();
    const u = await registerUser();
    const address = await addAddress(u.auth);
    const g = (await createGroup(u.auth, { addressId: address.id, selection: sel('tee-black-m') })).body.group;
    for (const [method, path] of [
      ['patch', `/api/groups/${g.id}`],
      ['put', `/api/groups/${g.id}`],
      ['post', `/api/groups/${g.id}/status`],
    ]) {
      const res = await api()[method](path).set(u.auth).send({ status: 'COMPLETED' });
      expect(res.status).toBe(404);
    }
    expect((await GroupPost.findById(g.id)).status).toBe('OPEN');
  });

  it('only the creator can cancel a group', async () => {
    await seedSandboxStore();
    const a = await registerUser();
    const b = await registerUser();
    const address = await addAddress(a.auth);
    const g = (await createGroup(a.auth, { addressId: address.id, selection: sel('tee-black-m') })).body.group;
    expect((await api().post(`/api/groups/${g.id}/cancel`).set(b.auth)).status).toBe(403);
    expect((await api().post(`/api/groups/${g.id}/cancel`).set(a.auth)).body.group.status).toBe('CANCELLED');
  });

  it('users cannot read or modify other users’ addresses', async () => {
    const a = await registerUser();
    const b = await registerUser();
    const addr = await addAddress(a.auth, { line1: '12 Secret Street' });
    const list = await api().get('/api/me/addresses').set(b.auth);
    expect(list.body.addresses).toHaveLength(0);
    const put = await api().put(`/api/me/addresses/${addr.id}`).set(b.auth).send({ recipientName: 'X Y', phone: '+201000000000', line1: 'Hijack 1', city: 'Cairo', countryCode: 'EG', regionCode: 'C' });
    expect(put.status).toBe(404);
    expect((await api().delete(`/api/me/addresses/${addr.id}`).set(b.auth)).status).toBe(404);
  });

  it('public group views never contain addresses, phone numbers or emails', async () => {
    await seedSandboxStore();
    const a = await registerUser({ name: 'Nour Adel' });
    const b = await registerUser({ name: 'Omar Fathy' });
    const aAddr = await addAddress(a.auth, { line1: '7 Private Lane', phone: '+20 111 222 3333' });
    const bAddr = await addAddress(b.auth, { line1: '9 Hidden Road', phone: '+20 155 666 7777' });
    const g = (await createGroup(a.auth, { addressId: aAddr.id, selection: sel('tee-black-m') })).body.group;
    await joinGroup(b.auth, g.id, sel('tee-navy-m'), bAddr.id);

    const anonymous = await api().get(`/api/groups/${g.id}`);
    const asOther = await api().get(`/api/groups/${g.id}`).set(b.auth);
    const feed = await api().get('/api/groups');
    for (const res of [anonymous, asOther, feed]) {
      const text = JSON.stringify(res.body);
      expect(text).not.toContain('Private Lane');
      expect(text).not.toContain('Hidden Road');
      expect(text).not.toContain('111 222');
      expect(text).not.toContain('@example.com');
    }
    expect(anonymous.body.members.map((m) => m.user.name).sort()).toEqual(['Nour A.', 'Omar F.']);
  });

  it('store credentials never appear in any API response', async () => {
    const store = await seedSandboxStore();
    const admin = await registerUser({ admin: true });
    const u = await registerUser();
    const responses = [
      await api().get('/api/admin/stores').set(admin.auth),
      await api().get(`/api/admin/stores/${store._id}`).set(admin.auth),
      await resolveDeal(u.auth),
    ];
    for (const res of responses) {
      expect(res.status).toBe(200);
      const text = JSON.stringify(res.body);
      expect(text).not.toContain('super-secret-credential-value');
      expect(text).not.toContain('credentialsEnc');
      expect(text).not.toContain('webhookSecret');
    }
    const raw = await StoreIntegration.findOne({ store: store._id }).select('+credentialsEnc').lean();
    expect(raw.credentialsEnc).not.toContain('super-secret'); // encrypted at rest
  });

  it('regular users cannot use admin operations; admins cannot bypass readiness', async () => {
    const store = await seedSandboxStore({ enabled: false, verified: false });
    const u = await registerUser();
    expect((await api().post(`/api/admin/stores/${store._id}/group-buying`).set(u.auth).send({ enabled: true })).status).toBe(403);
    const admin = await registerUser({ admin: true });
    const res = await api().post(`/api/admin/stores/${store._id}/group-buying`).set(admin.auth).send({ enabled: true });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('READINESS_FAILED');
    expect(res.body.error.details.failed.map((c) => c.key)).toContain('store.verified');
    await api().post(`/api/admin/stores/${store._id}/verification`).set(admin.auth).send({ status: 'VERIFIED' });
    expect((await api().post(`/api/admin/stores/${store._id}/group-buying`).set(admin.auth).send({ enabled: true })).body.store.groupBuyingEnabled).toBe(true);
  });

  it('rejects SSRF-style deal links before any lookup', async () => {
    const u = await registerUser();
    for (const url of ['http://127.0.0.1/products/x', 'https://localhost/products/x', 'https://[::1]/products/x', 'file:///etc/passwd', 'https://169.254.169.254/latest/meta-data', 'https://shop.example:8080/products/x']) {
      const res = await resolveDeal(u.auth, url);
      expect(res.status, url).toBe(400);
      expect(res.body.error.code).toBe('INVALID_URL');
    }
  });

  it('requires authentication for creating, joining and personal data', async () => {
    for (const [m, p] of [['post', '/api/groups'], ['post', '/api/deals/resolve'], ['get', '/api/me'], ['get', '/api/me/orders'], ['get', '/api/notifications']]) {
      expect((await api()[m](p).send({})).status).toBe(401);
    }
  });
});

describe('auth sessions', () => {
  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const email = 'rotate@example.com';
    const reg = await api().post('/api/auth/register').send({ email, password: 'correct-horse-42', displayName: 'Rot Ate' });
    const cookie1 = reg.headers['set-cookie'][0].split(';')[0];
    const r1 = await api().post('/api/auth/refresh').set('Cookie', cookie1);
    expect(r1.status).toBe(200);
    const cookie2 = r1.headers['set-cookie'][0].split(';')[0];
    // Strict reuse detection (no grace window): presenting the rotated token revokes the whole family,
    // including the newest token. Legit concurrency is serialised in the browser (Web Locks).
    expect((await api().post('/api/auth/refresh').set('Cookie', cookie1)).status).toBe(401);
    expect((await api().post('/api/auth/refresh').set('Cookie', cookie2)).status).toBe(401);
  });

  it('sequential refreshes (what serialised tabs do) keep the session alive', async () => {
    const reg = await api().post('/api/auth/register').send({ email: 'tabs@example.com', password: 'correct-horse-42', displayName: 'Two Tabs' });
    let cookie = reg.headers['set-cookie'][0].split(';')[0];
    for (let i = 0; i < 3; i++) {
      const r = await api().post('/api/auth/refresh').set('Cookie', cookie);
      expect(r.status).toBe(200);
      cookie = r.headers['set-cookie'][0].split(';')[0];
    }
  });

  it('password reset: no account enumeration, single-use token, ends every session', async () => {
    const { User } = await import('../src/modules/users/user.model.js');
    const { sha256 } = await import('../src/utils/crypto.js');
    const reg = await api().post('/api/auth/register').send({ email: 'reset@example.com', password: 'correct-horse-42', displayName: 'Re Set' });
    const cookie = reg.headers['set-cookie'][0].split(';')[0];
    const known = await api().post('/api/auth/password/forgot').send({ email: 'reset@example.com' });
    const unknown = await api().post('/api/auth/password/forgot').send({ email: 'nobody@example.com' });
    expect(known.status).toBe(202);
    expect(unknown.body).toEqual(known.body);

    // Use a token we control (the real one is only emailed).
    await User.updateOne({ email: 'reset@example.com' }, { $set: { passwordResetTokenHash: sha256('known-reset-token-123'), passwordResetExpiresAt: new Date(Date.now() + 60_000) } });
    expect((await api().post('/api/auth/password/reset').send({ token: 'known-reset-token-123', password: 'short' })).status).toBe(400);
    expect((await api().post('/api/auth/password/reset').send({ token: 'known-reset-token-123', password: 'brand-new-pass-9' })).status).toBe(200);
    expect((await api().post('/api/auth/password/reset').send({ token: 'known-reset-token-123', password: 'brand-new-pass-9' })).status).toBe(400);
    expect((await api().post('/api/auth/refresh').set('Cookie', cookie)).status).toBe(401); // old session ended
    expect((await api().post('/api/auth/login').send({ email: 'reset@example.com', password: 'correct-horse-42' })).status).toBe(401);
    expect((await api().post('/api/auth/login').send({ email: 'reset@example.com', password: 'brand-new-pass-9' })).status).toBe(200);
  });

  it('does not reveal whether an email exists on failed login', async () => {
    await api().post('/api/auth/register').send({ email: 'known@example.com', password: 'correct-horse-42', displayName: 'Kno Wn' });
    const a = await api().post('/api/auth/login').send({ email: 'known@example.com', password: 'wrong-pass-123' });
    const b = await api().post('/api/auth/login').send({ email: 'unknown@example.com', password: 'wrong-pass-123' });
    expect(a.status).toBe(401);
    expect(b.body).toEqual(a.body);
  });
});
