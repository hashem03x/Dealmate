import { describe, expect, it } from 'vitest';
import { GroupPost } from '../src/modules/groups/groupPost.model.js';
import { addAddress, api, createGroup, registerUser, seedSandboxStore, useTestDatabase } from './helpers.js';

describe('admin: registered users and current groups', () => {
  useTestDatabase();

  it('lists users newest first with group counts, and never exposes secrets', async () => {
    const admin = await registerUser({ admin: true, name: 'Ops Admin' });
    await seedSandboxStore();
    const creator = await registerUser({ name: 'Mariam Creator' });
    const address = await addAddress(creator.auth);
    expect((await createGroup(creator.auth, { addressId: address.id })).status).toBe(201);
    await registerUser({ name: 'Nour Newest' });

    const res = await api().get('/api/admin/users').set(admin.auth);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.total).toBe(3);
    expect(res.body.users.map((u) => u.displayName)).toEqual(['Nour Newest', 'Mariam Creator', 'Ops Admin']);
    const mariam = res.body.users.find((u) => u.displayName === 'Mariam Creator');
    expect(mariam).toMatchObject({ email: creator.email, role: 'user', status: 'ACTIVE', emailVerified: false, groupsCreated: 1, activeMemberships: 1 });
    expect(res.body.users.find((u) => u.displayName === 'Ops Admin').role).toBe('admin');
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|TokenHash|tokenVersion/);
  });

  it('searches by name or email (regex-safe) and filters by role', async () => {
    const admin = await registerUser({ admin: true, name: 'Ops Admin' });
    const youssef = await registerUser({ name: 'Youssef Ali' });
    await registerUser({ name: 'Someone Else' });

    const byName = await api().get('/api/admin/users').query({ search: 'yOuSsEf' }).set(admin.auth);
    expect(byName.body.users.map((u) => u.email)).toEqual([youssef.email]);
    const byEmail = await api().get('/api/admin/users').query({ search: youssef.email }).set(admin.auth);
    expect(byEmail.body.total).toBe(1);
    const special = await api().get('/api/admin/users').query({ search: '.*(' }).set(admin.auth);
    expect(special.status).toBe(200);
    expect(special.body.total).toBe(0);
    const admins = await api().get('/api/admin/users').query({ role: 'admin' }).set(admin.auth);
    expect(admins.body.users.map((u) => u.displayName)).toEqual(['Ops Admin']);
  });

  it('is admin-only', async () => {
    const user = await registerUser();
    expect((await api().get('/api/admin/users').set(user.auth)).status).toBe(403);
    expect((await api().get('/api/admin/users')).status).toBe(401);
  });

  it('lists current (non-final) groups with creator, members and expiry', async () => {
    const admin = await registerUser({ admin: true });
    await seedSandboxStore();
    const creator = await registerUser({ name: 'Mariam Creator' });
    const address = await addAddress(creator.auth);
    const created = await createGroup(creator.auth, { addressId: address.id });
    expect(created.status).toBe(201);
    const openId = created.body.group.id;
    // A finished group must not show up as current.
    const { _id, activeDealKey, ...other } = await GroupPost.findById(openId).lean();
    await GroupPost.collection.insertOne({ ...other, status: 'EXPIRED' });

    const active = await api().get('/api/admin/groups').query({ status: 'active' }).set(admin.auth);
    expect(active.status).toBe(200);
    expect(active.body.groups).toHaveLength(1);
    expect(active.body.groups[0]).toMatchObject({ id: openId, status: 'OPEN', creatorName: 'Mariam Creator', memberCount: 1 });
    expect(new Date(active.body.groups[0].expiresAt).getTime()).toBeGreaterThan(Date.now());

    const all = await api().get('/api/admin/groups').set(admin.auth);
    expect(all.body.groups.map((g) => g.status).sort()).toEqual(['EXPIRED', 'OPEN']);
  });
});
