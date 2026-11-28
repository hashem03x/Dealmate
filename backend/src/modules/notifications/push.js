import mongoose from 'mongoose';
import webpush from 'web-push';
import { config } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/errors.js';
import { User } from '../users/user.model.js';

/**
 * Web Push (VAPID). Browsers subscribe through the PWA service worker; DealMate stores the
 * subscription and sends a minimal notification when an in-app notification is created.
 *
 * Privacy: push payloads travel through the browser vendor's push service, so they carry only a
 * generic message and an in-app link — never prices, addresses, names or order details.
 * The full notification is fetched from the authenticated API when the user opens the app.
 */

const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    endpoint: { type: String, required: true, maxlength: 1000 },
    keys: { p256dh: { type: String, required: true, maxlength: 200 }, auth: { type: String, required: true, maxlength: 100 } },
    userAgent: { type: String, maxlength: 300 },
    lastSuccessAt: Date,
    failures: { type: Number, default: 0 },
  },
  { timestamps: true },
);
schema.index({ endpoint: 1 }, { unique: true });
schema.index({ user: 1 });
export const PushSubscription = mongoose.models.PushSubscription || mongoose.model('PushSubscription', schema);

export const pushEnabled = () => Boolean(config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY);
if (pushEnabled()) webpush.setVapidDetails(config.VAPID_SUBJECT, config.VAPID_PUBLIC_KEY, config.VAPID_PRIVATE_KEY);

/**
 * The server POSTs to the subscription endpoint, so it must be a real browser push service —
 * otherwise a client could make DealMate call arbitrary URLs (SSRF).
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];
export function assertPushEndpoint(endpoint) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new AppError(400, 'INVALID_PUSH_ENDPOINT', 'Unsupported push endpoint.');
  }
  if (url.protocol !== 'https:' || url.port || url.username || !PUSH_HOSTS.some((re) => re.test(url.hostname))) {
    throw new AppError(400, 'INVALID_PUSH_ENDPOINT', 'Unsupported push endpoint.');
  }
}

export async function saveSubscription(userId, sub, userAgent) {
  assertPushEndpoint(sub.endpoint);
  // An endpoint belongs to one browser; re-subscribing on a shared device moves it to the current user.
  await PushSubscription.findOneAndUpdate(
    { endpoint: sub.endpoint },
    { $set: { user: userId, keys: sub.keys, userAgent: userAgent?.slice(0, 300), failures: 0 } },
    { upsert: true },
  );
}

export async function removeSubscription(userId, endpoint) {
  await PushSubscription.deleteOne({ user: userId, endpoint });
}

const GENERIC = {
  ar: { title: 'DealMate', body: 'عندك تحديث جديد على جروباتك أو طلباتك.' },
  en: { title: 'DealMate', body: 'You have a new update on your groups or orders.' },
};

/** Best-effort push to every device of a user. Dead subscriptions (404/410) are removed. */
export async function sendPush(userId, { link, tag }) {
  if (!pushEnabled()) return 0;
  const subs = await PushSubscription.find({ user: userId });
  if (!subs.length) return 0;
  const user = await User.findById(userId).select('locale');
  const text = GENERIC[user?.locale === 'en' ? 'en' : 'ar'];
  const payload = JSON.stringify({ ...text, url: typeof link === 'string' && link.startsWith('/') ? link : '/notifications', tag: tag ?? 'dealmate' });
  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }, payload, { TTL: 24 * 3600, urgency: 'normal' });
      await PushSubscription.updateOne({ _id: s._id }, { $set: { lastSuccessAt: new Date(), failures: 0 } });
      sent++;
    } catch (err) {
      if (err?.statusCode === 404 || err?.statusCode === 410) await PushSubscription.deleteOne({ _id: s._id });
      else {
        await PushSubscription.updateOne({ _id: s._id }, { $inc: { failures: 1 } });
        logger.warn({ status: err?.statusCode }, 'Push delivery failed');
      }
    }
  }
  return sent;
}

/** Test hook: lets tests replace the network call. */
export const __webpush = webpush;
