import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { validate } from '../../middleware/validate.js';
import { randomToken, sha256 } from '../../utils/crypto.js';
import { asyncHandler, badRequest } from '../../utils/errors.js';
import { assertPublicHttpUrl } from '../../utils/safeFetch.js';
import { normalizeHostname } from '../../utils/url.js';
import { audit } from '../audit/audit.js';
import { Store } from '../stores/store.model.js';
import { StoreIntegration } from '../stores/storeIntegration.model.js';
import { buildInstallUrl, handleCallback, themeEditorUrl } from './shopify/oauth.js';

const router = Router();
const limiter = rateLimit({ windowMs: 15 * 60_000, limit: config.isTest ? 10_000 : 30, standardHeaders: 'draft-8', legacyHeaders: false });

// Lax: the callback is a top-level navigation coming back from Shopify.
const STATE_COOKIE = 'dm_shopify_state';
const stateCookieOptions = () => ({ httpOnly: true, secure: config.isProd, sameSite: 'lax', path: '/api/integrations/shopify', maxAge: 10 * 60_000 });

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const resultPage = (title, body, action) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:36rem;margin:4rem auto;padding:0 1rem;color:#1b2430}h1{font-size:1.4rem}a.btn{display:inline-block;padding:.7rem 1.1rem;border-radius:.5rem;background:#0b6e63;color:#fff;font-weight:600;text-decoration:none}</style></head>
<body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(body)}</p>${
  action ? `<p>${escapeHtml(action.intro)}</p><p><a class="btn" href="${escapeHtml(action.href)}" target="_top" rel="noopener">${escapeHtml(action.label)}</a></p>` : ''
}</body></html>`;

// ---- Shopify app installation (OAuth authorization code grant, expiring offline tokens) ----
router.get(
  '/shopify/install',
  limiter,
  validate({ query: z.object({ shop: z.string().max(100), claim: z.string().min(20).max(100).optional() }).passthrough() }),
  asyncHandler(async (req, res) => {
    const { url, state } = await buildInstallUrl(req.validQuery.shop, { claimToken: req.validQuery.claim });
    res.cookie(STATE_COOKIE, state, stateCookieOptions());
    res.redirect(302, url);
  }),
);

router.get(
  '/shopify/callback',
  limiter,
  asyncHandler(async (req, res) => {
    try {
      const { store, merchantPortal } = await handleCallback(req.query, { cookieState: req.cookies?.[STATE_COOKIE] });
      res.clearCookie(STATE_COOKIE, { ...stateCookieOptions(), maxAge: undefined });
      // Started from the merchant portal: back to the merchant's integration page.
      if (merchantPortal) return res.redirect(302, `${config.PUBLIC_APP_URL}/merchant/integration?store=${store._id}&shopify=connected`);
      res
        .status(200)
        .type('html')
        .send(
          resultPage('DealMate is connected', `${store.name} is connected. Our team will review the store before customers can start group purchases.`, {
            intro:
              'Optional: add the "Buy together on DealMate" button to your product page. The theme editor opens with the DealMate block ready to place; nothing changes on your store until you save, and no theme code is edited. If the editor says the block was not added, add it by hand: in the theme editor open the Product page, select the product information section, choose Add block → Apps → "DealMate group buy", then Save.',
            href: themeEditorUrl(req.query.shop),
            label: 'Add the DealMate button to my theme',
          }),
        );
    } catch (err) {
      logger.warn({ err: err.message }, 'Shopify install failed');
      res.status(err.status ?? 500).type('html').send(resultPage('Installation failed', err.expose ? err.message : 'Something went wrong. Please try again.'));
    }
  }),
);

// ---- WooCommerce plugin connection ----
/**
 * Called by the DealMate for WooCommerce plugin with a one-time connection code that DealMate
 * operations issued for this store. Returns the shared secrets used to sign requests both ways.
 */
router.post(
  '/woocommerce/connect',
  limiter,
  validate({
    body: z.object({
      code: z.string().min(20).max(200),
      site_url: z.string().url().max(300),
      plugin_version: z.string().max(20),
      woocommerce_version: z.string().max(20).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const integration = await StoreIntegration.findOne({
      platform: 'woocommerce',
      connectionCodeHash: sha256(req.body.code),
      connectionCodeExpiresAt: { $gt: new Date() },
    }).select('+connectionCodeHash +connectionCodeExpiresAt');
    if (!integration) throw badRequest('INVALID_CONNECTION_CODE', 'This connection code is invalid or expired. Ask DealMate for a new one.');

    const site = assertPublicHttpUrl(req.body.site_url);
    const store = await Store.findById(integration.store);
    const host = normalizeHostname(site.hostname);
    // Merchant-registered stores have no verified domain yet: the site must be the one the merchant
    // declared. The domain is only claimed once DealMate's signed health check reaches this plugin.
    const declared = store.websiteUrl ? normalizeHostname(new URL(store.websiteUrl).hostname) : null;
    if (!(store.domains.includes(host) || (store.domains.length === 0 && declared === host))) {
      throw badRequest('DOMAIN_MISMATCH', 'This site address doesn’t match the store registered with DealMate.');
    }

    const apiSecret = randomToken(32);
    const webhookSecret = randomToken(32);
    integration.setCredentials({ apiSecret });
    integration.setWebhookSecret({ webhookSecret });
    integration.apiBaseUrl = site.origin + site.pathname.replace(/\/+$/, '');
    integration.externalShopId = site.origin;
    integration.pluginVersion = req.body.plugin_version;
    integration.connectionStatus = 'CONNECTED';
    integration.connectedAt = new Date();
    integration.connectionCodeHash = undefined;
    integration.connectionCodeExpiresAt = undefined;
    await integration.save();
    await audit({ actorType: 'integration', action: 'integration.connected', entityType: 'Store', entityId: store._id, metadata: { platform: 'woocommerce' } });

    // Health/capability checks run once the plugin has stored the secrets (scheduler or admin action).
    res.status(201).json({
      integration_id: String(integration._id),
      api_secret: apiSecret,
      webhook_secret: webhookSecret,
      webhook_url: `${config.PUBLIC_API_URL}/api/webhooks/woocommerce/${integration._id}`,
    });
  }),
);

/** Issues a one-time WooCommerce connection code (called from the admin module). */
export async function issueWooConnectionCode(integration) {
  const code = `dmwc_${randomToken(24)}`;
  await StoreIntegration.updateOne(
    { _id: integration._id },
    { $set: { connectionCodeHash: sha256(code), connectionCodeExpiresAt: new Date(Date.now() + 24 * 3600_000), connectionStatus: 'PENDING' } },
  );
  return code;
}

export default router;
