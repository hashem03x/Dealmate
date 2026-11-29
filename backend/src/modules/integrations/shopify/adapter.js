import crypto from 'node:crypto';
import { config } from '../../../config/env.js';
import { hmacBase64 } from '../../../utils/crypto.js';
import { toDecimalString, toMinor } from '../../../utils/money.js';
import { PermanentIntegrationError } from '../contract.js';
import { BUNDLE_COMPONENT_FIELDS, buildBundleOffers, readBundle } from './bundles.js';
import { assertNoUserErrors, shopifyGraphql } from './client.js';

/**
 * Shopify adapter (DealMate Shopify app, Admin GraphQL API).
 *
 * Group offers come from two sources:
 *  - Shopify Bundles (no setup): every bundle product made with the Shopify Bundles app is an offer.
 *    Members pick and receive the component variants; see ./bundles.js for pricing and allocation.
 *  - Advanced (optional): entries of the app-owned metaobject type `$app:dealmate_group_offer`
 *    (created on install), with the merchant's own per-unit allocated prices. See docs/INTEGRATIONS.md.
 *
 * Orders: Shopify orders carry one shipping address, so each group member gets their own order,
 * created as a draft order (explicit per-line prices, member address, inventory reservation) and
 * completed with "due on receipt" payment terms so it is payment-pending. All orders of a group
 * share the tag `dealmate-group-<groupId>`; the tag `dealmate-co-<customerOrderId>` makes creation
 * idempotent across retries.
 */

export const OFFER_METAOBJECT_TYPE = '$app:dealmate_group_offer';
const GID = (type, id) => (String(id).startsWith('gid://') ? String(id) : `gid://shopify/${type}/${id}`);

export const REQUIRED_SCOPES = {
  productRead: ['read_products'],
  variantRead: ['read_products'],
  inventoryRead: ['read_inventory'],
  bundlePricingValidation: ['read_metaobjects'],
  memberPriceAllocation: ['read_metaobjects'],
  inventoryReservation: ['write_draft_orders'],
  multiCustomerOrderCreation: ['write_draft_orders', 'write_orders', 'write_payment_terms'],
  multiAddressFulfillment: ['write_draft_orders'],
  shipmentTracking: ['read_orders'],
  orderStatusWebhooks: ['read_orders'],
  cancellation: ['write_orders'],
  refunds: ['write_orders'],
};

const PRODUCT_FIELDS = `
  id title handle status productType onlineStoreUrl description(truncateAt: 1500) isGiftCard requiresSellingPlan
  hasVariantsThatRequiresComponents
  media(first: 8) { nodes { ... on MediaImage { image { url } } } }
  variants(first: 100) {
    nodes {
      id title price availableForSale inventoryQuantity inventoryPolicy
      selectedOptions { name value }
      requiresComponents
      productVariantComponents(first: 1) { nodes { id } }
      inventoryItem { tracked }
      image { url }
    }
  }
`;

// Parent variants of a Shopify Bundles product with their components. Pages are kept small so the
// query stays well under Shopify's per-query cost limit (5 parents × 20 components).
const BUNDLE_QUERY = `query($id: ID!, $after: String) {
  shop { taxesIncluded }
  product(id: $id) {
    variants(first: 5, after: $after) {
      nodes { id title price productVariantComponents(first: 20) { nodes { ${BUNDLE_COMPONENT_FIELDS} } } }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;
const MAX_BUNDLE_PAGES = 20;

const isBundleProduct = (p) => p.hasVariantsThatRequiresComponents || p.variants.nodes.some((v) => v.requiresComponents || v.productVariantComponents?.nodes?.length);

async function loadBundle(integration, productId, currency) {
  const parentVariants = [];
  let after = null;
  let shopTaxesIncluded = false;
  for (let page = 0; page < MAX_BUNDLE_PAGES; page++) {
    const data = await shopifyGraphql(integration, BUNDLE_QUERY, { id: productId, after });
    shopTaxesIncluded = Boolean(data.shop.taxesIncluded);
    if (!data.product) break;
    parentVariants.push(...data.product.variants.nodes);
    if (!data.product.variants.pageInfo.hasNextPage) break;
    after = data.product.variants.pageInfo.endCursor;
  }
  return { ...readBundle(parentVariants, currency), shopTaxesIncluded };
}

const FIELD = (fields, key) => fields.find((f) => f.key === key)?.value ?? null;
const parseJson = (v, fallback) => {
  if (v === null || v === undefined || v === '') return fallback;
  try {
    return JSON.parse(v);
  } catch {
    return Symbol.for('invalid');
  }
};

async function shopCurrency(integration) {
  const data = await shopifyGraphql(integration, `{ shop { currencyCode } }`);
  return data.shop.currencyCode;
}

function normalizeProduct(p, currency) {
  return {
    id: p.id,
    title: p.title,
    description: p.description ?? '',
    category: p.productType || null,
    images: p.media.nodes.map((m) => m.image?.url).filter(Boolean),
    url: p.onlineStoreUrl ?? null,
    currency,
    active: p.status === 'ACTIVE',
    // Shapes DealMate can't price per member: gift cards, subscription-only products.
    unsupportedType: p.isGiftCard ? 'GIFT_CARD' : p.requiresSellingPlan ? 'SUBSCRIPTION_ONLY' : null,
    variants: p.variants.nodes.map((v) => ({
      id: v.id,
      title: v.title,
      options: Object.fromEntries(v.selectedOptions.map((o) => [o.name, o.value])),
      price: toMinor(v.price, currency),
      available: Boolean(v.availableForSale),
      inventory: v.inventoryItem?.tracked && v.inventoryPolicy === 'DENY' ? v.inventoryQuantity : null,
      imageUrl: v.image?.url ?? null,
      // Shopify Bundles parent variants expand into components at checkout — allocation can't follow them.
      unsupportedType: v.requiresComponents ? 'BUNDLE_PARENT' : null,
    })),
  };
}

/** Converts a metaobject entry into a NormalizedOffer. Malformed entries become inactive offers. */
function normalizeOffer(node, product, currency, discountActive) {
  const f = node.fields;
  const rawComponents = parseJson(FIELD(f, 'components'), []);
  const rawFees = parseJson(FIELD(f, 'member_fees'), []);
  const conditions = parseJson(FIELD(f, 'conditions'), []);
  const malformed = [rawComponents, rawFees, conditions].includes(Symbol.for('invalid'));
  const toAmount = (v) => {
    try {
      return toMinor(v, currency);
    } catch {
      return NaN;
    }
  };
  const allVariantIds = product.variants.map((v) => v.id);
  const components = malformed || !Array.isArray(rawComponents)
    ? []
    : rawComponents.map((c, i) => ({
        key: String(c.key ?? `c${i + 1}`),
        title: String(c.title ?? product.title),
        quantity: Number(c.quantity),
        unitAmount: toAmount(c.unit_price),
        variantIds: Array.isArray(c.variant_ids) && c.variant_ids.length ? c.variant_ids.map((v) => GID('ProductVariant', v)) : allVariantIds,
      }));
  return {
    externalOfferId: node.id,
    productId: product.id,
    title: FIELD(f, 'title') ?? 'Group offer',
    description: FIELD(f, 'description') ?? '',
    currency,
    bundlePrice: FIELD(f, 'bundle_price') !== null ? toAmount(FIELD(f, 'bundle_price')) : NaN,
    components,
    maxUnitsPerMember: FIELD(f, 'max_units_per_member') ? Number(FIELD(f, 'max_units_per_member')) : null,
    startsAt: FIELD(f, 'starts_at'),
    endsAt: FIELD(f, 'ends_at'),
    taxesIncluded: FIELD(f, 'taxes_included') === 'true',
    memberFees: Array.isArray(rawFees) ? rawFees.map((x) => ({ code: String(x.code ?? ''), label: String(x.label ?? ''), amount: toAmount(x.amount) })) : [],
    conditions: Array.isArray(conditions) ? conditions.map(String) : [],
    active: !malformed && FIELD(f, 'active') === 'true' && discountActive,
  };
}

async function discountIsActive(integration, discountId) {
  if (!discountId) return true;
  const data = await shopifyGraphql(
    integration,
    `query($id: ID!) { discountNode(id: $id) { discount {
       ... on DiscountAutomaticBasic { status } ... on DiscountAutomaticBxgy { status }
       ... on DiscountCodeBasic { status } ... on DiscountCodeBxgy { status } } } }`,
    { id: GID('DiscountNode', discountId) },
  );
  return data.discountNode?.discount?.status === 'ACTIVE';
}

const toMailingAddress = (a, contact) => {
  const [firstName, ...rest] = String(a.recipientName ?? contact.name ?? '').trim().split(/\s+/);
  return {
    firstName,
    lastName: rest.join(' ') || firstName,
    address1: a.line1,
    address2: a.line2 || undefined,
    city: a.city,
    provinceCode: a.regionCode || undefined,
    zip: a.postalCode || undefined,
    countryCode: a.countryCode,
    phone: a.phone || contact.phone || undefined,
  };
};

const SHIPMENT_STATUS = {
  DELIVERED: 'DELIVERED',
  IN_TRANSIT: 'IN_TRANSIT',
  OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
  ATTEMPTED_DELIVERY: 'OUT_FOR_DELIVERY',
  READY_FOR_PICKUP: 'OUT_FOR_DELIVERY',
  PICKED_UP: 'DELIVERED',
  CONFIRMED: 'IN_TRANSIT',
  LABEL_PRINTED: 'PENDING',
  LABEL_PURCHASED: 'PENDING',
  FULFILLED: 'IN_TRANSIT',
  FAILURE: 'FAILED',
  NOT_DELIVERED: 'FAILED',
  CANCELED: 'CANCELLED',
};

async function findOrderByReference(integration, reference) {
  const data = await shopifyGraphql(
    integration,
    `query($q: String!) { orders(first: 1, query: $q) { nodes { id name } }
                          draftOrders(first: 1, query: $q) { nodes { id status order { id name } } } }`,
    { q: `tag:'dealmate-co-${reference}'` },
  );
  return { order: data.orders.nodes[0] ?? null, draft: data.draftOrders.nodes[0] ?? null };
}

async function paymentTermsTemplateId(integration) {
  const data = await shopifyGraphql(integration, `{ paymentTermsTemplates(paymentTermsType: RECEIPT) { id } }`);
  const id = data.paymentTermsTemplates?.[0]?.id;
  if (!id) throw new PermanentIntegrationError('NO_PAYMENT_TERMS', 'Store has no "due on receipt" payment terms template');
  return id;
}

export const shopifyAdapter = {
  platform: 'shopify',

  isConfigured: () => config.shopifyConfigured,

  /** Recognises /products/<handle>, optionally under a locale and/or collection prefix. */
  matchProductUrl({ path, params }) {
    const m = path.match(/^(?:\/[a-z]{2}(?:-[a-z]{2})?)?(?:\/collections\/[^/]+)?\/products\/([^/]+)$/i);
    if (!m) return null;
    const handle = m[1];
    if (!/^[\p{L}\p{N}][\p{L}\p{N}_.-]*$/u.test(handle)) return null;
    const variant = /^\d{1,20}$/.test(params.variant ?? '') ? GID('ProductVariant', params.variant) : null;
    return { handle, variantId: variant };
  },

  async validateConnection({ integration }) {
    const started = Date.now();
    const data = await shopifyGraphql(integration, `{ shop { name myshopifyDomain currencyCode } }`);
    return { ok: data.shop.myshopifyDomain === integration.externalShopId, latencyMs: Date.now() - started };
  },

  async probeCapabilities({ integration }) {
    const data = await shopifyGraphql(
      integration,
      `query($type: String!) {
        currentAppInstallation { accessScopes { handle } }
        metaobjectDefinitionByType(type: $type) { id }
        paymentTermsTemplates(paymentTermsType: RECEIPT) { id }
        webhookSubscriptions(first: 50) { nodes { topic } }
      }`,
      { type: OFFER_METAOBJECT_TYPE },
    );
    const scopes = new Set(data.currentAppInstallation.accessScopes.map((s) => s.handle));
    const hasScopes = (key) => REQUIRED_SCOPES[key].every((s) => scopes.has(s));
    const offerDefinition = Boolean(data.metaobjectDefinitionByType?.id);
    const paymentTerms = (data.paymentTermsTemplates ?? []).length > 0;
    const topics = new Set(data.webhookSubscriptions.nodes.map((n) => n.topic));
    const webhooks = ['ORDERS_UPDATED', 'ORDERS_CANCELLED', 'FULFILLMENTS_CREATE', 'FULFILLMENTS_UPDATE', 'APP_UNINSTALLED'].every((t) => topics.has(t));

    const cap = (key, extra = true, detail) => ({ supported: hasScopes(key) && extra, detail: hasScopes(key) ? detail : `Missing scopes: ${REQUIRED_SCOPES[key].join(', ')}` });
    return {
      productRead: cap('productRead'),
      variantRead: cap('variantRead'),
      inventoryRead: cap('inventoryRead'),
      bundlePricingValidation: cap('bundlePricingValidation', offerDefinition, offerDefinition ? undefined : 'Offer definition not installed'),
      memberPriceAllocation: cap('memberPriceAllocation', offerDefinition, offerDefinition ? undefined : 'Offer definition not installed'),
      inventoryReservation: cap('inventoryReservation', true, 'Draft order inventory reservation'),
      multiCustomerOrderCreation: cap('multiCustomerOrderCreation', paymentTerms, paymentTerms ? 'Linked per-customer orders' : 'No due-on-receipt payment terms'),
      multiAddressFulfillment: cap('multiAddressFulfillment', true, 'One order per customer address'),
      shipmentTracking: cap('shipmentTracking'),
      orderStatusWebhooks: cap('orderStatusWebhooks', webhooks, webhooks ? undefined : 'Webhook subscriptions missing'),
      cancellation: cap('cancellation'),
      refunds: cap('refunds'),
    };
  },

  async getStoreMetadata({ integration }) {
    const data = await shopifyGraphql(integration, `{ shop { name myshopifyDomain currencyCode primaryDomain { host } } }`);
    return {
      name: data.shop.name,
      currency: data.shop.currencyCode,
      domains: [data.shop.primaryDomain?.host, data.shop.myshopifyDomain].filter(Boolean),
    };
  },

  async resolveProductUrl({ integration }, match) {
    const data = await shopifyGraphql(
      integration,
      `query($identifier: ProductIdentifierInput!) { productByIdentifier(identifier: $identifier) { id } }`,
      { identifier: { handle: match.handle } },
    );
    return data.productByIdentifier?.id ?? null;
  },

  async getProduct({ integration }, productId) {
    const data = await shopifyGraphql(integration, `query($id: ID!) { shop { currencyCode } product(id: $id) { ${PRODUCT_FIELDS} } }`, { id: productId });
    if (!data.product) throw new PermanentIntegrationError('PRODUCT_NOT_FOUND', 'Product not found');
    const product = normalizeProduct(data.product, data.shop.currencyCode);
    if (!isBundleProduct(data.product)) return product;
    // Shopify Bundles product: members choose and receive the component variants, so those are the
    // product's selectable variants (the parent variants can't be split between people).
    const bundle = await loadBundle(integration, productId, product.currency);
    const result = { ...product, variants: bundle.variants };
    // Kept off the enumerable shape so it never ends up in group snapshots or API responses.
    Object.defineProperty(result, 'bundle', { value: bundle, enumerable: false });
    return result;
  },

  async getInventory(ctx, variantIds) {
    const data = await shopifyGraphql(
      ctx.integration,
      `query($ids: [ID!]!) { nodes(ids: $ids) { ... on ProductVariant { id inventoryQuantity inventoryPolicy inventoryItem { tracked } } } }`,
      { ids: variantIds },
    );
    return Object.fromEntries(
      data.nodes.filter(Boolean).map((v) => [v.id, v.inventoryItem?.tracked && v.inventoryPolicy === 'DENY' ? v.inventoryQuantity : null]),
    );
  },

  async getActiveDeals({ integration }, productId, product) {
    const currency = product?.currency ?? (await shopCurrency(integration));
    const prod = product ?? (await shopifyAdapter.getProduct({ integration }, productId));
    const offers = [];
    let after = null;
    for (let page = 0; page < 5; page++) {
      const data = await shopifyGraphql(
        integration,
        `query($type: String!, $after: String) { metaobjects(type: $type, first: 50, after: $after) {
           nodes { id fields { key value } } pageInfo { hasNextPage endCursor } } }`,
        { type: OFFER_METAOBJECT_TYPE, after },
      );
      for (const node of data.metaobjects.nodes) {
        if (FIELD(node.fields, 'product') !== productId) continue;
        const discountActive = await discountIsActive(integration, FIELD(node.fields, 'discount_id'));
        offers.push(normalizeOffer(node, prod, currency, discountActive));
      }
      if (!data.metaobjects.pageInfo.hasNextPage) break;
      after = data.metaobjects.pageInfo.endCursor;
    }
    // Bundles made with the Shopify Bundles app are offers on their own — nothing to configure.
    // They're returned even when a check fails (e.g. taxes), so the reason is shown instead of "no offer".
    const bundleOffers = prod.bundle ? buildBundleOffers(prod, prod.bundle) : [];
    return [...offers.filter((o) => o.active), ...bundleOffers.filter((o) => o.components.length > 0)];
  },

  async createCustomerOrder({ integration }, input) {
    const existing = await findOrderByReference(integration, input.reference);
    if (existing.order) return { externalOrderId: existing.order.id, externalOrderName: existing.order.name, merchantDecision: 'ACCEPTED' };

    let draftId = existing.draft && existing.draft.status !== 'COMPLETED' ? existing.draft.id : null;
    if (existing.draft?.order) return { externalOrderId: existing.draft.order.id, externalOrderName: existing.draft.order.name, merchantDecision: 'ACCEPTED' };

    if (!draftId) {
      const shippingFee = input.fees.find((f) => f.code === 'SHIPPING');
      const draftInput = {
        email: input.customer.email,
        phone: input.customer.phone || undefined,
        shippingAddress: toMailingAddress(input.shippingAddress, input.customer),
        lineItems: input.lines.map((l) => ({
          variantId: l.variantId,
          quantity: l.quantity,
          priceOverride: { amount: toDecimalString(l.unitAmount, input.currency), currencyCode: input.currency },
        })),
        acceptAutomaticDiscounts: false,
        presentmentCurrencyCode: input.currency,
        reserveInventoryUntil: input.reserveUntil.toISOString(),
        tags: ['dealmate', `dealmate-group-${input.groupReference}`, `dealmate-co-${input.reference}`],
        note: [`DealMate group order ${input.groupReference}. Ship to this customer's address only.`, input.shippingAddress.deliveryNote].filter(Boolean).join(' | '),
        customAttributes: [
          { key: 'DealMate group', value: input.groupReference },
          { key: 'DealMate order', value: input.reference },
        ],
        paymentTerms: { paymentTermsTemplateId: await paymentTermsTemplateId(integration) },
        ...(shippingFee
          ? { shippingLine: { title: shippingFee.label, priceWithCurrency: { amount: toDecimalString(shippingFee.amount, input.currency), currencyCode: input.currency } } }
          : {}),
      };
      const created = await shopifyGraphql(
        integration,
        `mutation($input: DraftOrderInput!) { draftOrderCreate(input: $input) { draftOrder { id } userErrors { field message } } }`,
        { input: draftInput },
      );
      draftId = assertNoUserErrors(created.draftOrderCreate).draftOrder.id;
    }

    const completed = await shopifyGraphql(
      integration,
      `mutation($id: ID!) { draftOrderComplete(id: $id) { draftOrder { order { id name } } userErrors { field message } } }`,
      { id: draftId },
    );
    const order = assertNoUserErrors(completed.draftOrderComplete).draftOrder?.order;
    if (!order) throw new PermanentIntegrationError('ORDER_NOT_CREATED', 'Shopify did not create an order');
    // Shopify has no separate merchant approval step: a successfully created order is accepted.
    return { externalOrderId: order.id, externalOrderName: order.name, merchantDecision: 'ACCEPTED' };
  },

  async getOrderStatus({ integration }, externalOrderId) {
    const data = await shopifyGraphql(
      integration,
      `query($id: ID!) { order(id: $id) { id cancelledAt cancelReason displayFinancialStatus displayFulfillmentStatus } }`,
      { id: externalOrderId },
    );
    const o = data.order;
    if (!o) return { cancelled: true, reason: 'Order no longer exists', merchantDecision: 'REJECTED' };
    const fs = o.displayFulfillmentStatus;
    return {
      cancelled: Boolean(o.cancelledAt),
      reason: o.cancelReason ?? undefined,
      merchantDecision: o.cancelledAt ? 'REJECTED' : 'ACCEPTED',
      fulfillmentStatus: fs === 'FULFILLED' ? 'FULFILLED' : fs === 'PARTIALLY_FULFILLED' ? 'PARTIAL' : 'UNFULFILLED',
      refunded: ['REFUNDED'].includes(o.displayFinancialStatus),
    };
  },

  /** Records payment on the merchant order. Only called after DealMate's provider captured the money. */
  async markOrderPaid({ integration }, externalOrderId) {
    const data = await shopifyGraphql(
      integration,
      `mutation($input: OrderMarkAsPaidInput!) { orderMarkAsPaid(input: $input) { order { id } userErrors { field message } } }`,
      { input: { id: externalOrderId } },
    );
    assertNoUserErrors(data.orderMarkAsPaid);
  },

  async getShipments({ integration }, externalOrderId) {
    const data = await shopifyGraphql(
      integration,
      `query($id: ID!) { order(id: $id) { fulfillments(first: 20) {
         id status displayStatus estimatedDeliveryAt deliveredAt
         trackingInfo(first: 3) { company number url } } } }`,
      { id: externalOrderId },
    );
    return (data.order?.fulfillments ?? []).map((f) => ({
      externalShipmentId: f.id,
      carrier: f.trackingInfo?.[0]?.company ?? null,
      trackingNumber: f.trackingInfo?.[0]?.number ?? null,
      trackingUrl: f.trackingInfo?.[0]?.url ?? null,
      status: f.status === 'CANCELLED' ? 'CANCELLED' : SHIPMENT_STATUS[f.displayStatus] ?? 'IN_TRANSIT',
      estimatedDeliveryAt: f.estimatedDeliveryAt ?? null,
      deliveredAt: f.deliveredAt ?? null,
    }));
  },

  /**
   * Cancels and restocks. No refund is requested from Shopify: customers pay through DealMate's
   * payment provider, which refunds them itself (payments/payments.service.js). Asking Shopify to
   * refund too would record a second, fictitious refund on the merchant's books.
   */
  async cancelOrder({ integration }, externalOrderId, { reason } = {}) {
    const data = await shopifyGraphql(
      integration,
      `mutation($orderId: ID!, $staffNote: String) {
         orderCancel(orderId: $orderId, reason: OTHER, restock: true, notifyCustomer: true, staffNote: $staffNote) {
           orderCancelUserErrors { field message } } }`,
      { orderId: externalOrderId, staffNote: `DealMate: ${reason ?? 'group cancelled'}`.slice(0, 255) },
    );
    assertNoUserErrors(data.orderCancel, 'orderCancelUserErrors');
  },

  /**
   * Reverses an order at the merchant before it ships (cancel + restock). Returns after fulfilment
   * are outside the MVP: they are refused here and handled by DealMate operations with the merchant.
   */
  async refundOrder({ integration }, externalOrderId, { reason } = {}) {
    const data = await shopifyGraphql(integration, `query($id: ID!) { order(id: $id) { displayFulfillmentStatus cancelledAt } }`, { id: externalOrderId });
    if (data.order?.cancelledAt) return;
    if (data.order?.displayFulfillmentStatus && data.order.displayFulfillmentStatus !== 'UNFULFILLED') {
      throw new PermanentIntegrationError('NOT_SUPPORTED', 'Order already fulfilled: post-shipment returns are handled manually');
    }
    return shopifyAdapter.cancelOrder({ integration }, externalOrderId, { reason });
  },

  /** Shopify signs webhooks with HMAC-SHA256 (base64) of the raw body using the app secret. */
  verifyWebhook({ rawBody, headers }) {
    const provided = headers['x-shopify-hmac-sha256'];
    if (!provided || !config.SHOPIFY_API_SECRET) return false;
    const expected = hmacBase64(config.SHOPIFY_API_SECRET, rawBody);
    const a = Buffer.from(String(provided));
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  },

  parseWebhook({ rawBody, headers }) {
    const topic = String(headers['x-shopify-topic'] ?? '');
    const eventId = String(headers['x-shopify-event-id'] ?? headers['x-shopify-webhook-id'] ?? '');
    let body = {};
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      body = {};
    }
    const orderGid = (id) => (id ? GID('Order', id) : null);
    const map = {
      'orders/updated': ['ORDER_UPDATED', body.admin_graphql_api_id ?? orderGid(body.id)],
      'orders/cancelled': ['ORDER_CANCELLED', body.admin_graphql_api_id ?? orderGid(body.id)],
      'fulfillments/create': ['FULFILLMENT_UPDATED', orderGid(body.order_id)],
      'fulfillments/update': ['FULFILLMENT_UPDATED', orderGid(body.order_id)],
      'refunds/create': ['REFUND_CREATED', orderGid(body.order_id)],
      'app/uninstalled': ['APP_UNINSTALLED', null],
      'customers/data_request': ['COMPLIANCE', null],
      'customers/redact': ['COMPLIANCE', null],
      'shop/redact': ['COMPLIANCE', null],
    };
    const [type, externalOrderId] = map[topic] ?? ['IGNORED', null];
    return {
      eventId,
      topic,
      type,
      externalOrderId,
      shopDomain: String(headers['x-shopify-shop-domain'] ?? '').toLowerCase(),
      // Privacy requests need the body (customer/order ids). Never logged or persisted as-is.
      ...(type === 'COMPLIANCE' ? { payload: body && typeof body === 'object' ? body : {} } : {}),
    };
  },
};
