import mongoose from 'mongoose';
import { connectDatabase } from './config/db.js';
import { config } from './config/env.js';
import { logger } from './config/logger.js';
import { registerIntegrations } from './modules/integrations/index.js';
import { validatePaymentConfiguration } from './modules/payments/providers/index.js';
import { Store } from './modules/stores/store.model.js';

/**
 * One-time process initialisation shared by both entry points:
 *   src/server.js – long-running server (local development, VMs/containers)
 *   src/app.js    – default export used by Vercel's serverless runtime
 *
 * The promise is memoised per process, so a warm serverless instance reuses its MongoDB connection
 * across invocations. A failed attempt is forgotten so the next request retries instead of failing forever.
 */
let initialising = null;

export function initialize() {
  initialising ??= run().catch((err) => {
    initialising = null;
    throw err;
  });
  return initialising;
}

async function run() {
  // Already connected (e.g. the test harness connects its own database): reuse that connection.
  if (mongoose.connection.readyState === 0) await connectDatabase();
  registerIntegrations();
  const payments = validatePaymentConfiguration();
  logger.info(payments, 'Payment configuration');

  if (config.isProd) {
    // Sandbox stores can only exist in non-production databases. If one was copied into production,
    // make sure it can never host a group.
    const { modifiedCount } = await Store.updateMany({ platform: 'sandbox', groupBuyingEnabled: true }, { $set: { groupBuyingEnabled: false } });
    if (modifiedCount) logger.warn({ modifiedCount }, 'Sandbox stores found in production were disabled');
  }
}
