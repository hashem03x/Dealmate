import { config } from '../config/env.js';
import { logger } from '../config/logger.js';
import { fetchAuthoritativeDeal, loadEligibleStore } from '../modules/deals/deals.service.js';
import { GroupPost } from '../modules/groups/groupPost.model.js';
import { classifyOffer, closeGroup, rejectChangedOffer } from '../modules/groups/groups.service.js';
import { refreshIntegrationHealth } from '../modules/integrations/health.service.js';
import { ACTIONABLE_STATUSES, advanceGroup } from '../modules/orders/fulfillment.service.js';
import { expirePrelaunchGroups } from '../modules/prelaunch/prelaunch.service.js';
import { releaseExpiredReservations, warnExpiringReservations } from '../modules/reservations/reservations.service.js';
import { StoreIntegration } from '../modules/stores/storeIntegration.model.js';
import { runExclusive } from './jobLock.js';

/** Expires OPEN groups whose deadline passed without reaching the required quantity. */
export async function expireGroups({ now = new Date() } = {}) {
  const due = await GroupPost.find({ status: 'OPEN', expiresAt: { $lte: now } }).limit(100);
  for (const g of due) {
    await closeGroup(g, 'EXPIRED', {
      reason: 'The group didn’t fill before its deadline.',
      notifyType: 'GROUP_EXPIRED',
      title: 'Group expired',
      body: `${g.product.title} didn’t fill in time. You weren’t charged.`,
    });
  }
  return due.length;
}

/**
 * Re-checks OPEN groups against the store's live offer, so a disabled or repriced offer closes its
 * groups even if nobody tries to join. Temporary problems (network, stock) never close a group.
 */
export async function revalidateOpenGroups({ now = new Date(), limit = 20 } = {}) {
  const staleBefore = new Date(now.getTime() - config.OPEN_GROUP_REVALIDATE_MINUTES * 60_000);
  const due = await GroupPost.find({
    status: 'OPEN',
    $or: [{ 'lifecycle.lastRevalidatedAt': { $lt: staleBefore } }, { 'lifecycle.lastRevalidatedAt': null, createdAt: { $lt: staleBefore } }],
  })
    .sort({ 'lifecycle.lastRevalidatedAt': 1 })
    .limit(limit);
  let closed = 0;
  for (const g of due) {
    try {
      const eligible = await loadEligibleStore(g.store);
      const { offers } = await fetchAuthoritativeDeal(eligible, g.product.externalProductId);
      const found = offers.find((o) => o.offer.externalOfferId === g.offer.externalOfferId);
      if (classifyOffer(g, found) === 'changed') {
        await rejectChangedOffer(g, found);
        closed++;
        continue;
      }
    } catch (err) {
      logger.info({ group: String(g._id), code: err?.code }, 'Open-group revalidation skipped (temporary)');
    }
    await GroupPost.updateOne({ _id: g._id, status: 'OPEN' }, { $set: { 'lifecycle.lastRevalidatedAt': now } });
  }
  return closed;
}

export async function advanceLifecycle({ now = new Date() } = {}) {
  const due = await GroupPost.find({
    status: { $in: ACTIONABLE_STATUSES },
    $or: [{ 'lifecycle.nextAttemptAt': null }, { 'lifecycle.nextAttemptAt': { $lte: now } }],
  })
    .select('_id')
    .limit(50);
  for (const g of due) await advanceGroup(g._id);
  return due.length;
}

async function healthChecks() {
  const list = await StoreIntegration.find({ connectionStatus: 'CONNECTED' }).select('store');
  for (const i of list) await refreshIntegrationHealth(i.store).catch((err) => logger.warn({ err }, 'Health check failed'));
}

/**
 * Every job runs under a cluster-wide lease (MongoDB), so with several instances each job runs on one
 * instance at a time. Per-entity work is additionally idempotent (atomic status flips, group leases).
 */
const JOBS = [
  { name: 'reservations.release', everyMs: 0, run: releaseExpiredReservations },
  { name: 'reservations.warn', everyMs: 0, run: warnExpiringReservations },
  { name: 'groups.expire', everyMs: 0, run: expireGroups },
  { name: 'prelaunch.expire', everyMs: 60_000, run: expirePrelaunchGroups },
  { name: 'groups.revalidate-open', everyMs: 5 * 60_000, run: revalidateOpenGroups },
  { name: 'groups.lifecycle', everyMs: 0, run: advanceLifecycle },
  { name: 'integrations.health', everyMs: () => Math.max(5, Math.floor(config.INTEGRATION_HEALTH_MAX_AGE_MINUTES / 2)) * 60_000, run: healthChecks },
];

export async function runAllJobsOnce() {
  for (const job of JOBS) {
    const minInterval = typeof job.everyMs === 'function' ? job.everyMs() : job.everyMs;
    await runExclusive(job.name, { leaseMs: Math.max(config.JOBS_INTERVAL_MS * 4, 60_000), minIntervalMs: minInterval }, job.run).catch((err) =>
      logger.error({ err, job: job.name }, 'Job failed'),
    );
  }
}

let timer = null;
let running = false;

export function startScheduler() {
  if (!config.JOBS_ENABLED || timer) return;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runAllJobsOnce();
    } finally {
      running = false;
    }
  }, config.JOBS_INTERVAL_MS);
  timer.unref();
  logger.info({ intervalMs: config.JOBS_INTERVAL_MS }, 'Background jobs started');
}

export function stopScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}
