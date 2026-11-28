import mongoose from 'mongoose';

export const PLATFORMS = ['shopify', 'woocommerce', 'sandbox'];

const storeSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, lowercase: true, trim: true, maxlength: 80 },
    logoUrl: { type: String, maxlength: 500 },
    platform: { type: String, enum: PLATFORMS, required: true },
    // Normalized hostnames (lower-case, no "www.") that customers paste links from.
    domains: { type: [String], default: [] },
    currency: { type: String, uppercase: true, minlength: 3, maxlength: 3 },

    // Store verification: DealMate operations has reviewed the merchant.
    verificationStatus: {
      type: String,
      enum: ['UNVERIFIED', 'PENDING_REVIEW', 'VERIFIED', 'REJECTED'],
      default: 'PENDING_REVIEW',
    },
    verificationNote: { type: String, maxlength: 500 },
    verifiedAt: Date,
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // Activation / suspension of the store on DealMate.
    status: { type: String, enum: ['ACTIVE', 'SUSPENDED'], default: 'ACTIVE' },
    suspendedReason: { type: String, maxlength: 500 },
    suspendedAt: Date,

    // Explicit operator switch, only settable when the readiness service passes.
    groupBuyingEnabled: { type: Boolean, default: false },
    groupBuyingChangedAt: Date,
    groupBuyingChangedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // Commission terms are agreed per merchant. null = not yet agreed (no commission is accrued).
    commissionRateBps: { type: Number, min: 0, max: 5000, default: null },
  },
  { timestamps: true },
);

storeSchema.index({ slug: 1 }, { unique: true });
storeSchema.index({ domains: 1 }, { unique: true, partialFilterExpression: { domains: { $type: 'string' } } });

/** Public view used in feed cards and group pages. */
export function publicStore(store) {
  if (!store) return null;
  return {
    id: String(store._id),
    name: store.name,
    slug: store.slug,
    logoUrl: store.logoUrl ?? null,
    platform: store.platform,
    domain: store.domains?.[0] ?? null,
    // Real verification state set by DealMate operations (drives the "verified store" badge).
    verified: store.verificationStatus === 'VERIFIED',
  };
}

export const Store = mongoose.models.Store || mongoose.model('Store', storeSchema);
