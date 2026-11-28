import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

const FRONTEND = 'https://dealmatefrontend.vercel.app';
vi.hoisted(() => {
  process.env.CORS_ORIGINS = 'https://dealmatefrontend.vercel.app';
});

const { default: vercelHandler, createApp } = await import('../src/app.js');
const { useTestDatabase } = await import('./helpers.js');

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
