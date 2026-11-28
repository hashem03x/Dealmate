import { config } from '../../config/env.js';
import { getAdapter } from '../integrations/registry.js';
import { MANDATORY_CAPABILITIES } from './storeIntegration.model.js';

/**
 * Evaluates whether a store can run group buying. Each concept is checked independently so operators
 * see exactly what is missing. `groupBuyingEnabled` is an explicit operator switch that is only
 * honoured if every other check passes.
 *
 * @returns {{ ready: boolean, eligible: boolean, checks: Array<{ key: string, ok: boolean, message: string }> }}
 *   ready    – all technical/verification checks pass (the switch may be turned on)
 *   eligible – ready AND groupBuyingEnabled (new groups may be created / joined)
 */
export function evaluateReadiness(store, integration, { now = new Date() } = {}) {
  const checks = [];
  const add = (key, ok, message) => checks.push({ key, ok: Boolean(ok), message });

  add('store.active', store?.status === 'ACTIVE', store?.status === 'SUSPENDED' ? 'Store is suspended' : 'Store is active');
  add('store.verified', store?.verificationStatus === 'VERIFIED', `Verification: ${store?.verificationStatus ?? 'missing'}`);

  const adapter = store ? getAdapter(store.platform) : null;
  add('integration.adapter', Boolean(adapter?.isConfigured()), adapter ? 'Platform adapter configured' : 'No adapter for platform');
  add('integration.present', Boolean(integration), integration ? 'Integration record exists' : 'No integration record');
  add('integration.connected', integration?.connectionStatus === 'CONNECTED', `Connection: ${integration?.connectionStatus ?? 'none'}`);

  const checkedAt = integration?.health?.checkedAt ? new Date(integration.health.checkedAt) : null;
  const fresh = checkedAt && now - checkedAt <= config.INTEGRATION_HEALTH_MAX_AGE_MINUTES * 60_000;
  add(
    'integration.healthy',
    integration?.health?.status === 'HEALTHY' && fresh,
    integration?.health?.status !== 'HEALTHY'
      ? `Health: ${integration?.health?.status ?? 'UNKNOWN'}`
      : fresh
        ? 'Healthy'
        : 'Health check is stale',
  );

  for (const cap of MANDATORY_CAPABILITIES) {
    const c = integration?.capabilities?.get?.(cap) ?? integration?.capabilities?.[cap];
    add(`capability.${cap}`, c?.supported && c?.verifiedAt, c?.supported ? (c?.verifiedAt ? 'Verified' : 'Not verified') : 'Not supported');
  }

  const ready = checks.every((c) => c.ok);
  return { ready, eligible: ready && store?.groupBuyingEnabled === true, checks };
}

export function failedChecks(result) {
  return result.checks.filter((c) => !c.ok).map((c) => c.key);
}
