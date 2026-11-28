import mongoose from 'mongoose';

/**
 * Inbound webhook log + idempotency guard. Only identifiers are stored — never raw payloads, which
 * may contain customer PII; handlers re-read authoritative state from the platform API.
 */
const schema = new mongoose.Schema(
  {
    source: { type: String, required: true }, // shopify | woocommerce | payment:<provider> | sandbox
    eventId: { type: String, required: true },
    topic: String,
    store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store' },
    signatureValid: { type: Boolean, required: true },
    status: { type: String, enum: ['RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED', 'REJECTED'], default: 'RECEIVED' },
    attempts: { type: Number, default: 0 },
    error: { type: String, maxlength: 500 },
    reference: { externalOrderId: String, providerPaymentId: String },
    processedAt: Date,
  },
  { timestamps: true },
);
schema.index({ source: 1, eventId: 1 }, { unique: true });
schema.index({ status: 1, createdAt: -1 });

export const WebhookEvent = mongoose.models.WebhookEvent || mongoose.model('WebhookEvent', schema);
