import mongoose from 'mongoose';

export const GROUP_STATUSES = [
  'OPEN',
  'FULL',
  'REVALIDATING',
  'AWAITING_MERCHANT_CONFIRMATION',
  'AWAITING_PAYMENT',
  'PAID',
  'PROCESSING',
  'PARTIALLY_SHIPPED',
  'SHIPPED',
  'PARTIALLY_DELIVERED',
  'COMPLETED',
  'EXPIRED',
  'CANCELLED',
  'REJECTED',
  'REFUND_PENDING',
  'REFUNDED',
];

export const TERMINAL_STATUSES = ['COMPLETED', 'EXPIRED', 'CANCELLED', 'REJECTED', 'REFUNDED'];

const componentSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    title: String,
    requiredQuantity: { type: Number, required: true, min: 1 },
    unitAmount: { type: Number, required: true, min: 0 },
    variantIds: [String],
    // Invariant: openQuantity + reservedQuantity + confirmedQuantity === requiredQuantity
    openQuantity: { type: Number, required: true, min: 0 },
    reservedQuantity: { type: Number, default: 0, min: 0 },
    confirmedQuantity: { type: Number, default: 0, min: 0 },
  },
  { _id: false },
);

const variantSnapshotSchema = new mongoose.Schema(
  { id: String, title: String, options: mongoose.Schema.Types.Mixed, price: Number, imageUrl: String },
  { _id: false },
);

const groupSchema = new mongoose.Schema(
  {
    store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
    storeDeal: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreDeal' },
    dealKey: { type: String, required: true },
    // Set only while the group is recruiting (OPEN). Unique => one recruiting group per deal.
    activeDealKey: { type: String },
    creator: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

    status: { type: String, enum: GROUP_STATUSES, default: 'OPEN' },
    statusReason: { type: String, maxlength: 300 },
    // Why the lifecycle can't advance right now (e.g. payments not available yet).
    blockedReason: { type: String },

    product: {
      externalProductId: { type: String, required: true },
      title: { type: String, required: true },
      description: String,
      category: String,
      images: [String],
      url: String,
      variants: [variantSnapshotSchema],
    },
    offer: {
      externalOfferId: { type: String, required: true },
      title: String,
      description: String,
      conditions: [String],
      currency: { type: String, required: true },
      bundlePrice: { type: Number, required: true },
      taxesIncluded: Boolean,
      memberFees: [{ _id: false, code: String, label: String, amount: Number }],
      maxUnitsPerMember: Number,
      endsAt: Date,
    },
    offerFingerprint: { type: String, required: true },

    components: { type: [componentSchema], validate: (v) => v.length > 0 },
    requiredQuantity: { type: Number, required: true },
    reservedQuantity: { type: Number, default: 0 },
    confirmedQuantity: { type: Number, default: 0 },
    memberCount: { type: Number, default: 0 },

    expiresAt: { type: Date, required: true },
    fullAt: Date,
    paymentDeadline: Date,
    closedAt: Date,

    searchText: { type: String },
    storeName: String,

    // Aggregate of per-customer-order fulfilment (counts only, no personal data).
    fulfillment: { total: Number, shipped: Number, delivered: Number, cancelled: Number },

    lifecycle: {
      lastRevalidatedAt: Date,
      lockedUntil: Date,
      lockOwner: String,
      nextAttemptAt: Date,
      attempts: { type: Number, default: 0 },
      lastError: String,
    },
  },
  { timestamps: true },
);

groupSchema.index({ activeDealKey: 1 }, { unique: true, partialFilterExpression: { activeDealKey: { $type: 'string' } } });
groupSchema.index({ status: 1, createdAt: -1, _id: -1 });
groupSchema.index({ status: 1, expiresAt: 1 });
groupSchema.index({ 'product.category': 1, status: 1, createdAt: -1 });
groupSchema.index({ creator: 1, createdAt: -1 });
groupSchema.index({ dealKey: 1, createdAt: -1 });
groupSchema.index({ store: 1, status: 1 });
groupSchema.index({ store: 1, createdAt: -1, _id: -1 }); // merchant dashboard group lists

export const GroupPost = mongoose.models.GroupPost || mongoose.model('GroupPost', groupSchema);
