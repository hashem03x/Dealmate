/**
 * Provider-independent integration contract.
 *
 * Every platform adapter (Shopify app, WooCommerce plugin, …) implements this interface. The rest of
 * DealMate only talks to stores through it. All prices are integer minor units in the store currency.
 *
 * `ctx` is `{ store, integration }` where `integration` was loaded with `+credentialsEnc +webhookSecretEnc`.
 *
 * @typedef {object} NormalizedVariant
 * @property {string} id               platform variant id (e.g. Shopify GID / Woo variation id)
 * @property {string} title
 * @property {Record<string,string>} options
 * @property {number} price            list price (minor units)
 * @property {boolean} available
 * @property {number|null} inventory   units available, null when stock is not tracked
 * @property {string|null} imageUrl
 *
 * @typedef {object} NormalizedProduct
 * @property {string} id
 * @property {string} title
 * @property {string} description
 * @property {string|null} category
 * @property {string[]} images
 * @property {string|null} url
 * @property {string} currency
 * @property {boolean} active
 * @property {NormalizedVariant[]} variants
 *
 * @typedef {object} OfferComponent
 * @property {string} key               stable id of the component within the offer
 * @property {string} title
 * @property {number} quantity          units of this component in one bundle
 * @property {number} unitAmount        authoritative allocated price per unit (minor units)
 * @property {string[]} variantIds      eligible variants for this component
 *
 * @typedef {object} NormalizedOffer    merchant-defined group offer (bundle) as exposed by the integration
 * @property {string} externalOfferId
 * @property {string} productId
 * @property {string} title
 * @property {string} description
 * @property {string} currency
 * @property {number} bundlePrice
 * @property {OfferComponent[]} components
 * @property {number|null} maxUnitsPerMember
 * @property {string|null} startsAt
 * @property {string|null} endsAt
 * @property {boolean} taxesIncluded
 * @property {Array<{ code: string, label: string, amount: number }>} memberFees  explicit per-member fees
 * @property {string[]} conditions      human-readable offer conditions
 * @property {boolean} active
 *
 * @typedef {object} CustomerOrderInput
 * @property {string} reference          DealMate customer order id (idempotency anchor)
 * @property {string} groupReference     DealMate group id (links all orders of the group)
 * @property {string} currency
 * @property {Array<{ variantId: string, quantity: number, unitAmount: number, title: string }>} lines
 * @property {Array<{ code: string, label: string, amount: number }>} fees
 * @property {{ name: string, email: string, phone: string }} customer
 * @property {object} shippingAddress    address snapshot
 * @property {Date} reserveUntil
 *
 * @typedef {object} ExternalOrderResult
 * @property {string} externalOrderId
 * @property {string} externalOrderName
 * @property {'ACCEPTED'|'PENDING_REVIEW'|'REJECTED'} merchantDecision
 * @property {string} [rejectionReason]
 *
 * @typedef {object} NormalizedShipment
 * @property {string} externalShipmentId
 * @property {string|null} carrier
 * @property {string|null} trackingNumber
 * @property {string|null} trackingUrl
 * @property {'PENDING'|'IN_TRANSIT'|'OUT_FOR_DELIVERY'|'DELIVERED'|'FAILED'|'CANCELLED'} status
 * @property {string|null} estimatedDeliveryAt
 * @property {string|null} deliveredAt
 *
 * @typedef {object} NormalizedWebhookEvent
 * @property {string} eventId
 * @property {string} topic
 * @property {'ORDER_UPDATED'|'ORDER_CANCELLED'|'FULFILLMENT_UPDATED'|'REFUND_CREATED'|'APP_UNINSTALLED'|'COMPLIANCE'|'IGNORED'} type
 * @property {string|null} externalOrderId
 */

export const ADAPTER_METHODS = [
  'isConfigured',
  'matchProductUrl',
  'validateConnection',
  'probeCapabilities',
  'getStoreMetadata',
  'resolveProductUrl',
  'getProduct',
  'getInventory',
  'getActiveDeals',
  'createCustomerOrder',
  'getOrderStatus',
  'markOrderPaid',
  'getShipments',
  'cancelOrder',
  'refundOrder',
  'verifyWebhook',
  'parseWebhook',
];

/** Fails fast if an adapter does not implement the full contract. */
export function assertAdapter(adapter) {
  const missing = ADAPTER_METHODS.filter((m) => typeof adapter[m] !== 'function');
  if (!adapter.platform || missing.length) {
    throw new Error(`Adapter ${adapter.platform ?? '?'} is missing: ${missing.join(', ')}`);
  }
  return adapter;
}

/** Thrown by adapters for errors that will not succeed on retry (e.g. merchant rejected the order). */
export class PermanentIntegrationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PermanentIntegrationError';
    this.code = code;
  }
}

/** Thrown for transient errors (timeouts, throttling, 5xx) – callers may retry with backoff. */
export class TransientIntegrationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'TransientIntegrationError';
    this.code = code;
  }
}
