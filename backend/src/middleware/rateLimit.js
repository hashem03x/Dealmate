import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { config } from '../config/env.js';
import { MongoRateLimitStore } from './mongoRateLimitStore.js';

/**
 * Rate limits shared by all API instances (MongoDB store). `RATE_LIMIT_STORE=memory` is only for
 * single-process development; production refuses it (config/env.js).
 * If the store is unreachable the request is allowed (fail open) — an outage of the limiter must not
 * take the whole API down; authentication and business rules still apply.
 */
const make = (name, windowMs, limit, message) =>
  rateLimit({
    windowMs,
    limit: config.isTest ? 10_000 : limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    passOnStoreError: true,
    store: config.RATE_LIMIT_STORE === 'mongo' ? new MongoRateLimitStore({ prefix: name }) : undefined,
    keyGenerator: (req) => (req.user ? `u:${req.user._id}` : ipKeyGenerator(req.ip)),
    handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message } }),
  });

export const globalLimiter = make('global', 60_000, 300, 'Too many requests. Please slow down.');
export const authLimiter = make('auth', 15 * 60_000, 20, 'Too many sign-in attempts. Try again in a few minutes.');
export const resolveLimiter = make('resolve', 60_000, 20, 'Too many link checks. Try again in a minute.');
// Each preview may read one external product page, so it is limited more tightly than link checks.
export const previewLimiter = make('prelaunch-preview', 60_000, 10, 'Too many link checks. Try again in a minute.');
export const writeLimiter =make('write', 60_000, 30, 'Too many actions in a short time. Try again in a minute.');
