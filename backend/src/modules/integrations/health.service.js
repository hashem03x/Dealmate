import { logger } from '../../config/logger.js';
import { normalizeHostname } from '../../utils/url.js';
import { audit } from '../audit/audit.js';
import { Store } from '../stores/store.model.js';
import { MANDATORY_CAPABILITIES, StoreIntegration } from '../stores/storeIntegration.model.js';
import { getAdapter } from './registry.js';

/**
 * A merchant-registered WooCommerce store gets its domain only once DealMate's signed request has
 * reached the plugin on that site (the connection check just passed): that proves the merchant
 * controls the site, so a typed-in URL never claims a domain.
 */
async function claimVerifiedDomain(store, integration) {
  if (store.platform !== 'woocommerce' || store.domains.length > 0 || !integration.externalShopId) return;
  const host = normalizeHostname(new URL(integration.externalShopId).hostname);
  try {
    await Store.updateOne({ _id: store._id, domains: { $size: 0 } }, { $set: { domains: [host] } });
    store.domains = [host];
  } catch (err) {
    if (err?.code === 11000) throw new Error('This site’s domain is already registered with another DealMate store');
    throw err;
  }
}

/**
 * Runs a live connection check and capability probe through the adapter, and records the result.
 */
export async function refreshIntegrationHealth(storeId) {
  const store = await Store.findById(storeId);
  const integration = await StoreIntegration.findOne({ store: storeId }).select('+credentialsEnc +webhookSecretEnc');
  if (!store || !integration) return null;
  const adapter = getAdapter(store.platform);
  const ctx = { store, integration };
  const now = new Date();

  let status = 'UNHEALTHY';
  let latencyMs = null;
  let lastError = null;
  let capabilities = {};
  try {
    if (!adapter?.isConfigured()) throw new Error('Platform adapter is not configured');
    const conn = await adapter.validateConnection(ctx);
    latencyMs = conn.latencyMs ?? null;
    if (!conn.ok) throw new Error(conn.error ?? 'Connection check failed');
    await claimVerifiedDomain(store, integration);
    capabilities = await adapter.probeCapabilities(ctx);
    const missing = MANDATORY_CAPABILITIES.filter((k) => !capabilities[k]?.supported);
    status = missing.length ? 'DEGRADED' : 'HEALTHY';
    if (missing.length) lastError = `Missing capabilities: ${missing.join(', ')}`;
  } catch (err) {
    lastError = String(err.message).slice(0, 300);
    logger.warn({ store: String(storeId), err: lastError }, 'Integration health check failed');
  }

  const capMap = {};
  for (const key of MANDATORY_CAPABILITIES) {
    const c = capabilities[key];
    capMap[key] = { supported: Boolean(c?.supported), verifiedAt: c?.supported ? now : undefined, detail: c?.detail };
  }

  const previous = integration.health?.status;
  integration.health = { status, checkedAt: now, latencyMs, lastError };
  if (status !== 'UNHEALTHY') integration.capabilities = capMap;
  await integration.save();

  // Note: groupBuyingEnabled is not touched here. The readiness service requires a fresh HEALTHY
  // status in real time, so an unhealthy store is blocked immediately and recovers automatically
  // once its integration is healthy again.
  if (previous !== status) {
    await audit({ actorType: 'system', action: 'integration.health', entityType: 'StoreIntegration', entityId: integration._id, from: previous, to: status });
  }
  return integration;
}
