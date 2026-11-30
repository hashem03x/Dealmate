import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config/env.js';
import { optionalAuth, customersOnly, requireAuth, requireVerifiedEmail } from '../../middleware/auth.js';
import { resolveLimiter, writeLimiter } from '../../middleware/rateLimit.js';
import { idParams, objectId, validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/errors.js';
import { readIdempotencyKey, runIdempotent } from '../../utils/idempotency.js';
import { resolveDealUrl } from '../deals/deals.service.js';
import * as groups from './groups.service.js';

const router = Router();

const selection = z
  .array(
    z.object({
      componentKey: z.string().min(1).max(100),
      variantId: z.string().min(1).max(200),
      quantity: z.number().int().min(1).max(100),
    }),
  )
  .min(1, 'Choose at least one item.')
  .max(20);

// ---- Deal resolution (step 1 of create) ----
router.post(
  '/deals/resolve',
  requireAuth,
  resolveLimiter,
  validate({ body: z.object({ url: z.string().trim().min(4, 'Paste a product link.').max(2048) }) }),
  asyncHandler(async (req, res) => {
    let result;
    try {
      result = await resolveDealUrl(req.body.url, { findActiveGroup: groups.findActiveGroupSummary });
    } catch (err) {
      // Not a DealMate partner (yet): the customer can still start a Pre-Launch Group (interest only).
      if (err?.code === 'STORE_NOT_SUPPORTED') err.details = { ...err.details, prelaunch: config.PRELAUNCH_ENABLED };
      throw err;
    }
    res.json({
      ...result,
      limits: { minDurationHours: config.GROUP_MIN_DURATION_HOURS, maxDurationHours: config.GROUP_MAX_DURATION_HOURS },
    });
  }),
);

// ---- Feed ----
router.get(
  '/groups',
  validate({
    query: z.object({
      search: z.string().trim().max(60).optional(),
      category: z.string().trim().max(80).optional(),
      store: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{1,80}$/).optional(),
      status: z.enum(['open', 'filled', 'ended']).default('open'),
      cursor: z.string().max(200).optional(),
      limit: z.coerce.number().int().min(1).max(30).default(12),
    }),
  }),
  asyncHandler(async (req, res) => res.json(await groups.listFeed(req.validQuery))),
);

router.get(
  '/groups/categories',
  asyncHandler(async (_req, res) => res.json({ categories: await groups.listCategories() })),
);

router.get(
  '/groups/:id',
  optionalAuth,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => res.json(await groups.getGroupDetail(req.params.id, req.user))),
);

// ---- Create ----
router.post(
  '/groups',
  requireAuth,
  customersOnly,
  requireVerifiedEmail,
  writeLimiter,
  validate({
    body: z.object({
      url: z.string().trim().min(4).max(2048),
      externalOfferId: z.string().min(1).max(200),
      offerFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      selection,
      durationHours: z.number().int().min(1).max(24 * 31),
      shippingAddressId: objectId,
    }),
  }),
  asyncHandler(async (req, res) => {
    const key = readIdempotencyKey(req);
    const result = await runIdempotent({ scope: 'group.create', key, userId: req.user._id, payload: req.body }, async () => ({
      status: 201,
      body: await groups.createGroup(req.user, req.body),
    }));
    res.status(result.status).json(result.body);
  }),
);

// ---- Join: hold units ----
router.post(
  '/groups/:id/reservations',
  requireAuth,
  customersOnly,
  requireVerifiedEmail,
  writeLimiter,
  validate({ params: idParams, body: z.object({ selection }) }),
  asyncHandler(async (req, res) => {
    const key = readIdempotencyKey(req);
    const result = await runIdempotent(
      { scope: 'group.hold', key, userId: req.user._id, payload: { group: req.params.id, ...req.body } },
      async () => ({ status: 201, body: { reservation: await groups.holdUnits(req.user, req.params.id, req.body.selection) } }),
    );
    res.status(result.status).json(result.body);
  }),
);

// ---- Join: confirm ----
router.post(
  '/reservations/:id/confirm',
  requireAuth,
  customersOnly,
  requireVerifiedEmail,
  writeLimiter,
  validate({
    params: idParams,
    body: z.object({
      shippingAddressId: objectId,
      acceptTerms: z.literal(true, { error: 'Confirm that your details can be shared with the store.' }),
    }),
  }),
  asyncHandler(async (req, res) => {
    const key = readIdempotencyKey(req);
    const result = await runIdempotent(
      { scope: 'reservation.confirm', key, userId: req.user._id, payload: { reservation: req.params.id, ...req.body } },
      async () => ({ status: 200, body: await groups.confirmReservation(req.user, req.params.id, req.body) }),
    );
    res.status(result.status).json(result.body);
  }),
);

router.delete(
  '/reservations/:id',
  requireAuth,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    await groups.releaseReservation(req.user, req.params.id);
    res.status(204).end();
  }),
);

router.post(
  '/groups/:id/leave',
  requireAuth,
  writeLimiter,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    await groups.leaveGroup(req.user, req.params.id);
    res.json(await groups.getGroupDetail(req.params.id, req.user));
  }),
);

router.post(
  '/groups/:id/cancel',
  requireAuth,
  writeLimiter,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => res.json(await groups.cancelGroupByCreator(req.user, req.params.id))),
);

// ---- Mine ----
router.get(
  '/me/groups',
  requireAuth,
  validate({
    query: z.object({ role: z.enum(['all', 'created', 'joined']).default('all'), state: z.enum(['active', 'ended']).default('active') }),
  }),
  asyncHandler(async (req, res) => res.json({ groups: await groups.listMyGroups(req.user, req.validQuery) })),
);

export default router;
