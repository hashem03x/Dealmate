import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { idParams, objectId, validate } from '../../middleware/validate.js';
import { asyncHandler, notFound } from '../../utils/errors.js';
import { Notification } from './notification.model.js';

const router = Router();
router.use(requireAuth);

router.get(
  '/',
  validate({
    query: z.object({
      cursor: objectId.optional(),
      limit: z.coerce.number().int().min(1).max(50).default(20),
      unread: z.enum(['true', 'false']).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { cursor, limit, unread } = req.validQuery;
    const filter = { user: req.user._id };
    if (unread === 'true') filter.readAt = null;
    if (cursor) filter._id = { $lt: cursor };
    const items = await Notification.find(filter).sort({ _id: -1 }).limit(limit + 1);
    const unreadCount = await Notification.countDocuments({ user: req.user._id, readAt: null });
    res.json({
      notifications: items.slice(0, limit).map((n) => n.toPublic()),
      nextCursor: items.length > limit ? String(items[limit - 1]._id) : null,
      unreadCount,
    });
  }),
);

router.post(
  '/:id/read',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const n = await Notification.findOneAndUpdate(
      { _id: req.params.id, user: req.user._id },
      { $set: { readAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (!n) throw notFound('Notification');
    res.json({ notification: n.toPublic() });
  }),
);

router.post(
  '/read-all',
  asyncHandler(async (req, res) => {
    await Notification.updateMany({ user: req.user._id, readAt: null }, { $set: { readAt: new Date() } });
    res.status(204).end();
  }),
);

export default router;
