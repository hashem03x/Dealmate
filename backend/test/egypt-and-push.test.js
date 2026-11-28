import { afterEach, describe, expect, it, vi } from 'vitest';
import { notify } from '../src/modules/notifications/notifications.service.js';
import { __webpush, PushSubscription } from '../src/modules/notifications/push.js';
import { User } from '../src/modules/users/user.model.js';
import { addressLine2, deliveryNote, normalizeEgyptianMobile } from '../src/utils/address.js';
import { api, registerUser, seedSandboxStore, resolveDeal, useTestDatabase } from './helpers.js';

useTestDatabase();
afterEach(() => vi.restoreAllMocks());

const FCM = 'https://fcm.googleapis.com/fcm/send/abc123';
const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };

describe('Egyptian address conventions', () => {
  it.each([
    ['01012345678', '+201012345678'],
    ['+20 10 1234 5678', '+201012345678'],
    ['0020-115-555-1234', '+201155551234'],
    ['١٠١٢٣٤٥٦٧٨', '+201012345678'],
    ['٠١٢٢٣٤٥٦٧٨٩', '+201223456789'],
  ])('normalises %s', (input, out) => expect(normalizeEgyptianMobile(input)).toBe(out));

  it.each(['0101234567', '01312345678', '+966501234567', 'abc'])('rejects %s', (input) => expect(normalizeEgyptianMobile(input)).toBeNull());

  it('accepts addresses without street number or postal code, with building/floor/apartment/landmark', async () => {
    const u = await registerUser();
    const res = await api().post('/api/me/addresses').set(u.auth).send({
      recipientName: 'منى أحمد',
      phone: '٠١٠١٢٣٤٥٦٧٨',
      line1: 'شارع التسعين',
      building: 'عمارة 12',
      floor: '3',
      apartment: '7',
      landmark: 'جنب بنك مصر',
      deliveryNotes: 'كلّمني قبل ما توصل',
      city: 'التجمع الخامس',
      regionCode: 'C',
      countryCode: 'EG',
    });
    expect(res.status).toBe(201);
    expect(res.body.address).toMatchObject({ phone: '+201012345678', region: 'Cairo', building: 'عمارة 12', landmark: 'جنب بنك مصر', postalCode: null });
    expect(addressLine2(res.body.address)).toBe('Building عمارة 12, Floor 3, Apt 7');
    expect(deliveryNote(res.body.address)).toContain('جنب بنك مصر');
  });

  it('rejects non-Egyptian mobile numbers for Egyptian addresses', async () => {
    const u = await registerUser();
    const res = await api().post('/api/me/addresses').set(u.auth).send({ recipientName: 'A B', phone: '+966501234567', line1: 'X street', city: 'Giza', regionCode: 'GZ', countryCode: 'EG' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.fieldCodes.phone).toBeDefined();
  });

  it('exposes the real store verification state to customers', async () => {
    await seedSandboxStore();
    const u = await registerUser();
    expect((await resolveDeal(u.auth)).body.store.verified).toBe(true);
  });
});

describe('web push', () => {
  it('publishes the VAPID public key and stores a subscription for the signed-in user', async () => {
    const cfg = await api().get('/api/push/config');
    expect(cfg.body).toMatchObject({ enabled: true });
    expect(cfg.body.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    const u = await registerUser();
    expect((await api().post('/api/push/subscriptions').send({ endpoint: FCM, keys })).status).toBe(401);
    expect((await api().post('/api/push/subscriptions').set(u.auth).send({ endpoint: FCM, keys })).status).toBe(201);
    expect(await PushSubscription.countDocuments({ user: u.user.id })).toBe(1);
    expect((await api().delete('/api/push/subscriptions').set(u.auth).send({ endpoint: FCM })).status).toBe(204);
    expect(await PushSubscription.countDocuments()).toBe(0);
  });

  it.each(['https://169.254.169.254/latest', 'http://fcm.googleapis.com/x', 'https://evil.example.com/push', 'https://fcm.googleapis.com:8443/x'])('rejects non-push-service endpoint %s (SSRF)', async (endpoint) => {
    const u = await registerUser();
    const res = await api().post('/api/push/subscriptions').set(u.auth).send({ endpoint, keys });
    expect(res.status).toBe(400);
  });

  it('sends a generic, data-free payload in the user’s language and drops expired subscriptions', async () => {
    const u = await registerUser();
    await User.updateOne({ _id: u.user.id }, { $set: { locale: 'ar' } });
    await api().post('/api/push/subscriptions').set(u.auth).send({ endpoint: FCM, keys });
    await api().post('/api/push/subscriptions').set(u.auth).send({ endpoint: 'https://web.push.apple.com/QOsome', keys });
    const sent = [];
    vi.spyOn(__webpush, 'sendNotification').mockImplementation(async (sub, payload) => {
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
      if (sub.endpoint.includes('apple')) throw Object.assign(new Error('gone'), { statusCode: 410 });
      return { statusCode: 201 };
    });
    await notify(u.user.id, { type: 'GROUP_FULL', title: 'Your group is full', body: 'Everyday Tee: all 3 items claimed — EGP 1,500', link: '/groups/abc' });
    await new Promise((r) => setTimeout(r, 100));
    expect(sent).toHaveLength(2);
    const p = sent[0].payload;
    expect(p).toMatchObject({ title: 'DealMate', url: '/groups/abc' });
    expect(p.body).toMatch(/جروباتك/);
    expect(JSON.stringify(p)).not.toMatch(/Tee|1,500|EGP/); // no product, price or personal data
    expect(await PushSubscription.countDocuments()).toBe(1); // the 410 one was removed
  });
});
