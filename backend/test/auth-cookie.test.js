import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { siteOf } from '../src/config/env.js';
import { api, useTestDatabase } from './helpers.js';

const envModule = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/config/env.js')).href;

/** Loads the config in a fresh production process and returns the effective cookie SameSite. */
function sameSiteFor(extra) {
  const out = spawnSync(process.execPath, ['--input-type=module', '-e', `const { config } = await import(${JSON.stringify(envModule)}); console.log('SAMESITE=' + config.authCookieSameSite);`], {
    cwd: os.tmpdir(),
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      NODE_ENV: 'production',
      STORAGE_DRIVER: 'local',
      JWT_ACCESS_SECRET: 'x'.repeat(48),
      CREDENTIALS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      CORS_ORIGINS: 'https://www.dealmate-eg.com',
      ...extra,
    },
  });
  return out.stdout.match(/SAMESITE=(\w+)/)?.[1] ?? out.stderr;
}

describe('refresh cookie SameSite', () => {
  it('computes the site of our hosts', () => {
    expect(siteOf('https://www.dealmate-eg.com')).toBe('dealmate-eg.com');
    expect(siteOf('https://api.dealmate-eg.com')).toBe('dealmate-eg.com');
    expect(siteOf('https://dealmatebackend-one.vercel.app')).toBe('dealmatebackend-one.vercel.app');
    expect(siteOf('https://dealmatefrontend.vercel.app')).toBe('dealmatefrontend.vercel.app');
    expect(siteOf('https://shop.dealmate.com.eg')).toBe('dealmate.com.eg');
    expect(siteOf('http://localhost:5173')).toBe('localhost');
  });

  it('is None when the web app and the API are on different sites (the production setup)', () => {
    expect(sameSiteFor({ PUBLIC_APP_URL: 'https://www.dealmate-eg.com', PUBLIC_API_URL: 'https://dealmatebackend-one.vercel.app' })).toBe('none');
    // Two *.vercel.app projects are different sites too.
    expect(sameSiteFor({ PUBLIC_APP_URL: 'https://dealmatefrontend.vercel.app', PUBLIC_API_URL: 'https://dealmatebackend-one.vercel.app' })).toBe('none');
  });

  it('stays Strict on one site, and can be overridden', () => {
    expect(sameSiteFor({ PUBLIC_APP_URL: 'https://www.dealmate-eg.com', PUBLIC_API_URL: 'https://api.dealmate-eg.com' })).toBe('strict');
    expect(sameSiteFor({ PUBLIC_APP_URL: 'https://www.dealmate-eg.com', PUBLIC_API_URL: 'https://dealmatebackend-one.vercel.app', AUTH_COOKIE_SAMESITE: 'lax' })).toBe('lax');
  });
});

describe('refresh cookie on a same-site deployment', () => {
  useTestDatabase();

  it('is httpOnly, Strict, scoped to /api/auth and not partitioned', async () => {
    const res = await api().post('/api/auth/register').send({ email: 'cookie@example.com', password: 'cookie-pass-123', displayName: 'Cookie Test' });
    expect(res.status).toBe(201);
    const cookie = res.headers['set-cookie'].find((c) => c.startsWith('dm_rt='));
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\/api\/auth/);
    expect(cookie).not.toMatch(/Partitioned/);
  });
});
