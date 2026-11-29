import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hmacHex } from '../src/utils/crypto.js';

// Shopify's network side (token exchange + Admin GraphQL) is mocked; everything else — install link,
// claim, state cookie, HMAC verification, store linking, health/readiness — runs for real.
const shopApi = { primaryHost: 'www.hala-shop.example' };
vi.mock('../src/modules/integrations/shopify/client.js', async (orig) => {
  const real = await orig();
  return {
    ...real,
    exchangeToken: vi.fn(async () => ({ accessToken: 'shpat_test', accessTokenExpiresAt: null, refreshToken: null, scope: process.env.SHOPIFY_SCOPES ?? 'read_products,read_inventory,read_discounts,read_metaobjects,write_metaobject_definitions,write_draft_orders,read_orders,write_orders,write_payment_terms,read_fulfillments' })),
    shopifyGraphql: vi.fn(async (integration, query) => {
      if (query.includes('primaryDomain')) return { shop: { name: 'Hala Shop', myshopifyDomain: integration.externalShopId, currencyCode: 'EGP', primaryDomain: { host: shopApi.primaryHost } } };
      if (query.includes('metaobjectDefinitionCreate')) return { metaobjectDefinitionCreate: { userErrors: [] } };
      if (query.includes('webhookSubscriptionCreate')) return { webhookSubscriptionCreate: { userErrors: [] } };
      if (query.includes('currentAppInstallation'))
        return {
          currentAppInstallation: { accessScopes: 'read_products,read_inventory,read_discounts,read_metaobjects,write_metaobject_definitions,write_draft_orders,read_orders,write_orders,write_payment_terms,read_fulfillments'.split(',').map((handle) => ({ handle })) },
          metaobjectDefinitionByType: { id: 'gid://shopify/MetaobjectDefinition/1' },
          paymentTermsTemplates: [{ id: 'gid://shopify/PaymentTermsTemplate/1' }],
          webhookSubscriptions: { nodes: ['ORDERS_UPDATED', 'ORDERS_CANCELLED', 'FULFILLMENTS_CREATE', 'FULFILLMENTS_UPDATE', 'APP_UNINSTALLED'].map((topic) => ({ topic })) },
        };
      if (query.includes('webhookSubscriptions')) return { webhookSubscriptions: { nodes: [] } };
      if (query.includes('myshopifyDomain')) return { shop: { name: 'Hala Shop', myshopifyDomain: integration.externalShopId, currencyCode: 'EGP' } };
      throw new Error(`unmocked Shopify query: ${query.slice(0, 60)}`);
    }),
  };
});

const { api, useTestDatabase } = await import('./helpers.js');
const { Store } = await import('../src/modules/stores/store.model.js');
const { StoreIntegration } = await import('../src/modules/stores/storeIntegration.model.js');

useTestDatabase();

let n = 0;
async function merchant(websiteUrl = 'https://www.hala-shop.example') {
  n += 1;
  const res = await api()
    .post('/api/merchant/register')
    .send({ displayName: 'Hala Owner', email: `owner${n}@hala.example`, phone: '+20 100 000 0000', password: 'strong-pass-123', storeName: 'Hala Shop', platform: 'shopify', websiteUrl, country: 'EG', acceptTerms: true });
  expect(res.status).toBe(201);
  const auth = { Authorization: `Bearer ${res.body.accessToken}` };
  const store = (await api().get('/api/merchant/stores').set(auth)).body.stores[0];
  return { auth, store, userId: res.body.user.id };
}

/** Walks the browser through install → Shopify → callback, signing the callback like Shopify does. */
async function runInstall(installUrl) {
  const u = new URL(installUrl);
  const install = await api().get(`${u.pathname}${u.search}`);
  if (install.status !== 302) return install;
  const shopRedirect = new URL(install.headers.location);
  const state = shopRedirect.searchParams.get('state');
  const cookie = install.headers['set-cookie'].find((c) => c.startsWith('dm_shopify_state=')).split(';')[0];
  const q = { code: 'auth-code', shop: u.searchParams.get('shop'), state, timestamp: String(Math.floor(Date.now() / 1000)) };
  const msg = Object.keys(q).sort().map((k) => `${k}=${q[k]}`).join('&');
  return api().get('/api/integrations/shopify/callback').set('Cookie', cookie).query({ ...q, hmac: hmacHex(process.env.SHOPIFY_API_SECRET, msg) });
}

describe('Shopify connection from the merchant portal', () => {
  beforeEach(() => {
    shopApi.primaryHost = 'www.hala-shop.example';
  });

  it('verified OAuth links the shop to the merchant; domains come from Shopify, not the form', async () => {
    const { auth, store, userId } = await merchant();
    const link = await api().post(`/api/merchant/stores/${store.id}/shopify/install`).set(auth).send({ shop: 'Hala-Shop.myshopify.com' });
    expect(link.status).toBe(200);
    expect(link.body.url).toMatch(/\/api\/integrations\/shopify\/install\?shop=hala-shop\.myshopify\.com&claim=/);

    const cb = await runInstall(link.body.url);
    expect(cb.status).toBe(302);
    expect(cb.headers.location).toBe(`http://localhost:5173/merchant/integration?store=${store.id}&shopify=connected`);
    const s = await Store.findById(store.id);
    expect(String(s.owner)).toBe(userId);
    expect(s.domains.sort()).toEqual(['hala-shop.example', 'hala-shop.myshopify.com']);
    const integ = await StoreIntegration.findOne({ store: store.id });
    expect(integ).toMatchObject({ connectionStatus: 'CONNECTED', externalShopId: 'hala-shop.myshopify.com' });

    const view = (await api().get(`/api/merchant/stores/${store.id}`).set(auth)).body.store;
    expect(view.onboarding.connection).toBe('CONNECTED');
    for (const key of ['platformConnected', 'ownershipVerified', 'credentialsValidated', 'permissionsGranted', 'webhooksConfigured', 'healthCheck', 'catalogAccess', 'pricingInventorySync', 'groupBuyingCapabilities']) {
      expect(view.onboarding.items.find((i) => i.key === key).status, key).toBe('COMPLETED');
    }
    // Still not eligible: DealMate has to verify the store and switch group buying on.
    expect(view.onboarding).toMatchObject({ eligible: false, status: 'NOT_READY' });
    expect(view.onboarding.items.find((i) => i.key === 'dealmateApproval')).toMatchObject({ status: 'PENDING', detail: 'IN_REVIEW' });
    expect(JSON.stringify(view)).not.toContain('shpat_test');

    // The link is single-use.
    const again = await runInstall(link.body.url);
    expect(again.status).toBe(400);
    expect(again.text).toContain('expired');
  });

  it('a link for one shop cannot be used for another; typing a URL connects nothing', async () => {
    const { auth, store } = await merchant();
    const link = (await api().post(`/api/merchant/stores/${store.id}/shopify/install`).set(auth).send({ shop: 'hala-shop.myshopify.com' })).body.url;
    const swapped = link.replace('shop=hala-shop.myshopify.com', 'shop=victim.myshopify.com');
    expect((await runInstall(swapped)).status).toBe(400);
    expect((await api().post(`/api/merchant/stores/${store.id}/shopify/install`).set(auth).send({ shop: 'https://evil.example.com' })).body.error.code).toBe('INVALID_SHOP');
    const s = await Store.findById(store.id);
    expect(s.domains).toEqual([]);
    expect((await StoreIntegration.findOne({ store: store.id })).connectionStatus).toBe('PENDING');
  });

  it("refuses to link a shop another merchant already manages", async () => {
    const a = await merchant();
    const linkA = (await api().post(`/api/merchant/stores/${a.store.id}/shopify/install`).set(a.auth).send({ shop: 'hala-shop.myshopify.com' })).body.url;
    expect((await runInstall(linkA)).status).toBe(302);

    const b = await merchant('https://www.someone.example');
    const linkB = (await api().post(`/api/merchant/stores/${b.store.id}/shopify/install`).set(b.auth).send({ shop: 'hala-shop.myshopify.com' })).body.url;
    const res = await runInstall(linkB);
    expect(res.status).toBe(409);
    expect(res.text).toContain('already managed by another DealMate merchant');
    expect(String((await Store.findOne({ domains: 'hala-shop.myshopify.com' })).owner)).toBe(a.userId);
  });

  it('a shop installed earlier (e.g. from the App Store) is attached to the merchant, replacing the placeholder', async () => {
    // Plain install without the portal → unowned store.
    const plain = await runInstall('http://x/api/integrations/shopify/install?shop=hala-shop.myshopify.com');
    expect(plain.status).toBe(200);
    const installed = await Store.findOne({ domains: 'hala-shop.myshopify.com' });
    expect(installed.owner).toBeUndefined();

    const m = await merchant();
    const link = (await api().post(`/api/merchant/stores/${m.store.id}/shopify/install`).set(m.auth).send({ shop: 'hala-shop.myshopify.com' })).body.url;
    const cb = await runInstall(link);
    expect(cb.status).toBe(302);
    expect(String((await Store.findById(installed._id)).owner)).toBe(m.userId);
    expect(await Store.findById(m.store.id)).toBeNull(); // the never-connected placeholder is gone
    expect((await api().get('/api/merchant/stores').set(m.auth)).body.stores.map((s) => s.id)).toEqual([String(installed._id)]);
  });
});
