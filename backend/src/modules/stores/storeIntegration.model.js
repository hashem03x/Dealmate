import mongoose from 'mongoose';
import { decryptSecret, encryptSecret } from '../../utils/crypto.js';

/**
 * Capabilities every integration must implement, verify and keep healthy before a store may run groups.
 */
export const MANDATORY_CAPABILITIES = [
  'productRead',
  'variantRead',
  'inventoryRead',
  'bundlePricingValidation',
  'memberPriceAllocation',
  'inventoryReservation',
  'multiCustomerOrderCreation',
  'multiAddressFulfillment',
  'shipmentTracking',
  'orderStatusWebhooks',
  'cancellation',
  'refunds',
];

const capabilitySchema = new mongoose.Schema(
  {
    supported: { type: Boolean, default: false },
    verifiedAt: Date,
    detail: { type: String, maxlength: 300 },
  },
  { _id: false },
);

const integrationSchema = new mongoose.Schema(
  {
    store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
    platform: { type: String, required: true },
    // e.g. "acme.myshopify.com" or the WordPress site URL.
    externalShopId: { type: String, maxlength: 300 },
    apiBaseUrl: { type: String, maxlength: 500 },

    connectionStatus: {
      type: String,
      enum: ['PENDING', 'CONNECTED', 'DISCONNECTED', 'REVOKED'],
      default: 'PENDING',
    },
    connectedAt: Date,
    disconnectedAt: Date,

    // Encrypted at rest (AES-256-GCM). Never selected by default, never serialised.
    credentialsEnc: { type: String, select: false },
    webhookSecretEnc: { type: String, select: false },
    // One-time onboarding code for WooCommerce plugin connection (hash only).
    connectionCodeHash: { type: String, select: false },
    connectionCodeExpiresAt: { type: Date, select: false },

    scopes: { type: [String], default: [] },
    apiVersion: String,
    pluginVersion: String,

    health: {
      status: { type: String, enum: ['UNKNOWN', 'HEALTHY', 'DEGRADED', 'UNHEALTHY'], default: 'UNKNOWN' },
      checkedAt: Date,
      latencyMs: Number,
      lastError: { type: String, maxlength: 500 },
    },
    capabilities: { type: Map, of: capabilitySchema, default: {} },
    lastWebhookAt: Date,
  },
  { timestamps: true },
);

integrationSchema.index({ store: 1 }, { unique: true });
integrationSchema.index({ platform: 1, externalShopId: 1 }, { unique: true, partialFilterExpression: { externalShopId: { $type: 'string' } } });

integrationSchema.methods.setCredentials = function setCredentials(value) {
  this.credentialsEnc = encryptSecret(value);
};
integrationSchema.methods.getCredentials = function getCredentials() {
  return decryptSecret(this.credentialsEnc);
};
integrationSchema.methods.setWebhookSecret = function setWebhookSecret(value) {
  this.webhookSecretEnc = encryptSecret(value);
};
integrationSchema.methods.getWebhookSecret = function getWebhookSecret() {
  return decryptSecret(this.webhookSecretEnc);
};

/** Operator-facing view: status and capabilities only, never credentials. */
integrationSchema.methods.toOps = function toOps() {
  const caps = {};
  for (const key of MANDATORY_CAPABILITIES) {
    const c = this.capabilities?.get(key);
    caps[key] = { supported: Boolean(c?.supported), verifiedAt: c?.verifiedAt ?? null, detail: c?.detail ?? null };
  }
  return {
    id: String(this._id),
    platform: this.platform,
    externalShopId: this.externalShopId ?? null,
    connectionStatus: this.connectionStatus,
    connectedAt: this.connectedAt ?? null,
    scopes: this.scopes,
    apiVersion: this.apiVersion ?? null,
    pluginVersion: this.pluginVersion ?? null,
    health: {
      status: this.health?.status ?? 'UNKNOWN',
      checkedAt: this.health?.checkedAt ?? null,
      latencyMs: this.health?.latencyMs ?? null,
      lastError: this.health?.lastError ?? null,
    },
    capabilities: caps,
    lastWebhookAt: this.lastWebhookAt ?? null,
  };
};

export const StoreIntegration =
  mongoose.models.StoreIntegration || mongoose.model('StoreIntegration', integrationSchema);
