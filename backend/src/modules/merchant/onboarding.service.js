import { config } from '../../config/env.js';
import { evaluateReadiness } from '../stores/readiness.service.js';

/**
 * Merchant onboarding checklist and store status, derived on every request from the authoritative
 * records (Store, StoreIntegration) and the readiness service. Nothing here is stored or settable by
 * the merchant: eligibility is exactly `evaluateReadiness().eligible`.
 */

const CAPABILITY_GROUPS = {
  catalog: ['productRead', 'variantRead'],
  pricingInventory: ['inventoryRead', 'bundlePricingValidation', 'memberPriceAllocation', 'inventoryReservation'],
  groupBuying: ['multiCustomerOrderCreation', 'multiAddressFulfillment', 'shipmentTracking', 'cancellation', 'refunds'],
};

const cap = (integration, key) => integration?.capabilities?.get?.(key) ?? integration?.capabilities?.[key] ?? null;
const capsOk = (integration, keys) => keys.every((k) => cap(integration, k)?.supported && cap(integration, k)?.verifiedAt);
const capsMissing = (integration, keys) => keys.filter((k) => !(cap(integration, k)?.supported && cap(integration, k)?.verifiedAt));

/**
 * NOT_CONNECTED · CONNECTION_PENDING · CONNECTED · VERIFICATION_REQUIRED · CONNECTION_ERROR · DISCONNECTED
 * @param {object} integration  loaded with +connectionCodeExpiresAt when available
 */
export function connectionState(store, integration, { now = new Date() } = {}) {
  if (!integration) return 'NOT_CONNECTED';
  const s = integration.connectionStatus;
  if (s === 'DISCONNECTED' || s === 'REVOKED') return 'DISCONNECTED';
  if (s !== 'CONNECTED') {
    const codeLive = integration.connectionCodeExpiresAt && new Date(integration.connectionCodeExpiresAt) > now;
    return codeLive ? 'CONNECTION_PENDING' : 'NOT_CONNECTED';
  }
  const health = integration.health?.status ?? 'UNKNOWN';
  if (health === 'UNHEALTHY' || health === 'DEGRADED') return 'CONNECTION_ERROR';
  // Connected but DealMate hasn't confirmed it yet (no successful check, or the site isn't proven).
  if (health !== 'HEALTHY' || !store.domains?.length) return 'VERIFICATION_REQUIRED';
  return 'CONNECTED';
}

/**
 * @returns {{ status: string, eligible: boolean, ready: boolean, remaining: number, connection: string,
 *   items: Array<{ key: string, status: 'COMPLETED'|'PENDING'|'FAILED'|'ACTION_REQUIRED', detail: string|null, action: string|null, checkedAt: Date|null }> }}
 */
export function onboardingChecklist(store, integration, { now = new Date() } = {}) {
  const readiness = evaluateReadiness(store, integration, { now });
  const connection = connectionState(store, integration, { now });
  const connected = integration?.connectionStatus === 'CONNECTED';
  const checkedAt = integration?.health?.checkedAt ?? null;
  const healthStatus = integration?.health?.status ?? 'UNKNOWN';
  const checked = Boolean(checkedAt);
  const items = [];
  const add = (key, status, { detail = null, action = null, at = null } = {}) => items.push({ key, status, detail, action, checkedAt: at });
  // Steps that can only be evaluated once the store is connected and a check has run.
  const afterCheck = (ok) => (!connected ? 'PENDING' : !checked ? 'ACTION_REQUIRED' : ok ? 'COMPLETED' : 'FAILED');

  add('account', 'COMPLETED');

  const detailsDone = Boolean(store.name && store.websiteUrl && store.country);
  add('storeDetails', detailsDone ? 'COMPLETED' : 'ACTION_REQUIRED', { action: detailsDone ? null : 'EDIT_STORE' });

  add('platformConnected', connected ? 'COMPLETED' : connection === 'CONNECTION_PENDING' ? 'PENDING' : 'ACTION_REQUIRED', {
    detail: connection,
    action: connected ? null : connection === 'DISCONNECTED' ? 'RECONNECT' : 'CONNECT',
  });

  // Ownership: Shopify proves it through OAuth (store domains come from Shopify); WooCommerce through
  // DealMate's signed call reaching the plugin on the declared site (domains are set at that point).
  const ownershipOk = connected && store.domains?.length > 0 && (store.platform !== 'woocommerce' || healthStatus !== 'UNHEALTHY');
  add('ownershipVerified', ownershipOk ? 'COMPLETED' : !connected ? 'PENDING' : checked ? 'FAILED' : 'ACTION_REQUIRED', {
    action: ownershipOk ? null : connected ? 'RUN_CHECK' : 'CONNECT',
    at: checkedAt,
  });

  const credentialsOk = connected && checked && healthStatus !== 'UNHEALTHY';
  add('credentialsValidated', afterCheck(credentialsOk), {
    detail: healthStatus === 'UNHEALTHY' ? (integration?.health?.lastError ?? null) : null,
    action: credentialsOk ? null : connected ? 'RUN_CHECK' : 'CONNECT',
    at: checkedAt,
  });

  let scopesOk = connected;
  let scopesDetail = null;
  if (store.platform === 'shopify') {
    const required = config.SHOPIFY_SCOPES.split(',').map((s) => s.trim()).filter(Boolean);
    const missing = required.filter((s) => !(integration?.scopes ?? []).includes(s));
    scopesOk = connected && missing.length === 0;
    scopesDetail = missing.length && connected ? `Missing: ${missing.join(', ')}` : null;
  }
  add('permissionsGranted', !connected ? 'PENDING' : scopesOk ? 'COMPLETED' : 'FAILED', { detail: scopesDetail, action: scopesOk ? null : connected ? 'RECONNECT' : 'CONNECT' });

  const webhooksOk = capsOk(integration, ['orderStatusWebhooks']);
  add('webhooksConfigured', afterCheck(webhooksOk), {
    detail: webhooksOk ? null : (cap(integration, 'orderStatusWebhooks')?.detail ?? null),
    action: webhooksOk ? null : connected ? 'RUN_CHECK' : 'CONNECT',
    at: checkedAt,
  });

  const healthCheck = readiness.checks.find((c) => c.key === 'integration.healthy');
  add('healthCheck', afterCheck(Boolean(healthCheck?.ok)), {
    detail: healthCheck?.ok ? null : (healthCheck?.message ?? null),
    action: healthCheck?.ok ? null : connected ? 'RUN_CHECK' : 'CONNECT',
    at: checkedAt,
  });

  for (const [key, caps] of [
    ['catalogAccess', CAPABILITY_GROUPS.catalog],
    ['pricingInventorySync', CAPABILITY_GROUPS.pricingInventory],
    ['groupBuyingCapabilities', CAPABILITY_GROUPS.groupBuying],
  ]) {
    const ok = capsOk(integration, caps);
    add(key, afterCheck(ok), { detail: ok || !checked ? null : `Not available: ${capsMissing(integration, caps).join(', ')}`, action: ok ? null : connected ? 'RUN_CHECK' : 'CONNECT', at: checkedAt });
  }

  // DealMate review: verification + not suspended + group buying switched on by operations.
  const approved = store.verificationStatus === 'VERIFIED' && store.status === 'ACTIVE' && store.groupBuyingEnabled === true;
  add('dealmateApproval', approved ? 'COMPLETED' : store.status === 'SUSPENDED' || store.verificationStatus === 'REJECTED' ? 'FAILED' : 'PENDING', {
    detail: store.status === 'SUSPENDED' ? 'SUSPENDED' : store.verificationStatus === 'REJECTED' ? 'REJECTED' : approved ? null : store.verificationStatus === 'VERIFIED' ? 'AWAITING_ACTIVATION' : 'IN_REVIEW',
  });

  const remaining = items.filter((i) => i.status !== 'COMPLETED').length;
  const status = store.status === 'SUSPENDED' ? 'SUSPENDED' : readiness.eligible ? 'ACTIVE' : readiness.ready ? 'AWAITING_ACTIVATION' : 'NOT_READY';
  return { status, eligible: readiness.eligible, ready: readiness.ready, remaining, connection, items };
}
