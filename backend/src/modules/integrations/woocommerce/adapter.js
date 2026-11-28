import { toMinor } from '../../../utils/money.js';
import { IntegrationNetworkError, safeFetch } from '../../../utils/safeFetch.js';
import { PermanentIntegrationError, TransientIntegrationError } from '../contract.js';
import { signRequest, verifySignature } from './signing.js';

/**
 * WooCommerce adapter. Talks only to the DealMate for WooCommerce plugin's signed REST API
 * (`/wp-json/dealmate/v1`), installed on the merchant's WordPress site.
 *
 * WooCommerce bundle/discount plugins expose incompatible APIs, so DealMate does not read them.
 * Group offers are defined by the merchant in the plugin's "DealMate group offer" product panel, and
 * the plugin reports which of the required capabilities it supports on that site via /status.
 *
 * credentials: { apiSecret }   webhook secret: { webhookSecret }
 */

export const PLUGIN_MIN_VERSION = '1.0.0';
const NS = '/wp-json/dealmate/v1';

function apiBase(integration) {
  const base = integration.apiBaseUrl;
  if (!base?.startsWith('https://')) throw new PermanentIntegrationError('INVALID_BASE_URL', 'Store API URL must use https');
  return base.replace(/\/+$/, '');
}

async function call(integration, method, route, body) {
  const creds = integration.getCredentials();
  if (!creds?.apiSecret) throw new PermanentIntegrationError('NOT_CONNECTED', 'WooCommerce store is not connected');
  const url = new URL(`${apiBase(integration)}${NS}${route}`);
  const payload = body === undefined ? '' : JSON.stringify(body);
  const headers = {
    accept: 'application/json',
    'x-dealmate-integration': String(integration._id),
    ...signRequest(creds.apiSecret, { method, path: `${url.pathname}${url.search}`, body: payload }),
  };
  if (payload) headers['content-type'] = 'application/json';
  if (body?.idempotencyKey) headers['idempotency-key'] = body.idempotencyKey;
  let res;
  try {
    res = await safeFetch(url.toString(), { method, headers, body: payload || undefined, timeoutMs: 15000 });
  } catch (err) {
    if (err instanceof IntegrationNetworkError) throw new TransientIntegrationError('NETWORK', err.message);
    throw err;
  }
  if (res.status === 404) throw new PermanentIntegrationError('NOT_FOUND', `Plugin route not found: ${route}`);
  if (res.status === 401 || res.status === 403) throw new PermanentIntegrationError('UNAUTHORIZED', 'Plugin rejected DealMate signature');
  if (res.status === 409 || res.status === 422) {
    const j = safeJson(res);
    throw new PermanentIntegrationError(j?.code ?? 'REJECTED', j?.message ?? 'Store rejected the request');
  }
  if (res.status === 429 || res.status >= 500) throw new TransientIntegrationError('UPSTREAM', `Store responded ${res.status}`);
  if (!res.ok) throw new PermanentIntegrationError('UPSTREAM', `Store responded ${res.status}`);
  return res.json();
}

const safeJson = (res) => {
  try {
    return res.json();
  } catch {
    return null;
  }
};

const versionAtLeast = (v, min) => {
  const a = String(v ?? '0').split('.').map(Number);
  const b = min.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
};

function normalizeProduct(p) {
  const currency = p.currency;
  return {
    id: String(p.id),
    title: p.title,
    description: p.description ?? '',
    category: p.category ?? null,
    images: Array.isArray(p.images) ? p.images.filter((u) => typeof u === 'string' && u.startsWith('https://')) : [],
    url: p.url ?? null,
    currency,
    active: p.status === 'publish',
    variants: p.variants.map((v) => ({
      id: String(v.id),
      title: v.title,
      options: v.options ?? {},
      price: toMinor(v.price, currency),
      available: Boolean(v.in_stock),
      inventory: v.manage_stock && !v.backorders_allowed ? Number(v.stock_quantity ?? 0) : null,
      imageUrl: v.image ?? null,
    })),
  };
}

function normalizeOffer(o, product) {
  const currency = o.currency;
  const amt = (v) => {
    try {
      return toMinor(v, currency);
    } catch {
      return NaN;
    }
  };
  return {
    externalOfferId: String(o.id),
    productId: product.id,
    title: o.title,
    description: o.description ?? '',
    currency,
    bundlePrice: amt(o.bundle_price),
    components: (o.components ?? []).map((c, i) => ({
      key: String(c.key ?? `c${i + 1}`),
      title: String(c.title ?? product.title),
      quantity: Number(c.quantity),
      unitAmount: amt(c.unit_price),
      variantIds: (c.variant_ids?.length ? c.variant_ids : product.variants.map((v) => v.id)).map(String),
    })),
    maxUnitsPerMember: o.max_units_per_member ? Number(o.max_units_per_member) : null,
    startsAt: o.starts_at ?? null,
    endsAt: o.ends_at ?? null,
    taxesIncluded: o.taxes_included === true,
    memberFees: (o.member_fees ?? []).map((f) => ({ code: String(f.code), label: String(f.label), amount: amt(f.amount) })),
    conditions: (o.conditions ?? []).map(String),
    active: o.active === true,
  };
}

const SHIPMENT_STATUS = new Set(['PENDING', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED', 'CANCELLED']);

export const woocommerceAdapter = {
  platform: 'woocommerce',
  isConfigured: () => true,

  /** Permalink structures are configurable in WordPress, so the plugin resolves the path itself. */
  matchProductUrl({ path, params }) {
    const hasQueryRef = ['product', 'p', 'post_type', 'page_id'].some((k) => params[k]);
    if ((path === '/' || path === '') && !hasQueryRef) return null;
    const query = new URLSearchParams(Object.entries(params).filter(([k]) => ['product', 'p', 'post_type', 'variation_id'].includes(k))).toString();
    return { path, query, variantId: /^\d+$/.test(params.variation_id ?? '') ? String(params.variation_id) : null };
  },

  async validateConnection({ integration }) {
    const started = Date.now();
    const status = await call(integration, 'GET', '/status');
    return {
      ok: status.connected === true && status.integration_id === String(integration._id) && versionAtLeast(status.plugin_version, PLUGIN_MIN_VERSION),
      latencyMs: Date.now() - started,
      error: versionAtLeast(status.plugin_version, PLUGIN_MIN_VERSION) ? undefined : `Plugin ${status.plugin_version} is older than ${PLUGIN_MIN_VERSION}`,
    };
  },

  async probeCapabilities({ integration }) {
    const status = await call(integration, 'GET', '/status');
    const caps = status.capabilities ?? {};
    const out = {};
    for (const [k, v] of Object.entries(caps)) out[k] = { supported: v?.supported === true, detail: v?.detail ? String(v.detail).slice(0, 300) : undefined };
    return out;
  },

  async getStoreMetadata({ integration }) {
    const s = await call(integration, 'GET', '/status');
    return { name: s.store_name, currency: s.currency, domains: s.domains ?? [] };
  },

  async resolveProductUrl({ integration }, match) {
    const q = new URLSearchParams({ path: match.path, query: match.query ?? '' });
    const r = await call(integration, 'GET', `/resolve?${q}`).catch((err) => {
      if (err.code === 'NOT_FOUND') return { product_id: null };
      throw err;
    });
    return r.product_id ? String(r.product_id) : null;
  },

  async getProduct({ integration }, productId) {
    try {
      return normalizeProduct(await call(integration, 'GET', `/products/${encodeURIComponent(productId)}`));
    } catch (err) {
      if (err.code === 'NOT_FOUND') throw new PermanentIntegrationError('PRODUCT_NOT_FOUND', 'Product not found');
      throw err;
    }
  },

  async getInventory({ integration }, variantIds) {
    const r = await call(integration, 'POST', '/inventory', { variant_ids: variantIds });
    return Object.fromEntries(Object.entries(r.inventory ?? {}).map(([k, v]) => [k, v === null ? null : Number(v)]));
  },

  async getActiveDeals(ctx, productId, product) {
    const prod = product ?? (await woocommerceAdapter.getProduct(ctx, productId));
    const r = await call(ctx.integration, 'GET', `/products/${encodeURIComponent(productId)}/offers`);
    return (r.offers ?? []).map((o) => normalizeOffer(o, prod)).filter((o) => o.active);
  },

  async createCustomerOrder({ integration }, input) {
    const r = await call(integration, 'POST', '/orders', {
      idempotencyKey: input.reference,
      reference: input.reference,
      group_reference: input.groupReference,
      currency: input.currency,
      lines: input.lines.map((l) => ({ variant_id: l.variantId, quantity: l.quantity, unit_amount_minor: l.unitAmount })),
      fees: input.fees.map((f) => ({ code: f.code, label: f.label, amount_minor: f.amount })),
      customer: input.customer,
      shipping_address: input.shippingAddress,
      reserve_until: input.reserveUntil.toISOString(),
    });
    const decision = ['ACCEPTED', 'PENDING_REVIEW', 'REJECTED'].includes(r.merchant_decision) ? r.merchant_decision : 'PENDING_REVIEW';
    return { externalOrderId: String(r.order_id), externalOrderName: String(r.order_number ?? r.order_id), merchantDecision: decision, rejectionReason: r.reason };
  },

  async getOrderStatus({ integration }, externalOrderId) {
    const r = await call(integration, 'GET', `/orders/${encodeURIComponent(externalOrderId)}`);
    return {
      cancelled: r.cancelled === true,
      reason: r.reason ?? undefined,
      merchantDecision: r.merchant_decision,
      fulfillmentStatus: ['FULFILLED', 'PARTIAL', 'UNFULFILLED'].includes(r.fulfillment_status) ? r.fulfillment_status : 'UNFULFILLED',
      refunded: r.refunded === true,
    };
  },

  async markOrderPaid({ integration }, externalOrderId, { amount, currency, reference }) {
    await call(integration, 'POST', `/orders/${encodeURIComponent(externalOrderId)}/mark-paid`, { amount_minor: amount, currency, payment_reference: reference });
  },

  async getShipments({ integration }, externalOrderId) {
    const r = await call(integration, 'GET', `/orders/${encodeURIComponent(externalOrderId)}/shipments`);
    return (r.shipments ?? []).map((s) => ({
      externalShipmentId: String(s.id),
      carrier: s.carrier ?? null,
      trackingNumber: s.tracking_number ?? null,
      trackingUrl: typeof s.tracking_url === 'string' && s.tracking_url.startsWith('https://') ? s.tracking_url : null,
      status: SHIPMENT_STATUS.has(s.status) ? s.status : 'IN_TRANSIT',
      estimatedDeliveryAt: s.estimated_delivery_at ?? null,
      deliveredAt: s.delivered_at ?? null,
    }));
  },

  async cancelOrder({ integration }, externalOrderId, { reason } = {}) {
    await call(integration, 'POST', `/orders/${encodeURIComponent(externalOrderId)}/cancel`, { reason });
  },

  async refundOrder({ integration }, externalOrderId, { amount, reason } = {}) {
    await call(integration, 'POST', `/orders/${encodeURIComponent(externalOrderId)}/refund`, { amount_minor: amount, reason });
  },

  verifyWebhook({ rawBody, headers, path, integration }) {
    const secret = integration?.getWebhookSecret?.()?.webhookSecret;
    return verifySignature(secret, { method: 'POST', path, body: rawBody.toString('utf8'), headers });
  },

  parseWebhook({ rawBody, headers }) {
    let body = {};
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      body = {};
    }
    const map = {
      'order.updated': 'ORDER_UPDATED',
      'order.cancelled': 'ORDER_CANCELLED',
      'order.shipment_updated': 'FULFILLMENT_UPDATED',
      'order.refunded': 'REFUND_CREATED',
      'plugin.disconnected': 'APP_UNINSTALLED',
    };
    // The event id is inside the signed body; an unsigned header copy must agree with it.
    const signedId = typeof body.event_id === 'string' ? body.event_id : '';
    const headerId = headers['x-dealmate-event-id'];
    return {
      eventId: signedId && (!headerId || headerId === signedId) ? signedId : '',
      topic: String(body.event ?? ''),
      type: map[body.event] ?? 'IGNORED',
      externalOrderId: body.order_id ? String(body.order_id) : null,
    };
  },
};
