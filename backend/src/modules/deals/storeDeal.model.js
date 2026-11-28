import mongoose from 'mongoose';

/**
 * A merchant offer as last resolved through the integration. `dealKey` is the platform-aware
 * external deal identity (store + product + offer), never a raw URL.
 */
const schema = new mongoose.Schema(
  {
    store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
    platform: { type: String, required: true },
    dealKey: { type: String, required: true },
    externalProductId: { type: String, required: true },
    externalOfferId: { type: String, required: true },
    canonicalUrl: { type: String },
    productTitle: String,
    offerTitle: String,
    offerFingerprint: String,
    eligible: Boolean,
    problems: [{ _id: false, code: String, message: String }],
    lastResolvedAt: Date,
  },
  { timestamps: true },
);

schema.index({ dealKey: 1 }, { unique: true });
schema.index({ store: 1, externalProductId: 1 });

export const StoreDeal = mongoose.models.StoreDeal || mongoose.model('StoreDeal', schema);
