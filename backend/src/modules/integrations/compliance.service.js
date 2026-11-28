import { logger } from '../../config/logger.js';
import { audit } from '../audit/audit.js';
import { GroupMember } from '../groups/groupMember.model.js';
import { GroupPost } from '../groups/groupPost.model.js';
import { handleStoreEvent } from '../orders/fulfillment.service.js';
import { CustomerOrder } from '../orders/order.models.js';
import { Shipment } from '../shipments/shipment.model.js';
import { Store } from '../stores/store.model.js';
import { StoreIntegration } from '../stores/storeIntegration.model.js';
import { ComplianceRequest } from './complianceRequest.model.js';

/**
 * Store privacy requests (Shopify's mandatory compliance webhooks).
 *
 * What DealMate holds about a store's customer: the CustomerOrder records it submitted to that store
 * (shipping address + contact snapshot, lines, amounts, the store's order id) and the matching
 * GroupMember address snapshot. Shopify identifies the customer by its own customer id, email, phone and
 * order ids; DealMate does not store Shopify customer ids, so records are matched — always inside the
 * requesting store only — by the store's order ids, contact email and phone.
 *
 * Never touched: DealMate user accounts and address books (the user's own relationship with DealMate),
 * other stores' records, and financial fields (amounts, lines, statuses, order references, payments,
 * commissions), which are retained for accounting/tax obligations with personal identifiers removed.
 */

export const COMPLIANCE_TOPICS = ['customers/data_request', 'customers/redact', 'shop/redact'];

// Orders that still need the address to reach the store. Redaction removes it anyway (the merchant's
// request wins) but they are counted for operations to follow up.
const IN_FLIGHT = ['AWAITING_PAYMENT', 'PENDING_SUBMISSION'];

const shopifyOrderGid = (id) => (String(id).startsWith('gid://') ? String(id) : `gid://shopify/Order/${id}`);

/** Builds a store-scoped filter for one customer. Returns null when the payload identifies nobody. */
export function customerOrderFilter(storeId, payload) {
  const or = [];
  const orderIds = [...(payload.orders_requested ?? []), ...(payload.orders_to_redact ?? [])]
    .filter((id) => id !== null && id !== undefined && String(id).trim() !== '')
    .map(shopifyOrderGid);
  if (orderIds.length) or.push({ externalOrderId: { $in: orderIds } });
  const email = typeof payload.customer?.email === 'string' ? payload.customer.email.trim().toLowerCase() : '';
  if (email) or.push({ 'contact.email': email });
  const rawPhone = typeof payload.customer?.phone === 'string' ? payload.customer.phone.trim() : '';
  if (rawPhone) {
    const phones = [...new Set([rawPhone, rawPhone.replace(/[\s()-]/g, '')])];
    or.push({ 'contact.phone': { $in: phones } }, { 'shippingAddress.phone': { $in: phones } });
  }
  if (!or.length) return null; // never fall through to "every order of the store"
  return { store: storeId, $or: or };
}

const PII_ORDER_UNSET = { shippingAddress: 1, contact: 1 };

async function redactOrders(filter, now) {
  const orders = await CustomerOrder.find(filter).select('_id member status redactedAt');
  const pending = orders.filter((o) => !o.redactedAt);
  const inFlight = pending.filter((o) => IN_FLIGHT.includes(o.status)).length;
  if (pending.length) {
    await CustomerOrder.updateMany({ _id: { $in: pending.map((o) => o._id) } }, { $unset: PII_ORDER_UNSET, $set: { redactedAt: now } });
  }
  return { matched: orders, redacted: pending.length, inFlight };
}

async function redactMembers(memberFilter, now) {
  const res = await GroupMember.updateMany({ ...memberFilter, redactedAt: { $exists: false } }, { $unset: { shippingAddress: 1 }, $set: { redactedAt: now } });
  return res.modifiedCount;
}

async function dataRequest(store, payload) {
  const filter = customerOrderFilter(store._id, payload);
  const orders = filter ? await CustomerOrder.find(filter).sort({ createdAt: 1 }).lean() : [];
  const memberIds = orders.map((o) => o.member);
  const members = memberIds.length ? await GroupMember.find({ _id: { $in: memberIds } }).select('+shippingAddress').lean() : [];
  const shipments = orders.length ? await Shipment.find({ customerOrder: { $in: orders.map((o) => o._id) } }).lean() : [];
  const report = {
    generatedAt: new Date().toISOString(),
    store: { name: store.name, shopDomain: payload.shop_domain ?? null, shopId: payload.shop_id ?? null },
    request: { shopifyCustomerId: payload.customer?.id ?? null, dataRequestId: payload.data_request?.id ?? null, ordersRequested: payload.orders_requested ?? [] },
    scope:
      'Records DealMate holds for this store about this customer. DealMate account data is held under the ' +
      "user's own relationship with DealMate and is not part of a store's request.",
    customerOrders: orders.map((o) => ({
      dealmateOrderId: String(o._id),
      storeOrderId: o.externalOrderId ?? null,
      storeOrderName: o.externalOrderName ?? null,
      placedAt: o.createdAt,
      status: o.status,
      product: o.product,
      offer: o.offer,
      lines: o.lines,
      currency: o.currency,
      itemsAmount: o.itemsAmount,
      fees: o.fees,
      totalAmount: o.totalAmount,
      contact: o.contact ?? null,
      shippingAddress: o.shippingAddress ?? null,
      personalDataRemovedAt: o.redactedAt ?? null,
    })),
    groupMemberships: members.map((m) => ({
      dealmateMembershipId: String(m._id),
      joinedAt: m.createdAt,
      status: m.status,
      shippingAddress: m.shippingAddress ?? null,
      personalDataRemovedAt: m.redactedAt ?? null,
    })),
    shipments: shipments.map((s) => ({
      dealmateOrderId: String(s.customerOrder),
      carrier: s.carrier ?? null,
      trackingNumber: s.trackingNumber ?? null,
      trackingUrl: s.trackingUrl ?? null,
      status: s.status,
    })),
  };
  return { status: orders.length ? 'COMPLETED' : 'NO_MATCH', matched: { customerOrders: orders.length, groupMembers: members.length }, report };
}

async function customerRedact(store, payload, now) {
  const filter = customerOrderFilter(store._id, payload);
  if (!filter) return { status: 'NO_MATCH' };
  const { matched, redacted, inFlight } = await redactOrders(filter, now);
  const members = matched.length ? await redactMembers({ _id: { $in: matched.map((o) => o.member) } }, now) : 0;
  return {
    status: matched.length ? 'COMPLETED' : 'NO_MATCH',
    matched: { customerOrders: matched.length, groupMembers: matched.length },
    redacted: { customerOrders: redacted, groupMembers: members },
    inFlightOrders: inFlight,
  };
}

async function shopRedact(store, integration, now) {
  // Same end state as app/uninstalled (normally delivered ~48h earlier): connection revoked, group buying
  // off, open groups cancelled with member notifications. Safe to repeat.
  await handleStoreEvent(store._id, { type: 'APP_UNINSTALLED' });
  await StoreIntegration.updateOne(
    { _id: integration._id },
    { $unset: { credentialsEnc: 1, webhookSecretEnc: 1, connectionCodeHash: 1, connectionCodeExpiresAt: 1 }, $set: { connectionStatus: 'REVOKED', scopes: [] } },
  );
  const { matched, redacted, inFlight } = await redactOrders({ store: store._id }, now);
  // Memberships of this store's groups, plus any membership linked to one of its orders.
  const groupIds = await GroupPost.find({ store: store._id }).distinct('_id');
  const members = await redactMembers({ $or: [{ group: { $in: groupIds } }, { _id: { $in: matched.map((o) => o.member) } }] }, now);
  const reports = await ComplianceRequest.updateMany(
    { store: store._id, reportEnc: { $exists: true } },
    { $unset: { reportEnc: 1 }, $set: { reportPurgedAt: now } },
  );
  return {
    status: 'COMPLETED',
    matched: { customerOrders: matched.length, groupMembers: members },
    redacted: { customerOrders: redacted, groupMembers: members, reports: reports.modifiedCount },
    inFlightOrders: inFlight,
  };
}

/**
 * Applies a verified compliance webhook for a known store integration. Called inside the webhook
 * pipeline after the event was claimed (duplicate deliveries never reach this). Throws on failure so
 * the webhook responds 5xx and the platform retries.
 */
export async function handleComplianceEvent(integration, evt) {
  // A retried delivery whose work already completed (e.g. the event was marked FAILED after the record
  // was saved) must not run twice or collide on the unique index.
  if (await ComplianceRequest.exists({ platform: integration.platform, webhookEventId: evt.eventId })) return 'PROCESSED';
  const store = await Store.findById(integration.store);
  if (!store) return 'IGNORED';
  const payload = evt.payload ?? {};
  const now = new Date();

  let result;
  if (evt.topic === 'customers/data_request') result = await dataRequest(store, payload);
  else if (evt.topic === 'customers/redact') result = await customerRedact(store, payload, now);
  else if (evt.topic === 'shop/redact') result = await shopRedact(store, integration, now);
  else return 'IGNORED';

  const record = new ComplianceRequest({
    store: store._id,
    platform: integration.platform,
    topic: evt.topic,
    webhookEventId: evt.eventId,
    shopDomain: evt.shopDomain,
    externalShopId: payload.shop_id != null ? String(payload.shop_id) : undefined,
    externalCustomerId: payload.customer?.id != null ? String(payload.customer.id) : undefined,
    externalRequestId: payload.data_request?.id != null ? String(payload.data_request.id) : undefined,
    status: result.status,
    matched: result.matched,
    redacted: result.redacted,
    inFlightOrders: result.inFlightOrders ?? 0,
  });
  if (result.report) record.setReport(result.report);
  await record.save();

  await audit({ actorType: 'integration', action: `privacy.${evt.topic.replace('/', '.')}`, entityType: 'Store', entityId: store._id, metadata: { complianceRequestId: String(record._id), status: result.status } });
  if (result.inFlightOrders) logger.warn({ complianceRequestId: String(record._id), inFlightOrders: result.inFlightOrders }, 'Privacy redaction removed personal data from in-progress orders');
  return 'PROCESSED';
}
