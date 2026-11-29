import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../../config/env.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler, notFound } from '../../utils/errors.js';
import { normalizeHostname } from '../../utils/url.js';
import { evaluateReadiness } from './readiness.service.js';
import { publicStoreProfile, Store } from './store.model.js';
import { StoreIntegration } from './storeIntegration.model.js';

/**
 * Public store information: the store page and the "Available on DealMate" badge.
 * "Active" is the authoritative eligibility (evaluateReadiness().eligible), so a disconnected,
 * unhealthy, unapproved or suspended store never shows as available. No internal ids, owner,
 * integration or credential data is ever returned.
 */
const router = Router();

async function isEligible(store) {
  const integration = await StoreIntegration.findOne({ store: store._id });
  return evaluateReadiness(store, integration).eligible;
}

router.get(
  '/stores/:slug',
  validate({ params: z.object({ slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{1,80}$/) }) }),
  asyncHandler(async (req, res) => {
    const store = await Store.findOne({ slug: req.params.slug });
    // Only stores DealMate has verified have a public page.
    if (!store || store.verificationStatus !== 'VERIFIED') throw notFound('Store');
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ store: publicStoreProfile(store, { active: await isEligible(store) }) });
  }),
);

const badgeLimiter = rateLimit({ windowMs: 60_000, limit: config.isTest ? 10_000 : 120, standardHeaders: 'draft-8', legacyHeaders: false });
const HOST_RE = /^(?=.{3,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/**
 * Badge status for a storefront, looked up by the domain the badge is shown on. Called from
 * merchants' own sites (Shopify app block script, WooCommerce plugin), so it is CORS-open and
 * credential-free.
 */
router.get(
  '/public/badge',
  badgeLimiter,
  validate({ query: z.object({ shop: z.string().trim().max(300) }) }),
  asyncHandler(async (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cache-Control', 'public, max-age=300');
    let host = req.validQuery.shop.toLowerCase();
    try {
      host = new URL(host.includes('://') ? host : `https://${host}`).hostname;
    } catch {
      return res.json({ active: false });
    }
    host = normalizeHostname(host);
    if (!HOST_RE.test(host)) return res.json({ active: false });
    const store = await Store.findOne({ domains: host });
    if (!store || !(await isEligible(store))) return res.json({ active: false });
    res.json({ active: true, name: store.name, url: `${config.PUBLIC_APP_URL}/stores/${store.slug}` });
  }),
);

export default router;
