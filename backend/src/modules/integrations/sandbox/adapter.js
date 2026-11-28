import mongoose from 'mongoose';
import { config } from '../../../config/env.js';
import { MANDATORY_CAPABILITIES } from '../../stores/storeIntegration.model.js';
import { PermanentIntegrationError } from '../contract.js';
import { SANDBOX_PRODUCTS } from './catalog.js';

/**
 * SANDBOX ADAPTER — DEVELOPMENT AND AUTOMATED TESTS ONLY.
 *
 * Implements the full integration contract against a local fixture catalog so the product flows can
 * be exercised without merchant credentials. It is refused in production (see config/env.js) and
 * every store using it is labelled "Sandbox" in the UI. It never represents a real merchant.
 */

const orderSchema = new mongoose.Schema(
  {
    reference: { type: String, required: true, unique: true },
    groupReference: String,
    number: Number,
    lines: mongoose.Schema.Types.Mixed,
    shipTo: mongoose.Schema.Types.Mixed,
    status: { type: String, default: 'pending' },
    paid: { type: Boolean, default: false },
    cancelled: { type: Boolean, default: false },
    shipments: [{ _id: false, id: String, carrier: String, trackingNumber: String, status: String }],
  },
  { timestamps: true },
);
export const SandboxOrder = mongoose.models.SandboxOrder || mongoose.model('SandboxOrder', orderSchema);

const clone = (v) => structuredClone(v);
const findProduct = (id) => SANDBOX_PRODUCTS.find((p) => p.id === id);

export const sandboxAdapter = {
  platform: 'sandbox',
  isConfigured: () => !config.isProd,

  matchProductUrl({ path, params }) {
    const m = path.match(/^\/products\/([a-z0-9-]+)$/);
    return m ? { handle: m[1], variantId: params.variant ?? null } : null;
  },

  async validateConnection() {
    return { ok: !config.isProd, latencyMs: 1 };
  },

  async probeCapabilities() {
    return Object.fromEntries(MANDATORY_CAPABILITIES.map((k) => [k, { supported: true, detail: 'Sandbox (development only)' }]));
  },

  async getStoreMetadata() {
    return { name: 'DealMate Sandbox Store', currency: 'EGP', domains: ['sandbox.dealmate.test'] };
  },

  async resolveProductUrl(_ctx, match) {
    return SANDBOX_PRODUCTS.find((p) => p.handle === match.handle)?.id ?? null;
  },

  async getProduct(_ctx, productId) {
    const p = findProduct(productId);
    if (!p) throw new PermanentIntegrationError('PRODUCT_NOT_FOUND', 'Product not found');
    const { offers, handle, ...product } = clone(p);
    product.url = `https://sandbox.dealmate.test/products/${handle}`;
    return product;
  },

  async getInventory(_ctx, variantIds) {
    const all = SANDBOX_PRODUCTS.flatMap((p) => p.variants);
    return Object.fromEntries(variantIds.map((id) => [id, all.find((v) => v.id === id)?.inventory ?? null]));
  },

  async getActiveDeals(_ctx, productId) {
    const p = findProduct(productId);
    return (p?.offers ?? []).map((o) => ({ ...clone(o), productId, startsAt: null, endsAt: null }));
  },

  async createCustomerOrder(_ctx, input) {
    const existing = await SandboxOrder.findOne({ reference: input.reference });
    if (existing) return { externalOrderId: String(existing._id), externalOrderName: `#SBX${existing.number}`, merchantDecision: 'ACCEPTED' };
    const number = 1000 + (await SandboxOrder.countDocuments());
    const doc = await SandboxOrder.create({
      reference: input.reference,
      groupReference: input.groupReference,
      number,
      lines: input.lines,
      shipTo: { city: input.shippingAddress.city, countryCode: input.shippingAddress.countryCode },
    });
    return { externalOrderId: String(doc._id), externalOrderName: `#SBX${number}`, merchantDecision: 'ACCEPTED' };
  },

  async getOrderStatus(_ctx, externalOrderId) {
    const o = await SandboxOrder.findById(externalOrderId);
    if (!o) return { cancelled: true, merchantDecision: 'REJECTED', fulfillmentStatus: 'UNFULFILLED' };
    const shipped = o.shipments.filter((s) => s.status !== 'CANCELLED');
    return {
      cancelled: o.cancelled,
      merchantDecision: o.cancelled ? 'REJECTED' : 'ACCEPTED',
      fulfillmentStatus: shipped.length ? 'FULFILLED' : 'UNFULFILLED',
      refunded: false,
    };
  },

  async markOrderPaid(_ctx, externalOrderId) {
    await SandboxOrder.updateOne({ _id: externalOrderId }, { $set: { paid: true } });
  },

  async getShipments(_ctx, externalOrderId) {
    const o = await SandboxOrder.findById(externalOrderId);
    return (o?.shipments ?? []).map((s) => ({
      externalShipmentId: s.id,
      carrier: s.carrier,
      trackingNumber: s.trackingNumber,
      trackingUrl: null,
      status: s.status,
      estimatedDeliveryAt: null,
      deliveredAt: null,
    }));
  },

  async cancelOrder(_ctx, externalOrderId) {
    await SandboxOrder.updateOne({ _id: externalOrderId }, { $set: { cancelled: true } });
  },

  async refundOrder(_ctx, externalOrderId) {
    await SandboxOrder.updateOne({ _id: externalOrderId }, { $set: { cancelled: true } });
  },

  verifyWebhook: () => false,
  parseWebhook: () => ({ eventId: '', topic: '', type: 'IGNORED', externalOrderId: null }),
};
