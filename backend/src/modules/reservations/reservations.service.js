import { config } from '../../config/env.js';
import { withTransaction } from '../../config/db.js';
import { logger } from '../../config/logger.js';
import { quantitiesByComponent } from '../deals/pricing.js';
import { moveUnits } from '../groups/groupCounters.js';
import { broadcastProgress } from '../groups/groups.service.js';
import { notify } from '../notifications/notifications.service.js';
import { GroupReservation } from './reservation.model.js';

/**
 * Releases expired holds back into the group's open capacity. Each release is an atomic
 * HELD → EXPIRED flip plus a guarded counter move in one transaction, so a hold can never be
 * released twice and never released after it was confirmed.
 */
export async function releaseExpiredReservations({ now = new Date(), limit = 200 } = {}) {
  const expired = await GroupReservation.find({ status: 'HELD', expiresAt: { $lte: now } }).limit(limit);
  let released = 0;
  for (const candidate of expired) {
    try {
      const r = await withTransaction(async (session) => {
        const res = await GroupReservation.findOneAndUpdate(
          { _id: candidate._id, status: 'HELD', expiresAt: { $lte: now } },
          { $set: { status: 'EXPIRED', settledAt: now, purgeAt: new Date(now.getTime() + 7 * 86400_000) } },
          { returnDocument: 'after', session },
        );
        if (!res) return null;
        await moveUnits(res.group, 'release', quantitiesByComponent(res.lines), { session });
        return res;
      });
      if (r) {
        released++;
        await notify(r.user, {
          type: 'RESERVATION_EXPIRED',
          title: 'Your hold expired',
          body: 'The items you picked were released back to the group. You can pick them again if spots are left.',
          link: `/groups/${r.group}`,
          dedupeKey: `reservation-expired:${r._id}`,
        });
        await broadcastProgress(r.group);
      }
    } catch (err) {
      logger.error({ err, reservation: String(candidate._id) }, 'Failed to release reservation');
    }
  }
  return released;
}

/** Warns holders shortly before their hold expires (once per reservation). */
export async function warnExpiringReservations({ now = new Date() } = {}) {
  const soon = new Date(now.getTime() + config.RESERVATION_WARNING_SECONDS * 1000);
  const list = await GroupReservation.find({ status: 'HELD', warnedAt: null, expiresAt: { $gt: now, $lte: soon } }).limit(200);
  for (const r of list) {
    const claimed = await GroupReservation.updateOne({ _id: r._id, warnedAt: null }, { $set: { warnedAt: now } });
    if (!claimed.modifiedCount) continue;
    await notify(r.user, {
      type: 'RESERVATION_EXPIRING',
      title: 'Your hold is about to expire',
      body: 'Confirm your spot in the next couple of minutes or the items go back to the group.',
      link: `/groups/${r.group}`,
      dedupeKey: `reservation-expiring:${r._id}`,
    });
  }
  return list.length;
}
