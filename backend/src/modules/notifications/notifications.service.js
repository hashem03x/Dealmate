import { logger } from '../../config/logger.js';
import { Notification } from './notification.model.js';
import { sendPush } from './push.js';
import { emitToUser } from './realtime.js';

/**
 * Persists a notification and pushes it in real time. Call after the related transaction commits.
 * Duplicate (user, dedupeKey) pairs are ignored, so retried jobs/webhooks never double-notify.
 */
export async function notify(userId, { type, title, body, link, dedupeKey, params }) {
  try {
    const doc = await Notification.create({ user: userId, type, title, body, link, dedupeKey, params });
    emitToUser(String(userId), 'notification:new', doc.toPublic());
    // Push is best-effort and never blocks or fails the in-app notification.
    sendPush(userId, { link, tag: dedupeKey ?? type }).catch((err) => logger.warn({ err }, 'Push failed'));
    return doc;
  } catch (err) {
    if (err?.code === 11000) return null;
    logger.error({ err, type }, 'Failed to create notification');
    return null;
  }
}

export async function notifyMany(userIds, payload) {
  const unique = [...new Set(userIds.map(String))];
  await Promise.all(
    unique.map((id) => notify(id, payload)),
  );
}
