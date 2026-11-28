import mongoose from 'mongoose';
import { decryptSecret, encryptSecret } from '../../utils/crypto.js';

/**
 * One record per accepted store privacy request (Shopify mandatory compliance webhooks).
 *
 * Holds no plaintext personal data: the Shopify customer id and the matched DealMate record ids only.
 * A customers/data_request report is stored encrypted (AES-256-GCM, CREDENTIALS_ENCRYPTION_KEY), is
 * never selected by default, and is readable only through the admin API so operations can deliver it to
 * the merchant. shop/redact removes every report of that store.
 */
const schema = new mongoose.Schema(
  {
    store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
    platform: { type: String, required: true },
    topic: { type: String, enum: ['customers/data_request', 'customers/redact', 'shop/redact'], required: true },
    webhookEventId: { type: String, required: true },
    shopDomain: { type: String, required: true },
    externalShopId: { type: String }, // Shopify numeric shop id from the payload
    externalCustomerId: { type: String }, // Shopify customer id — NOT a DealMate user id
    externalRequestId: { type: String }, // data_request.id
    status: { type: String, enum: ['COMPLETED', 'NO_MATCH'], required: true },
    matched: {
      customerOrders: { type: Number, default: 0 },
      groupMembers: { type: Number, default: 0 },
    },
    redacted: {
      customerOrders: { type: Number, default: 0 },
      groupMembers: { type: Number, default: 0 },
      reports: { type: Number, default: 0 },
    },
    // Orders that were still in progress when their personal data was removed (needs ops follow-up).
    inFlightOrders: { type: Number, default: 0 },
    reportEnc: { type: String, select: false },
    reportPurgedAt: Date,
  },
  { timestamps: true },
);

schema.index({ platform: 1, webhookEventId: 1 }, { unique: true });
schema.index({ store: 1, createdAt: -1 });

schema.methods.setReport = function setReport(report) {
  this.reportEnc = encryptSecret(report);
};
schema.methods.getReport = function getReport() {
  return decryptSecret(this.reportEnc);
};

/** Admin view: no personal data. */
schema.methods.toOps = function toOps() {
  return {
    id: String(this._id),
    store: String(this.store),
    platform: this.platform,
    topic: this.topic,
    shopDomain: this.shopDomain,
    externalCustomerId: this.externalCustomerId ?? null,
    externalRequestId: this.externalRequestId ?? null,
    status: this.status,
    matched: this.matched,
    redacted: this.redacted,
    inFlightOrders: this.inFlightOrders,
    hasReport: this.topic === 'customers/data_request' && !this.reportPurgedAt,
    reportPurgedAt: this.reportPurgedAt ?? null,
    createdAt: this.createdAt,
  };
};

export const ComplianceRequest = mongoose.models.ComplianceRequest || mongoose.model('ComplianceRequest', schema);
