import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import mongoose from 'mongoose';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { initialize } from './bootstrap.js';
import { config } from './config/env.js';
import { logger } from './config/logger.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { globalLimiter } from './middleware/rateLimit.js';
import adminRoutes from './modules/admin/admin.routes.js';
import authRoutes from './modules/auth/auth.routes.js';
import groupRoutes from './modules/groups/groups.routes.js';
import { registerIntegrations } from './modules/integrations/index.js';
import integrationRoutes from './modules/integrations/integrations.routes.js';
import webhookRoutes from './modules/integrations/webhooks.routes.js';
import notificationRoutes from './modules/notifications/notifications.routes.js';
import pushRoutes from './modules/notifications/push.routes.js';
import { attachRealtimeLazily } from './modules/notifications/realtime.js';
import merchantRoutes from './modules/merchant/merchant.routes.js';
import orderRoutes from './modules/orders/orders.routes.js';
import { paymentsAvailable } from './modules/payments/providers/index.js';
import prelaunchAdminRoutes from './modules/prelaunch/prelaunch.admin.routes.js';
import prelaunchRoutes from './modules/prelaunch/prelaunch.routes.js';
import publicStoreRoutes from './modules/stores/public.routes.js';
import userRoutes from './modules/users/users.routes.js';
import { randomToken } from './utils/crypto.js';
import { unavailable } from './utils/errors.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Builds the Express application (no side effects beyond the app itself).
 * @param {object} [options]
 * @param {() => Promise<void>} [options.ready] awaited before a request reaches the API, after CORS
 *   (so failures still carry CORS headers). Used by the serverless entry point, where initialisation
 *   happens lazily on the first request instead of before `listen()`.
 */
export function createApp({ ready } = {}) {
  registerIntegrations();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.headers['x-request-id']?.toString().slice(0, 64) || randomToken(9),
      autoLogging: { ignore: (req) => req.url === '/api/health' },
    }),
  );
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cors({ origin: config.corsOrigins, credentials: true }));

  if (ready) {
    app.use(async (req, _res, next) => {
      if (req.path === '/api/health') return next(); // liveness does not depend on the database
      try {
        await ready();
        next();
      } catch (err) {
        (req.log ?? logger).error({ err }, 'Initialisation failed');
        next(unavailable('SERVICE_UNAVAILABLE', 'DealMate is starting up or temporarily unavailable. Please try again shortly.'));
      }
    });
  }

  // Webhooks need the raw body for signature verification, so they're mounted before JSON parsing.
  app.use('/api/webhooks', webhookRoutes);

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use('/api', globalLimiter);

  // Liveness (process up) and readiness (database reachable) for load balancers / orchestrators.
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.get('/api/health/ready', async (_req, res) => {
    try {
      await mongoose.connection.db.admin().command({ ping: 1 });
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });
  app.get('/api/config', (_req, res) =>
    res.json({ paymentsAvailable: paymentsAvailable(), sandbox: !config.isProd && config.ENABLE_SANDBOX_STORE, prelaunchEnabled: config.PRELAUNCH_ENABLED }),
  );

  app.use('/api/auth', authRoutes);
  app.use('/api/me', userRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/push', pushRoutes);
  app.use('/api/integrations', integrationRoutes);
  app.use('/api/admin/prelaunch', prelaunchAdminRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/merchant', merchantRoutes);
  app.use('/api', publicStoreRoutes);
  app.use('/api', prelaunchRoutes);
  app.use('/api', groupRoutes);
  app.use('/api', orderRoutes);

  const staticOpts = { maxAge: '7d', fallthrough: false, index: false, dotfiles: 'deny' };
  // `fallthrough: false` reports a missing file as an unexposed 404 error; answer it as a plain 404
  // instead of letting the generic handler turn it into a 500.
  const staticNotFound = (err, req, res, next) => (err?.status === 404 ? notFoundHandler(req, res) : next(err));
  // Local-driver uploads (development, or a temporary non-persistent production setup). Avatars are
  // public images, so allow them to be embedded by the web app even when it is served from another site.
  if (config.STORAGE_DRIVER === 'local') {
    app.use(
      '/uploads',
      express.static(path.resolve(config.UPLOAD_DIR), {
        ...staticOpts,
        setHeaders: (res) => res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin'),
      }),
      staticNotFound,
    );
  }
  if (!config.isProd) app.use('/sandbox-assets', express.static(path.resolve(here, '../sandbox-assets'), staticOpts), staticNotFound);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

/**
 * Vercel entry point. Vercel's zero-config Express support selects this file (it is the module at a
 * recognised path that imports `express`) and requires a default export that is a function or server.
 *
 * On Vercel the default export is an http.Server with Socket.IO attached: Vercel Functions serve
 * WebSocket upgrades only when the server itself is the default export. MongoDB connects lazily on the
 * first request/handshake and is reused by warm instances. Vercel calls listen(); this module never does.
 * No background scheduler runs here.
 *
 * Elsewhere (tests, src/server.js) the default export is a plain request handler and nothing is created
 * at import time, so long-running hosts keep a single Socket.IO gateway (attached by src/server.js).
 */
export function createServerlessServer() {
  let app;
  const server = http.createServer((req, res) => {
    app ??= createApp({ ready });
    app(req, res);
  });
  // Gates both socket handshakes and HTTP requests: DB connection + cross-instance realtime adapter.
  const ready = attachRealtimeLazily(server, initialize);
  return server;
}

let serverlessApp;
function requestHandler(req, res) {
  serverlessApp ??= createApp({ ready: initialize });
  return serverlessApp(req, res);
}

export default process.env.VERCEL ? createServerlessServer() : requestHandler;
