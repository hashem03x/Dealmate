import http from 'node:http';
import { createAdapter } from '@socket.io/mongo-adapter';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { Server } from 'socket.io';
import { io as connect } from 'socket.io-client';
import { describe, expect, it } from 'vitest';
import { MongoRateLimitStore } from '../src/middleware/mongoRateLimitStore.js';
import { api, registerUser, useTestDatabase } from './helpers.js';

useTestDatabase();

describe('multi-instance infrastructure', () => {
  it('rate-limit counters are shared between instances', async () => {
    const a = new MongoRateLimitStore({ prefix: 't' });
    const b = new MongoRateLimitStore({ prefix: 't' });
    a.init({ windowMs: 60_000 });
    b.init({ windowMs: 60_000 });
    await a.increment('1.2.3.4');
    await b.increment('1.2.3.4');
    const third = await a.increment('1.2.3.4');
    expect(third.totalHits).toBe(3);
    expect((await b.increment('5.6.7.8')).totalHits).toBe(1);
  });

  it('a realtime event emitted on one instance reaches a client connected to another', async () => {
    const db = mongoose.connection.db;
    await db.createCollection('socketio_test_events', { capped: true, size: 1e6 }).catch(() => {});
    const start = () =>
      new Promise((resolve) => {
        const server = http.createServer();
        const io = new Server(server);
        io.adapter(createAdapter(db.collection('socketio_test_events')));
        io.on('connection', (s) => s.join('user:42'));
        server.listen(0, () => resolve({ io, server, port: server.address().port }));
      });
    const [one, two] = await Promise.all([start(), start()]);
    const client = connect(`http://localhost:${one.port}`, { transports: ['websocket'] });
    try {
      await new Promise((r) => client.on('connect', r));
      await new Promise((r) => setTimeout(r, 300)); // let the change stream start
      const received = new Promise((resolve) => client.on('notification:new', resolve));
      two.io.to('user:42').emit('notification:new', { id: 'x' });
      await expect(Promise.race([received, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))])).resolves.toEqual({ id: 'x' });
    } finally {
      client.close();
      for (const s of [one, two]) {
        s.io.close();
        s.server.close();
      }
    }
  });
});

describe('profile image uploads', () => {
  it('re-encodes images to WebP and stores them through the storage driver', async () => {
    const u = await registerUser();
    const png = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#0B6E63' } }).png().toBuffer();
    const res = await api().put('/api/me/avatar').set(u.auth).attach('avatar', png, { filename: 'me.png', contentType: 'image/png' });
    expect(res.status).toBe(200);
    expect(res.body.user.avatarUrl).toMatch(/^\/uploads\/avatars\/[a-f0-9]{24}\/[A-Za-z0-9_-]+\.webp$/);
    const stored = await api().get(res.body.user.avatarUrl);
    expect((await sharp(stored.body).metadata()).width).toBe(512);
  });

  it('rejects SVG, spoofed content types and oversized files', async () => {
    const u = await registerUser();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect((await api().put('/api/me/avatar').set(u.auth).attach('avatar', svg, { filename: 'a.png', contentType: 'image/png' })).status).toBe(400);
    const big = Buffer.alloc(3 * 1024 * 1024, 1);
    expect((await api().put('/api/me/avatar').set(u.auth).attach('avatar', big, { filename: 'a.jpg', contentType: 'image/jpeg' })).status).toBe(400);
  });
});
