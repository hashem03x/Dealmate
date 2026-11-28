import http from 'node:http';
import { createApp } from './app.js';
import { initialize } from './bootstrap.js';
import { disconnectDatabase } from './config/db.js';
import { config } from './config/env.js';
import { logger } from './config/logger.js';
import { startScheduler, stopScheduler } from './jobs/scheduler.js';
import { attachRealtime, closeRealtime } from './modules/notifications/realtime.js';

/**
 * Long-running entry point (`npm start` / `npm run dev`): local development and any VM/container host.
 * Vercel does not use this file; it imports the default export of src/app.js instead.
 *
 * Process roles (WORKER_ROLE):
 *   api    – HTTP API + Socket.IO; scale horizontally behind a load balancer
 *   worker – background jobs only (reservation expiry, lifecycle, health checks)
 *   all    – both, for single-process deployments and local development
 * Jobs take cluster-wide leases, so running several workers (or several "all" instances) is safe.
 */
async function main() {
  await initialize();

  let server = null;
  if (config.WORKER_ROLE !== 'worker') {
    const app = createApp();
    server = http.createServer(app);
    await attachRealtime(server);
    server.listen(config.PORT, () => logger.info({ port: config.PORT, env: config.NODE_ENV, role: config.WORKER_ROLE }, 'DealMate API listening'));
  }
  if (config.WORKER_ROLE !== 'api') startScheduler();

  const shutdown = async (signal) => {
    logger.info({ signal }, 'Shutting down');
    stopScheduler();
    closeRealtime();
    const done = async () => {
      await disconnectDatabase();
      process.exit(0);
    };
    if (server) server.close(done);
    else await done();
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start');
  process.exit(1);
});
