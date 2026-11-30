import { Router } from 'express';
import { z } from 'zod';
import { customersOnly, optionalAuth, requireAuth, requireVerifiedEmail } from '../../middleware/auth.js';
import { previewLimiter, writeLimiter } from '../../middleware/rateLimit.js';
import { idParams, validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../utils/errors.js';
import { readIdempotencyKey, runIdempotent } from '../../utils/idempotency.js';
import { REPORT_REASONS } from './prelaunch.models.js';
import * as prelaunch from './prelaunch.service.js';

/**
 * Pre-Launch Groups (customer API). Nothing here accepts, stores or forwards payment data, an
 * address or an order: these endpoints only record interest.
 */
const router = Router();

const lines = z
  .array(
    z.object({
      options: z.record(z.string().min(1).max(30), z.string().min(1).max(40)).default({}),
      quantity: z.number().int().min(1).max(1000),
    }),
  )
  .min(1, 'Choose at least one item.')
  .max(10);

const productInput = z.object({
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(1000).optional(),
  imageUrl: z.string().trim().max(1000).optional(),
  // Minor units (e.g. piastres). Informational only — clearly labelled unverified.
  expectedPrice: z.object({ amount: z.number().int().min(1).max(10_000_000_000), currency: z.string().regex(/^[A-Za-z]{3}$/) }).optional(),
  options: z
    .array(z.object({ name: z.string().trim().min(1).max(30), values: z.array(z.string().trim().min(1).max(40)).min(1).max(30) }))
    .max(3)
    .optional(),
  notes: z.string().trim().max(500).optional(),
});

router.post(
  '/prelaunch/preview',
  requireAuth,
  previewLimiter,
  validate({ body: z.object({ url: z.string().trim().min(4, 'Paste a product link.').max(2048) }) }),
  asyncHandler(async (req, res) => res.json(await prelaunch.previewPrelaunch(req.body.url))),
);

router.get(
  '/prelaunch/groups',
  validate({
    query: z.object({
      search: z.string().trim().max(60).optional(),
      store: z.string().trim().toLowerCase().max(253).regex(/^[a-z0-9.-]+$/).optional(),
      cursor: z.string().max(200).optional(),
      limit: z.coerce.number().int().min(1).max(30).default(12),
    }),
  }),
  asyncHandler(async (req, res) => res.json(await prelaunch.listPrelaunchFeed(req.validQuery))),
);

router.get(
  '/prelaunch/groups/:id',
  optionalAuth,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => res.json(await prelaunch.getPrelaunchDetail(req.params.id, req.user))),
);

router.post(
  '/prelaunch/groups',
  requireAuth,
  customersOnly,
  requireVerifiedEmail,
  writeLimiter,
  validate({
    body: z.object({
      url: z.string().trim().min(4).max(2048),
      product: productInput.optional(),
      targetQuantity: z.number().int().min(2).max(10_000),
      durationDays: z.number().int().min(1).max(90),
      lines,
      note: z.string().trim().max(300).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const key = readIdempotencyKey(req);
    const result = await runIdempotent({ scope: 'prelaunch.create', key, userId: req.user._id, payload: req.body }, async () => ({
      status: 201,
      body: await prelaunch.createPrelaunchGroup(req.user, req.body),
    }));
    res.status(result.status).json(result.body);
  }),
);

router.post(
  '/prelaunch/groups/:id/join',
  requireAuth,
  customersOnly,
  requireVerifiedEmail,
  writeLimiter,
  validate({ params: idParams, body: z.object({ lines, note: z.string().trim().max(300).optional() }) }),
  asyncHandler(async (req, res) => {
    const key = readIdempotencyKey(req);
    const result = await runIdempotent({ scope: 'prelaunch.join', key, userId: req.user._id, payload: { group: req.params.id, ...req.body } }, async () => ({
      status: 200,
      body: await prelaunch.joinPrelaunchGroup(req.user, req.params.id, req.body),
    }));
    res.status(result.status).json(result.body);
  }),
);

router.post(
  '/prelaunch/groups/:id/leave',
  requireAuth,
  writeLimiter,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => res.json(await prelaunch.leavePrelaunchGroup(req.user, req.params.id))),
);

router.post(
  '/prelaunch/groups/:id/cancel',
  requireAuth,
  writeLimiter,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => res.json(await prelaunch.cancelPrelaunchByCreator(req.user, req.params.id))),
);

router.post(
  '/prelaunch/groups/:id/final-offer',
  requireAuth,
  customersOnly,
  writeLimiter,
  validate({
    params: idParams,
    body: z.discriminatedUnion('decision', [
      z.object({ decision: z.literal('ACCEPT'), acceptTerms: z.literal(true, { error: 'Confirm that you reviewed the final price and terms.' }) }),
      z.object({ decision: z.literal('DECLINE') }),
    ]),
  }),
  asyncHandler(async (req, res) => res.json(await prelaunch.decideFinalOffer(req.user, req.params.id, req.body))),
);

router.post(
  '/prelaunch/groups/:id/report',
  requireAuth,
  writeLimiter,
  validate({ params: idParams, body: z.object({ reason: z.enum(REPORT_REASONS), details: z.string().trim().max(300).optional() }) }),
  asyncHandler(async (req, res) => res.status(201).json(await prelaunch.reportPrelaunch(req.user, req.params.id, req.body))),
);

router.get(
  '/me/prelaunch-groups',
  requireAuth,
  validate({ query: z.object({ state: z.enum(['active', 'ended']).default('active') }) }),
  asyncHandler(async (req, res) => res.json({ groups: await prelaunch.listMyPrelaunchGroups(req.user, req.validQuery) })),
);

export default router;
