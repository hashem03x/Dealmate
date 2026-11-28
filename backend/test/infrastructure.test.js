import { spawnSync } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAdapter } from '@socket.io/mongo-adapter';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { Server } from 'socket.io';
import { io as connect } from 'socket.io-client';
import { describe, expect, it } from 'vitest';
import { MongoRateLimitStore } from '../src/middleware/mongoRateLimitStore.js';
import { api, registerUser, useTestDatabase } from './helpers.js';

useTestDatabase();

const here = path.dirname(fileURLToPath(import.meta.url));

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

describe('production storage configuration', () => {
  const envModule = pathToFileURL(path.resolve(here, '../src/config/env.js')).href;
  // Runs env.js in a clean child process (outside the backend dir, so no .env is loaded).
  const boot = (extra) =>
    spawnSync(process.execPath, ['--input-type=module', '-e', `const { config } = await import(${JSON.stringify(envModule)}); console.log('UPLOAD_DIR=' + config.UPLOAD_DIR);`], {
      cwd: os.tmpdir(),
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'x'.repeat(48),
        CREDENTIALS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
        CORS_ORIGINS: 'https://app.example',
        ...extra,
      },
    });

  it('starts with STORAGE_DRIVER=local and no S3 credentials, warning that uploads are not persistent', () => {
    const r = boot({ STORAGE_DRIVER: 'local', S3_BUCKET: '', S3_ACCESS_KEY_ID: '', S3_SECRET_ACCESS_KEY: '', STORAGE_PUBLIC_BASE_URL: '' });
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(/NOT persistent/);
    expect(r.stdout).toMatch(/UPLOAD_DIR=uploads/);
  });

  it('uses the OS temp directory for local uploads on Vercel', () => {
    const r = boot({ STORAGE_DRIVER: 'local', VERCEL: '1' });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(`UPLOAD_DIR=${path.join(os.tmpdir(), 'dealmate-uploads')}`);
  });

  it('still refuses an implicit storage driver and s3 without credentials', () => {
    const implicit = boot({});
    expect(implicit.status).toBe(1);
    expect(implicit.stderr).toMatch(/STORAGE_DRIVER must be set explicitly/);
    const s3 = boot({ STORAGE_DRIVER: 's3' });
    expect(s3.status).toBe(1);
    expect(s3.stderr).toMatch(/STORAGE_DRIVER=s3 requires: S3_BUCKET/);
  });

  it('keeps unrelated production safety checks', () => {
    const r = boot({ STORAGE_DRIVER: 'local', RATE_LIMIT_STORE: 'memory', CORS_ORIGINS: 'http://insecure.example' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/RATE_LIMIT_STORE must be "mongo"/);
    expect(r.stderr).toMatch(/CORS_ORIGINS must be https/);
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
    // Public images must be embeddable by the web app even when it runs on another site.
    expect(stored.headers['cross-origin-resource-policy']).toBe('cross-origin');
  });

  it('replacing an avatar deletes the previous file', async () => {
    const u = await registerUser();
    const img = (bg) => sharp({ create: { width: 64, height: 64, channels: 3, background: bg } }).png().toBuffer();
    const first = await api().put('/api/me/avatar').set(u.auth).attach('avatar', await img('#111111'), { filename: 'a.png', contentType: 'image/png' });
    expect((await api().get(first.body.user.avatarUrl)).status).toBe(200);
    const second = await api().put('/api/me/avatar').set(u.auth).attach('avatar', await img('#eeeeee'), { filename: 'b.png', contentType: 'image/png' });
    expect(second.status).toBe(200);
    expect(second.body.user.avatarUrl).not.toBe(first.body.user.avatarUrl);
    expect((await api().get(second.body.user.avatarUrl)).status).toBe(200);
    expect((await api().get(first.body.user.avatarUrl)).status).toBe(404);
  });

  it('rejects SVG, spoofed content types and oversized files', async () => {
    const u = await registerUser();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect((await api().put('/api/me/avatar').set(u.auth).attach('avatar', svg, { filename: 'a.png', contentType: 'image/png' })).status).toBe(400);
    const big = Buffer.alloc(3 * 1024 * 1024, 1);
    expect((await api().put('/api/me/avatar').set(u.auth).attach('avatar', big, { filename: 'a.jpg', contentType: 'image/jpeg' })).status).toBe(400);
  });
});
