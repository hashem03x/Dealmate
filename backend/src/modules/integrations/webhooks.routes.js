import express, { Router } from 'express';
import mongoose from 'mongoose';
import { logger } from '../../config/logger.js';
import { randomToken } from '../../utils/crypto.js';
import { asyncHandler } from '../../utils/errors.js';
import { advanceGroup, handleStoreEvent } from '../orders/fulfillment.service.js';
import { applyProviderEvent } from '../payments/payments.service.js';
import { getPaymentProvider } from '../payments/providers/index.js';
import { StoreIntegration } from '../stores/storeIntegration.model.js';
import { handleComplianceEvent } from './compliance.service.js';
import { getAdapter } from './registry.js';
import { consumeNonce } from './usedNonce.model.js';
import { WebhookEvent } from './webhookEvent.model.js';

/**
 * Inbound webhooks. Every request is signature-verified against the raw body before parsing.
 * Idempotency: (source, eventId) is unique; already-processed events are acknowledged without
 * re-processing, failed events are retried when the sender re-delivers them.
 */
const router = Router();
router.use(express.raw({ type: '*/*', limit: '1mb' }));

const headersOf = (req) => Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : v]));

async function recordRejected(source, req, topic) {
  await WebhookEvent.create({ source, eventId: `rejected:${randomToken(12)}`, topic, signatureValid: false, status: 'REJECTED', error: `Invalid signature from ${req.ip}` });
}

/** Claims an event for processing. Returns null when it was already processed. */
async function claimEvent({ source, eventId, topic, store, reference }) {
  try {
    return await WebhookEvent.create({ source, eventId, topic, store, signatureValid: true, status: 'RECEIVED', attempts: 1, reference });
  } catch (err) {
    if (err?.code !== 11000) throw err;
    const existing = await WebhookEvent.findOneAndUpdate(
      { source, eventId, status: { $in: ['FAILED'] } },
      { $set: { status: 'RECEIVED' }, $inc: { attempts: 1 } },
      { returnDocument: 'after' },
    );
    return existing; // null => duplicate of a processed/ignored/in-flight event
  }
}

async function finish(event, status, error) {
  await WebhookEvent.updateOne({ _id: event._id }, { $set: { status, processedAt: new Date(), error: error?.slice(0, 500) } });
}

async function processStoreEvent(source, { integration, evt }) {
  const event = await claimEvent({ source, eventId: evt.eventId, topic: evt.topic, store: integration.store, reference: { externalOrderId: evt.externalOrderId ?? undefined } });
  if (!event) return 200;
  await StoreIntegration.updateOne({ _id: integration._id }, { $set: { lastWebhookAt: new Date() } });
  try {
    let status = 'IGNORED';
    if (evt.type === 'COMPLIANCE') {
      status = await handleComplianceEvent(integration, evt);
    } else {
      status = await handleStoreEvent(integration.store, evt);
    }
    await finish(event, status);
    return 200;
  } catch (err) {
    logger.error({ err, source, eventId: evt.eventId }, 'Webhook processing failed');
    await finish(event, 'FAILED', String(err.message));
    return 500; // ask the sender to retry
  }
}

router.post(
  '/shopify',
  asyncHandler(async (req, res) => {
    const adapter = getAdapter('shopify');
    const headers = headersOf(req);
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    if (!adapter?.verifyWebhook({ rawBody, headers })) {
      await recordRejected('shopify', req, headers['x-shopify-topic']);
      return res.status(401).json({ error: { code: 'INVALID_SIGNATURE', message: 'Invalid signature.' } });
    }
    const evt = adapter.parseWebhook({ rawBody, headers });
    if (!evt.eventId) return res.status(400).json({ error: { code: 'MISSING_EVENT_ID', message: 'Missing event id.' } });
    // Privacy requests name the shop in the signed body too; both must agree before anything is touched.
    if (evt.type === 'COMPLIANCE') {
      const bodyDomain = typeof evt.payload.shop_domain === 'string' ? evt.payload.shop_domain.toLowerCase() : '';
      if (!evt.shopDomain || !bodyDomain || bodyDomain !== evt.shopDomain) {
        return res.status(400).json({ error: { code: 'SHOP_MISMATCH', message: 'Shop identity does not match.' } });
      }
    }
    const integration = await StoreIntegration.findOne({ platform: 'shopify', externalShopId: evt.shopDomain });
    if (!integration) return res.status(200).json({ ok: true }); // unknown shop: acknowledge, nothing to do
    res.status(await processStoreEvent('shopify', { integration, evt })).json({ ok: true });
  }),
);

router.post(
  '/woocommerce/:integrationId',
  asyncHandler(async (req, res) => {
    const headers = headersOf(req);
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    const id = req.params.integrationId;
    const integration = mongoose.isValidObjectId(id)
      ? await StoreIntegration.findOne({ _id: id, platform: 'woocommerce' }).select('+webhookSecretEnc')
      : null;
    const adapter = getAdapter('woocommerce');
    if (!integration || !adapter.verifyWebhook({ rawBody, headers, path: req.originalUrl, integration })) {
      await recordRejected('woocommerce', req, null);
      return res.status(401).json({ error: { code: 'INVALID_SIGNATURE', message: 'Invalid signature.' } });
    }
    // A captured, correctly signed request can't be replayed within its validity window.
    if (!(await consumeNonce(`woo:${integration._id}`, String(headers['x-dealmate-nonce'])))) {
      await recordRejected('woocommerce', req, 'replay');
      return res.status(401).json({ error: { code: 'REPLAYED_REQUEST', message: 'Request already processed.' } });
    }
    const evt = adapter.parseWebhook({ rawBody, headers });
    if (!evt.eventId) return res.status(400).json({ error: { code: 'MISSING_EVENT_ID', message: 'Missing event id.' } });
    res.status(await processStoreEvent('woocommerce', { integration, evt })).json({ ok: true });
  }),
);

router.post(
  '/payments/:provider',
  asyncHandler(async (req, res) => {
    const provider = getPaymentProvider(req.params.provider);
    const headers = headersOf(req);
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    const source = `payment:${req.params.provider}`;
    if (!provider || provider.name === 'none' || !provider.verifyWebhook({ rawBody, headers })) {
      await recordRejected(source.slice(0, 40), req, null);
      return res.status(401).json({ error: { code: 'INVALID_SIGNATURE', message: 'Invalid signature.' } });
    }
    const events = provider.parseWebhook({ rawBody, headers });
    let status = 200;
    const groups = new Set();
    for (const evt of events) {
      const event = await claimEvent({ source, eventId: evt.eventId, topic: evt.type, reference: { providerPaymentId: evt.providerPaymentId } });
      if (!event) continue;
      try {
        const result = await applyProviderEvent(provider.name, evt);
        if (result.groupId) groups.add(result.groupId);
        await finish(event, result.applied ? 'PROCESSED' : 'IGNORED');
      } catch (err) {
        logger.error({ err, eventId: evt.eventId }, 'Payment webhook failed');
        await finish(event, 'FAILED', String(err.message));
        status = 500;
      }
    }
    for (const g of groups) await advanceGroup(g);
    res.status(status).json({ ok: status === 200 });
  }),
);

export default router;
