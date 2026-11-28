import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config/env.js';
import { requireAuth } from '../../middleware/auth.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/errors.js';
import { pushEnabled, removeSubscription, saveSubscription } from './push.js';

const router = Router();

/** Public: whether push is configured and the VAPID public key browsers need to subscribe. */
router.get('/config', (_req, res) => res.json({ enabled: pushEnabled(), publicKey: pushEnabled() ? config.VAPID_PUBLIC_KEY : null }));

const subscription = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
});

router.post(
  '/subscriptions',
  requireAuth,
  writeLimiter,
  validate({ body: subscription }),
  asyncHandler(async (req, res) => {
    await saveSubscription(req.user._id, req.body, req.get('user-agent'));
    res.status(201).json({ ok: true });
  }),
);

router.delete(
  '/subscriptions',
  requireAuth,
  validate({ body: z.object({ endpoint: z.string().url().max(1000) }) }),
  asyncHandler(async (req, res) => {
    await removeSubscription(req.user._id, req.body.endpoint);
    res.status(204).end();
  }),
);

export default router;
