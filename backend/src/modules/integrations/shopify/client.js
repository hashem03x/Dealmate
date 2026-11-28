import { config } from '../../../config/env.js';
import { logger } from '../../../config/logger.js';
import { acquireLease, releaseLease } from '../../../jobs/jobLock.js';
import { IntegrationNetworkError, safeFetch } from '../../../utils/safeFetch.js';
import { PermanentIntegrationError, TransientIntegrationError } from '../contract.js';

export const SHOP_DOMAIN_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

const refreshes = new Map();

/**
 * Shopify public apps must use expiring offline access tokens (1h access token, 90-day rotating
 * refresh token). Credentials shape stored encrypted on the integration:
 *   { accessToken, accessTokenExpiresAt, refreshToken, refreshTokenExpiresAt, scope }
 */
async function accessToken(integration) {
  const creds = integration.getCredentials();
  if (!creds?.accessToken) throw new PermanentIntegrationError('NOT_CONNECTED', 'Shopify store is not connected');
  const expiresAt = creds.accessTokenExpiresAt ? new Date(creds.accessTokenExpiresAt).getTime() : Infinity;
  if (expiresAt - Date.now() > 5 * 60_000) return creds.accessToken;

  const key = String(integration._id);
  if (!refreshes.has(key)) {
    refreshes.set(
      key,
      refreshAccessToken(integration, creds).finally(() => refreshes.delete(key)),
    );
  }
  return refreshes.get(key);
}

export async function exchangeToken(shop, body) {
  if (!SHOP_DOMAIN_RE.test(shop)) throw new PermanentIntegrationError('INVALID_SHOP', 'Invalid shop domain');
  let res;
  try {
    res = await safeFetch(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ client_id: config.SHOPIFY_API_KEY, client_secret: config.SHOPIFY_API_SECRET, ...body }),
    });
  } catch (err) {
    throw new TransientIntegrationError('NETWORK', err.message);
  }
  if (!res.ok) {
    if (res.status >= 500 || res.status === 429) throw new TransientIntegrationError('TOKEN_EXCHANGE', `Shopify token endpoint ${res.status}`);
    throw new PermanentIntegrationError('TOKEN_EXCHANGE', `Shopify token endpoint ${res.status}`);
  }
  const json = res.json();
  const now = Date.now();
  return {
    accessToken: json.access_token,
    accessTokenExpiresAt: json.expires_in ? new Date(now + json.expires_in * 1000).toISOString() : null,
    refreshToken: json.refresh_token ?? null,
    refreshTokenExpiresAt: json.refresh_token_expires_in ? new Date(now + json.refresh_token_expires_in * 1000).toISOString() : null,
    scope: json.scope ?? '',
  };
}

/**
 * Refresh tokens rotate, so only one API instance may refresh a given store at a time (cluster-wide
 * MongoDB lease). Others wait for the new token to be stored instead of refreshing themselves.
 */
async function refreshAccessToken(integration, creds) {
  if (!creds.refreshToken) throw new PermanentIntegrationError('TOKEN_EXPIRED', 'Shopify access token expired and no refresh token is stored');
  const lockName = `shopify-token:${integration._id}`;
  if (!(await acquireLease(lockName, { leaseMs: 30_000 }))) {
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 250));
      const fresh = await integration.constructor.findById(integration._id).select('+credentialsEnc');
      const c = fresh?.getCredentials();
      if (c?.accessToken && c.accessToken !== creds.accessToken) {
        integration.credentialsEnc = fresh.credentialsEnc;
        return c.accessToken;
      }
    }
    throw new TransientIntegrationError('TOKEN_REFRESH_BUSY', 'Another instance is refreshing the Shopify token');
  }
  try {
    const next = await exchangeToken(integration.externalShopId, { grant_type: 'refresh_token', refresh_token: creds.refreshToken });
    integration.setCredentials({ ...creds, ...next, refreshToken: next.refreshToken ?? creds.refreshToken });
    await integration.constructor.updateOne({ _id: integration._id }, { $set: { credentialsEnc: integration.credentialsEnc } });
    logger.info({ integration: String(integration._id) }, 'Shopify access token refreshed');
    return next.accessToken;
  } finally {
    await releaseLease(lockName);
  }
}

/**
 * Executes an Admin GraphQL request. Throttling and 5xx are transient; GraphQL user errors are
 * returned to the caller.
 */
export async function shopifyGraphql(integration, query, variables = {}, { attempt = 0 } = {}) {
  const shop = integration.externalShopId;
  if (!SHOP_DOMAIN_RE.test(shop ?? '')) throw new PermanentIntegrationError('INVALID_SHOP', 'Invalid shop domain');
  const token = await accessToken(integration);
  let res;
  try {
    res = await safeFetch(`https://${shop}/admin/api/${config.SHOPIFY_API_VERSION}/graphql.json`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-shopify-access-token': token },
      body: JSON.stringify({ query, variables }),
      timeoutMs: 15000,
    });
  } catch (err) {
    if (err instanceof IntegrationNetworkError) throw new TransientIntegrationError('NETWORK', err.message);
    throw err;
  }
  if (res.status === 401 || res.status === 403) throw new PermanentIntegrationError('UNAUTHORIZED', 'Shopify rejected the access token');
  if (res.status === 429 || res.status >= 500) {
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
      return shopifyGraphql(integration, query, variables, { attempt: attempt + 1 });
    }
    throw new TransientIntegrationError('UPSTREAM', `Shopify responded ${res.status}`);
  }
  const json = res.json();
  if (json.errors?.length) {
    const throttled = json.errors.some((e) => e.extensions?.code === 'THROTTLED');
    if (throttled && attempt < 2) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      return shopifyGraphql(integration, query, variables, { attempt: attempt + 1 });
    }
    if (throttled) throw new TransientIntegrationError('THROTTLED', 'Shopify API throttled');
    throw new PermanentIntegrationError('GRAPHQL_ERROR', json.errors.map((e) => e.message).join('; ').slice(0, 300));
  }
  return json.data;
}

export function assertNoUserErrors(payload, field = 'userErrors') {
  const errs = payload?.[field] ?? [];
  if (errs.length) throw new PermanentIntegrationError('USER_ERROR', errs.map((e) => e.message).join('; ').slice(0, 300));
  return payload;
}
