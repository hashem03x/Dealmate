import { config } from '../../../config/env.js';
import { noneProvider } from './none.js';

/**
 * Payment provider interface. A provider adapter must implement:
 *
 *   name: string
 *   testOnly?: boolean          true for test doubles — refused outside NODE_ENV=test
 *   capabilities: { authorizeThenCapture: boolean }
 *       true  → shares are authorized first and captured only after the merchant accepts every order
 *       false → shares are captured up front and refunded if the purchase can't complete
 *   isConfigured(): boolean
 *   createPayment({ payment, user, returnUrl }) →
 *       { providerPaymentId, status: 'REQUIRES_ACTION'|'PROCESSING', nextAction?: { type: 'redirect', url } }
 *   capture({ payment, idempotencyKey }) → { status: 'PROCESSING' }      (confirmation arrives by webhook)
 *   cancel({ payment })                   voids an uncaptured authorization / abandons an attempt
 *   refund({ payment, amount, idempotencyKey, reason }) → { providerRefundId, status }
 *   verifyWebhook({ rawBody, headers }): boolean
 *   parseWebhook({ rawBody, headers }) → Array<{
 *       eventId, providerPaymentId, providerTransactionId,
 *       type: 'AUTHORIZATION'|'CAPTURE'|'VOID'|'REFUND'|'FAILURE',
 *       status: 'SUCCEEDED'|'FAILED'|'PENDING', amount, currency, occurredAt, providerRefundId? }>
 *
 * Who receives the money (merchant directly, marketplace split, or another arrangement) is a business
 * decision that has not been made. No real provider is implemented; see docs/DEPLOYMENT.md.
 */
const providers = new Map([[noneProvider.name, noneProvider]]);

function assertAllowed(provider) {
  if (provider.testOnly && !config.isTest) {
    throw new Error(`Payment provider "${provider.name}" is a test double and cannot be used outside tests.`);
  }
}

export function registerPaymentProvider(provider) {
  assertAllowed(provider);
  providers.set(provider.name, provider);
}

export function unregisterPaymentProvider(name) {
  if (name !== 'none') providers.delete(name);
}

let activeOverride = null;
/** Test hook: select the active provider without changing process env. Refused outside tests. */
export function setActivePaymentProvider(name) {
  if (!config.isTest) throw new Error('setActivePaymentProvider is only available in tests');
  activeOverride = name;
}

export function activePaymentProvider() {
  const name = activeOverride ?? config.PAYMENT_PROVIDER;
  const provider = providers.get(name);
  if (!provider) return noneProvider;
  assertAllowed(provider);
  return provider;
}

export function getPaymentProvider(name) {
  return providers.get(name) ?? null;
}

export function paymentsAvailable() {
  const p = activePaymentProvider();
  return p.name !== 'none' && p.isConfigured();
}

/**
 * Startup check: a configured-but-unknown or incomplete provider is a deployment error, so the server
 * refuses to start rather than silently accepting groups it can never charge.
 */
export function validatePaymentConfiguration() {
  const name = config.PAYMENT_PROVIDER;
  if (name === 'none') return { provider: 'none', available: false };
  const provider = providers.get(name);
  if (!provider) throw new Error(`PAYMENT_PROVIDER="${name}" is not an implemented provider.`);
  assertAllowed(provider);
  if (!provider.isConfigured()) throw new Error(`PAYMENT_PROVIDER="${name}" is missing its configuration.`);
  return { provider: name, available: true };
}
