import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import mongoose from 'mongoose';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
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
import orderRoutes from './modules/orders/orders.routes.js';
import { paymentsAvailable } from './modules/payments/providers/index.js';
import userRoutes from './modules/users/users.routes.js';
import { randomToken } from './utils/crypto.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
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
    res.json({ paymentsAvailable: paymentsAvailable(), sandbox: !config.isProd && config.ENABLE_SANDBOX_STORE }),
  );

  app.use('/api/auth', authRoutes);
  app.use('/api/me', userRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/push', pushRoutes);
  app.use('/api/integrations', integrationRoutes);
  app.use('/api/admin', adminRoutes);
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
