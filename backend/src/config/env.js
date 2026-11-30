import 'dotenv/config';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

const bool = (def) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => (v === undefined ? def : v === 'true' || v === '1'));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  PUBLIC_API_URL: z.string().url().default('http://localhost:4000'),
  PUBLIC_APP_URL: z.string().url().default('http://localhost:5173'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),

  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/dealmate?replicaSet=rs0'),
  // Reservations, group creation and order orchestration rely on multi-document transactions.
  MONGODB_REQUIRE_REPLICA_SET: bool(true),

  JWT_ACCESS_SECRET: z.string().min(32).optional(),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  // SameSite of the refresh-token cookie. auto: Strict when the web app (PUBLIC_APP_URL) and the API
  // (PUBLIC_API_URL) are on the same site, None (+ Secure, Partitioned) when they are on different sites,
  // e.g. www.dealmate-eg.com → *.vercel.app, where a Strict/Lax cookie would never be sent.
  AUTH_COOKIE_SAMESITE: z.enum(['auto', 'strict', 'lax', 'none']).default('auto'),

  // 32-byte key, base64 encoded. Used for AES-256-GCM encryption of store credentials at rest.
  CREDENTIALS_ENCRYPTION_KEY: z.string().optional(),

  REQUIRE_VERIFIED_EMAIL: bool(false),
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('DealMate <no-reply@dealmate.local>'),

  RESERVATION_HOLD_MINUTES: z.coerce.number().int().min(2).max(60).default(10),
  RESERVATION_WARNING_SECONDS: z.coerce.number().int().min(30).default(120),
  GROUP_MIN_DURATION_HOURS: z.coerce.number().int().min(1).default(6),
  GROUP_MAX_DURATION_HOURS: z.coerce.number().int().min(1).default(168),
  PAYMENT_WINDOW_HOURS: z.coerce.number().int().min(1).default(24),
  // A FULL group waits at most this long for payments to become available, then is cancelled.
  FULL_GROUP_MAX_WAIT_HOURS: z.coerce.number().int().min(1).default(72),
  // OPEN groups are re-checked against the store's live offer at this interval.
  OPEN_GROUP_REVALIDATE_MINUTES: z.coerce.number().int().min(5).default(30),
  INTEGRATION_HEALTH_MAX_AGE_MINUTES: z.coerce.number().int().min(1).default(60),

  // ---- Pre-Launch Groups (demand collection for non-partner stores; never payable) ----
  PRELAUNCH_ENABLED: bool(true),
  // Read public product pages to suggest title/image/price (SSRF-guarded). false = manual details only.
  PRELAUNCH_FETCH_PAGES: bool(true),
  PRELAUNCH_MAX_DURATION_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  PRELAUNCH_MAX_TARGET_UNITS: z.coerce.number().int().min(2).max(10000).default(500),
  PRELAUNCH_MAX_UNITS_PER_MEMBER: z.coerce.number().int().min(1).max(1000).default(20),
  JOBS_ENABLED: bool(true),
  JOBS_INTERVAL_MS: z.coerce.number().int().min(1000).default(15000),

  // Shopify app (Partner dashboard credentials)
  SHOPIFY_API_KEY: z.string().optional(),
  SHOPIFY_API_SECRET: z.string().optional(),
  SHOPIFY_API_VERSION: z.string().regex(/^\d{4}-(01|04|07|10)$/).default('2026-10'),
  SHOPIFY_SCOPES: z
    .string()
    .default(
      'read_products,read_inventory,read_discounts,read_metaobjects,write_metaobject_definitions,write_draft_orders,read_orders,write_orders,write_payment_terms,read_fulfillments',
    ),

  // Payment provider. "none" means payments are not yet available (business model pending).
  PAYMENT_PROVIDER: z.string().default('none'),

  // Development-only sandbox store. Refused in production.
  ENABLE_SANDBOX_STORE: bool(false),

  // ---- Multi-instance infrastructure ----
  // api: HTTP + realtime only · worker: background jobs only · all: both (single-process deployments)
  WORKER_ROLE: z.enum(['all', 'api', 'worker']).default('all'),
  RATE_LIMIT_STORE: z.enum(['mongo', 'memory']).default('mongo'),
  REALTIME_ADAPTER: z.enum(['mongo', 'memory']).default('mongo'),

  // ---- Web Push (VAPID; generate with `npm run vapid`) ----
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:ops@dealmate.local'),

  // ---- Object storage (uploads) ----
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_ENDPOINT: z.string().url().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool(false),
  STORAGE_PUBLIC_BASE_URL: z.string().url().optional(),

  // Local-driver directory. Default: ./uploads, or <os tmpdir>/dealmate-uploads on Vercel (only /tmp is writable there).
  UPLOAD_DIR: z.string().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

// Treat empty values (e.g. `KEY=` copied from .env.example) as unset.
const rawEnv = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''));
const parsed = schema.safeParse(rawEnv);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const env = parsed.data;
const isProd = env.NODE_ENV === 'production';

if (isProd) {
  const missing = ['JWT_ACCESS_SECRET', 'CREDENTIALS_ENCRYPTION_KEY'].filter((k) => !env[k]);
  if (missing.length) {
    console.error(`Missing required production configuration: ${missing.join(', ')}`);
    process.exit(1);
  }
  const refuse = [];
  if (env.ENABLE_SANDBOX_STORE) refuse.push('ENABLE_SANDBOX_STORE cannot be enabled in production');
  // Local storage is tolerated in production only as an explicit, temporary choice: files live on one
  // instance's disk (ephemeral on serverless hosts) and are not shared between instances.
  if (!rawEnv.STORAGE_DRIVER) refuse.push('STORAGE_DRIVER must be set explicitly in production ("s3", or "local" for temporary non-persistent storage)');
  if (env.RATE_LIMIT_STORE !== 'mongo') refuse.push('RATE_LIMIT_STORE must be "mongo" in production');
  if (env.REALTIME_ADAPTER !== 'mongo') refuse.push('REALTIME_ADAPTER must be "mongo" in production');
  if (!env.MONGODB_REQUIRE_REPLICA_SET) refuse.push('MONGODB_REQUIRE_REPLICA_SET cannot be disabled in production');
  if (env.CORS_ORIGINS.split(',').some((o) => !o.trim().startsWith('https://'))) refuse.push('CORS_ORIGINS must be https origins in production');
  if (refuse.length) {
    console.error(`Unsafe production configuration:\n - ${refuse.join('\n - ')}`);
    process.exit(1);
  }
}
if (env.STORAGE_DRIVER === 's3') {
  const missing = ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'STORAGE_PUBLIC_BASE_URL'].filter((k) => !env[k]);
  if (missing.length) {
    console.error(`STORAGE_DRIVER=s3 requires: ${missing.join(', ')}`);
    process.exit(1);
  }
}

env.UPLOAD_DIR ??= process.env.VERCEL ? path.join(os.tmpdir(), 'dealmate-uploads') : 'uploads';
if (isProd && env.STORAGE_DRIVER === 'local') {
  console.warn(
    `[storage] STORAGE_DRIVER=local in production: uploads are written to ${path.resolve(env.UPLOAD_DIR)} and are NOT persistent ` +
      '(lost on redeploy/instance recycle, not shared between instances). Configure STORAGE_DRIVER=s3 for permanent storage.',
  );
}

// Development/test fallbacks are generated per process so nothing secret is ever committed.
if (!env.JWT_ACCESS_SECRET) env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
if (!env.CREDENTIALS_ENCRYPTION_KEY) env.CREDENTIALS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

// Hosting suffixes under which every subdomain is its own site (public suffix list entries).
const SHARED_SUFFIXES = ['vercel.app', 'netlify.app', 'onrender.com', 'herokuapp.com', 'pages.dev', 'workers.dev', 'github.io', 'fly.dev', 'up.railway.app'];
/** Approximate registrable domain ("site") of a URL, enough to tell whether two of our own hosts are same-site. */
export function siteOf(url) {
  const host = new URL(url).hostname.toLowerCase();
  if (/^[\d.]+$/.test(host) || host === 'localhost' || !host.includes('.')) return host;
  const shared = SHARED_SUFFIXES.find((s) => host === s || host.endsWith(`.${s}`));
  const labels = host.split('.');
  const keep = shared ? shared.split('.').length + 1 : labels.at(-2).length <= 3 && labels.at(-1).length === 2 && labels.length > 2 ? 3 : 2;
  return labels.slice(-keep).join('.');
}
const authCookieSameSite =
  env.AUTH_COOKIE_SAMESITE === 'auto' ? (siteOf(env.PUBLIC_APP_URL) === siteOf(env.PUBLIC_API_URL) ? 'strict' : 'none') : env.AUTH_COOKIE_SAMESITE;

export const config = Object.freeze({
  ...env,
  authCookieSameSite,
  isProd,
  isTest: env.NODE_ENV === 'test',
  corsOrigins: env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  shopifyConfigured: Boolean(env.SHOPIFY_API_KEY && env.SHOPIFY_API_SECRET),
});
