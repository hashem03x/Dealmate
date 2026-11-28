import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { io as connect } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const FRONTEND = 'https://dealmatefrontend.vercel.app';
vi.hoisted(() => {
  process.env.CORS_ORIGINS = 'https://dealmatefrontend.vercel.app';
  // Exercise the production cross-instance adapter (the test database is a replica set).
  process.env.REALTIME_ADAPTER = 'mongo';
});

const { default: vercelHandler, createApp, createServerlessServer } = await import('../src/app.js');
const { registerUser, useTestDatabase } = await import('./helpers.js');
const { notify } = await import('../src/modules/notifications/notifications.service.js');
const { attachRealtimeLazily, closeRealtime, emitToGroup } = await import('../src/modules/notifications/realtime.js');

useTestDatabase();

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('Vercel entry point', () => {
  it('exactly one file at a Vercel Express entrypoint path imports express, and it default-exports a function', async () => {
    // Paths from https://vercel.com/docs/frameworks/backend/express
    const exts = ['js', 'cjs', 'mjs', 'ts', 'cts', 'mts'];
    const candidates = ['app', 'index', 'server', 'src/app', 'src/index', 'src/server']
      .flatMap((base) => exts.map((ext) => `${base}.${ext}`))
      .filter((rel) => fs.existsSync(path.join(backend, rel)))
      .filter((rel) => /from ['"]express['"]|require\(['"]express['"]\)/.test(fs.readFileSync(path.join(backend, rel), 'utf8')));
    expect(candidates).toEqual(['src/app.js']);
    expect(typeof vercelHandler).toBe('function');
  });

  it.each(['/api/health', '/api/groups?status=open&limit=12', '/api/groups/categories'])('serves %s with CORS for the frontend', async (url) => {
    const res = await request(vercelHandler).get(url).set('Origin', FRONTEND);
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(FRONTEND);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('answers CORS preflight for the frontend and not for other origins', async () => {
    const ok = await request(vercelHandler)
      .options('/api/groups')
      .set('Origin', FRONTEND)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type');
    expect(ok.status).toBe(204);
    expect(ok.headers['access-control-allow-origin']).toBe(FRONTEND);
    const other = await request(vercelHandler).get('/api/health').set('Origin', 'https://evil.example');
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('keeps JSON 404 handling for unknown paths such as /', async () => {
    const res = await request(vercelHandler).get('/').set('Origin', FRONTEND);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('reports initialisation failures as a 503 that still carries CORS headers', async () => {
    const app = createApp({ ready: () => Promise.reject(new Error('database unreachable')) });
    const res = await request(app).get('/api/groups').set('Origin', FRONTEND);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(res.body.error.message).not.toMatch(/database unreachable/);
    expect(res.headers['access-control-allow-origin']).toBe(FRONTEND);
    // Liveness stays independent of the database.
    expect((await request(app).get('/api/health')).status).toBe(200);
  });
});

describe('Socket.IO on the serverless (Vercel) server', () => {
  let server;
  let url;
  const sockets = [];
  const open = (opts = {}) => {
    const s = connect(url, { path: '/socket.io', transports: ['websocket'], extraHeaders: { Origin: FRONTEND }, reconnectionDelay: 50, ...opts });
    sockets.push(s);
    return s;
  };
  const next = (s, event, ms = 4000) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
      s.once(event, (p) => {
        clearTimeout(t);
        resolve(p);
      });
    });
  const silent = (s, event, ms = 400) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(resolve, ms);
      s.once(event, () => {
        clearTimeout(t);
        reject(new Error(`unexpected ${event}`));
      });
    });

  beforeAll(
    () =>
      new Promise((resolve) => {
        server = createServerlessServer();
        server.listen(0, () => {
          url = `http://127.0.0.1:${server.address().port}`;
          resolve();
        });
      }),
  );
  afterAll(async () => {
    for (const s of sockets) s.close();
    closeRealtime();
    await new Promise((r) => server.close(r));
  });

  // Must stay first in this block: a fresh instance whose FIRST contact is a socket handshake (common on
  // Vercel) installs the cross-instance adapter during that handshake. The socket must still end up in
  // rooms of the adapter that receives broadcasts.
  it('delivers events to a socket that was the first contact of a fresh instance', async () => {
    const u = await registerUser(); // via the other app instance; does not touch this server
    const s = open({ auth: { token: u.token } });
    await next(s, 'connect');
    const got = next(s, 'notification:new');
    await notify(u.user.id, { type: 'GROUP_CREATED', title: 'first contact' });
    expect(await got).toMatchObject({ title: 'first contact' });
  });

  it('serves the REST API on the same server', async () => {
    const res = await request(server).get('/api/groups/categories').set('Origin', FRONTEND);
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(FRONTEND);
  });

  it('completes a WebSocket handshake and delivers notifications to the authenticated user only', async () => {
    const alice = await registerUser();
    const bob = await registerUser();
    const a = open({ auth: { token: alice.token } });
    const b = open({ auth: { token: bob.token } });
    const anon = open();
    await Promise.all([next(a, 'connect'), next(b, 'connect'), next(anon, 'connect')]);
    expect(a.io.engine.transport.name).toBe('websocket');

    const got = next(a, 'notification:new');
    const others = Promise.all([silent(b, 'notification:new'), silent(anon, 'notification:new')]);
    await notify(alice.user.id, { type: 'GROUP_CREATED', title: 'Your group is live' });
    expect(await got).toMatchObject({ title: 'Your group is live' });
    await others;
  });

  it('rejects a forged token silently as anonymous (no user room)', async () => {
    const victim = await registerUser();
    const forged = open({ auth: { token: 'not-a-real-token' } });
    await next(forged, 'connect');
    const none = silent(forged, 'notification:new');
    await notify(victim.user.id, { type: 'GROUP_CREATED', title: 'private' });
    await none;
  });

  it('delivers group progress to watchers of that group only', async () => {
    const watcher = open();
    const other = open();
    await Promise.all([next(watcher, 'connect'), next(other, 'connect')]);
    const groupId = '6650f0f0f0f0f0f0f0f0f0f0';
    watcher.emit('group:watch', groupId);
    await new Promise((r) => setTimeout(r, 100));
    const got = next(watcher, 'group:progress');
    const none = silent(other, 'group:progress');
    emitToGroup(groupId, 'group:progress', { id: groupId });
    expect(await got).toEqual({ id: groupId });
    await none;
  });

  it('reconnects after a network interruption and is re-authenticated', async () => {
    const u = await registerUser();
    const s = open({ auth: (cb) => cb({ token: u.token }) });
    await next(s, 'connect');
    const firstId = s.id;
    const reconnected = next(s.io, 'reconnect'); // transport re-opened (what the app refetches on)
    const reauthed = next(s, 'connect'); // namespace handshake (auth middleware) completed again
    s.io.engine.close(); // simulate a dropped connection (e.g. Vercel max duration reached)
    await Promise.all([reconnected, reauthed]);
    expect(s.connected).toBe(true);
    expect(s.id).not.toBe(firstId);
    const got = next(s, 'notification:new');
    await notify(u.user.id, { type: 'GROUP_CREATED', title: 'after reconnect' });
    expect(await got).toMatchObject({ title: 'after reconnect' });
  });
});

describe('serverless realtime when initialisation fails', () => {
  it('refuses the handshake while initialisation fails, then the client reconnects by itself', async () => {
    let failing = true;
    const srv = http.createServer();
    attachRealtimeLazily(srv, async () => {
      if (failing) throw new Error('database unreachable');
    });
    await new Promise((r) => srv.listen(0, r));
    const s = connect(`http://127.0.0.1:${srv.address().port}`, { path: '/socket.io', transports: ['websocket'], reconnectionDelay: 50, reconnectionDelayMax: 100 });
    try {
      await new Promise((resolve) => s.once('connect_error', resolve));
      expect(s.connected).toBe(false);
      failing = false;
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('did not reconnect')), 5000);
        s.once('connect', () => {
          clearTimeout(t);
          resolve();
        });
      });
      expect(s.connected).toBe(true);
    } finally {
      s.close();
      closeRealtime();
      await new Promise((r) => srv.close(r));
    }
  });
});
