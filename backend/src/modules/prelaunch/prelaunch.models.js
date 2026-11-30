import mongoose from 'mongoose';

/**
 * Pre-Launch (open-web) group buying: demand collection for stores that are NOT DealMate partners.
 *
 * These collections are deliberately separate from GroupPost / GroupMember / GroupReservation:
 * payments, customer orders, merchant orders, shipments, commissions and the purchase lifecycle all
 * reference GroupPost, so a Pre-Launch Group can never enter any of those flows by construction.
 * Explicit guards (prelaunch/guards.js) additionally refuse any attempt to do so.
 */

export const PARTNERSHIP_STATUSES = ['NOT_CONTACTED', 'CONTACTED', 'IN_NEGOTIATION', 'APPROVED', 'INTEGRATION_PENDING', 'ACTIVE_PARTNER', 'REJECTED'];

/** A store identified by its normalized hostname (lower-case, no "www.", no trailing dot). */
const externalStoreSchema = new mongoose.Schema(
  {
    domain: { type: String, required: true, lowercase: true, trim: true, maxlength: 253 },
    // Display name: the page's site name or the domain. Never part of the store's identity.
    name: { type: String, required: true, trim: true, maxlength: 120 },
    logoUrl: { type: String, maxlength: 1000 },
    partnershipStatus: { type: String, enum: PARTNERSHIP_STATUSES, default: 'NOT_CONTACTED' },
    partnershipChangedAt: Date,
    partnershipChangedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    // The integrated DealMate store this external store became (set by operations).
    partnerStore: { type: mongoose.Schema.Types.ObjectId, ref: 'Store' },
    // Internal operations notes (never shown to customers).
    notes: { type: String, maxlength: 2000 },
    blocked: { type: Boolean, default: false },
    blockedReason: { type: String, maxlength: 300 },
  },
  { timestamps: true },
);
externalStoreSchema.index({ domain: 1 }, { unique: true });
externalStoreSchema.index({ partnershipStatus: 1, updatedAt: -1 });

const optionSchema = new mongoose.Schema(
  { name: { type: String, required: true, maxlength: 30 }, values: { type: [String], default: [] } },
  { _id: false },
);

/** A product page submitted by customers. Its details are unverified unless operations reviewed them. */
const productSchema = new mongoose.Schema(
  {
    externalStore: { type: mongoose.Schema.Types.ObjectId, ref: 'ExternalStore', required: true },
    // Product identity: normalized host + path (+ identifying query), without tracking/variant params.
    productKey: { type: String, required: true, maxlength: 2300 },
    // Other keys known to point at the same product (e.g. the page's own canonical URL).
    aliases: { type: [String], default: [] },
    originalUrl: { type: String, required: true, maxlength: 2048 },
    canonicalUrl: { type: String, required: true, maxlength: 2048 },
    title: { type: String, required: true, maxlength: 200 },
    description: { type: String, maxlength: 1000 },
    imageUrl: { type: String, maxlength: 1000 },
    // As displayed on the store's page or typed by the customer. Never used for payments.
    expectedPrice: { amount: { type: Number, min: 0 }, currency: { type: String, uppercase: true, minlength: 3, maxlength: 3 } },
    options: { type: [optionSchema], default: [] },
    notes: { type: String, maxlength: 500 },
    detailsSource: { type: String, enum: ['EXTRACTED', 'MANUAL', 'MIXED'], required: true },
    detailsStatus: { type: String, enum: ['UNVERIFIED', 'REVIEWED'], default: 'UNVERIFIED' },
    reviewedAt: Date,
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    blocked: { type: Boolean, default: false },
    blockedReason: { type: String, maxlength: 300 },
    reportCount: { type: Number, default: 0 },
  },
  { timestamps: true },
);
productSchema.index({ productKey: 1 }, { unique: true });
productSchema.index({ aliases: 1 });
productSchema.index({ externalStore: 1, createdAt: -1 });
productSchema.index({ reportCount: -1 }, { partialFilterExpression: { reportCount: { $gt: 0 } } });

export const PRELAUNCH_STATUSES = [
  'OPEN',
  'COMPLETED',
  'STORE_OUTREACH',
  'PARTNERSHIP_PENDING',
  'PARTNER_APPROVED',
  'REVALIDATION_REQUIRED',
  'READY_FOR_CONFIRMATION',
  'CANCELLED',
  'EXPIRED',
];
export const PRELAUNCH_TERMINAL = ['CANCELLED', 'EXPIRED'];

const groupSchema = new mongoose.Schema(
  {
    externalStore: { type: mongoose.Schema.Types.ObjectId, ref: 'ExternalStore', required: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'PrelaunchProduct', required: true },
    productKey: { type: String, required: true },
    // Set only while OPEN. Unique => at most one recruiting Pre-Launch Group per product.
    activeProductKey: { type: String },
    creator: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

    status: { type: String, enum: PRELAUNCH_STATUSES, default: 'OPEN' },
    statusReason: { type: String, maxlength: 300 },
    // Why the group can't move forward right now (e.g. PRICE_CHANGED after revalidation).
    blockedReason: { type: String, maxlength: 60 },

    // Units, never members: one member may request several units.
    requiredQuantity: { type: Number, required: true, min: 2 }, // target that "completes" the group
    requestedQuantity: { type: Number, default: 0, min: 0 }, // units requested by active members
    confirmedQuantity: { type: Number, default: 0, min: 0 }, // units of members who accepted the final offer
    memberCount: { type: Number, default: 0, min: 0 },

    expiresAt: { type: Date, required: true },
    completedAt: Date,
    closedAt: Date,

    // Denormalized for feed cards / search only.
    snapshot: { title: String, imageUrl: String, storeName: String, storeDomain: String },
    searchText: String,

    // Final terms after the store became a partner and the product was revalidated through its
    // official integration. Members must accept them individually; nothing here charges anyone.
    finalOffer: {
      partnerStore: { type: mongoose.Schema.Types.ObjectId, ref: 'Store' },
      partnerProductUrl: String,
      externalOfferId: String,
      offerFingerprint: String,
      title: String,
      currency: String,
      bundlePrice: Number,
      bundleQuantity: Number,
      unitPriceFrom: Number,
      unitPriceTo: Number,
      memberFees: [{ _id: false, code: String, label: String, amount: Number }],
      availableUnits: Number,
      priceChanged: Boolean,
      shippingNote: String,
      terms: String,
      revalidatedAt: Date,
      revalidatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    },

    statusHistory: [{ _id: false, status: String, at: Date, actorType: String, reason: String }],
  },
  { timestamps: true },
);
groupSchema.index({ activeProductKey: 1 }, { unique: true, partialFilterExpression: { activeProductKey: { $type: 'string' } } });
groupSchema.index({ status: 1, createdAt: -1, _id: -1 });
groupSchema.index({ status: 1, expiresAt: 1 });
groupSchema.index({ externalStore: 1, status: 1 });
groupSchema.index({ product: 1, createdAt: -1 });
groupSchema.index({ creator: 1, createdAt: -1 });

const lineSchema = new mongoose.Schema(
  {
    options: [{ _id: false, name: { type: String, maxlength: 30 }, value: { type: String, maxlength: 40 } }],
    // Human-readable variant, e.g. "Size: M · Color: Black" (or "" when the product has no options).
    label: { type: String, maxlength: 200 },
    quantity: { type: Number, required: true, min: 1 },
  },
  { _id: false },
);

/**
 * One customer's interest in a Pre-Launch Group. No shipping address, phone or payment data is
 * collected: joining is free and creates no order.
 */
const memberSchema = new mongoose.Schema(
  {
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'PrelaunchGroup', required: true },
    externalStore: { type: mongoose.Schema.Types.ObjectId, ref: 'ExternalStore', required: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'PrelaunchProduct', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['CREATOR', 'MEMBER'], default: 'MEMBER' },
    status: { type: String, enum: ['ACTIVE', 'LEFT', 'REMOVED'], default: 'ACTIVE' },
    lines: { type: [lineSchema], validate: (v) => v.length > 0 },
    quantity: { type: Number, required: true, min: 1 },
    note: { type: String, maxlength: 300 },
    // Explicit answer to the final offer (only after partner revalidation).
    decision: {
      status: { type: String, enum: ['PENDING', 'ACCEPTED', 'DECLINED'], default: 'PENDING' },
      at: Date,
    },
    leftAt: Date,
  },
  { timestamps: true },
);
memberSchema.index({ group: 1, user: 1 }, { unique: true, partialFilterExpression: { status: 'ACTIVE' } });
memberSchema.index({ user: 1, createdAt: -1 });
memberSchema.index({ group: 1, status: 1, createdAt: 1 });
memberSchema.index({ externalStore: 1, status: 1 });
memberSchema.index({ product: 1, status: 1 });

export const REPORT_REASONS = ['NOT_A_PRODUCT', 'SPAM', 'SCAM', 'OFFENSIVE', 'OTHER'];

const reportSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'PrelaunchProduct', required: true },
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'PrelaunchGroup' },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, enum: REPORT_REASONS, required: true },
    details: { type: String, maxlength: 300 },
    status: { type: String, enum: ['OPEN', 'RESOLVED'], default: 'OPEN' },
  },
  { timestamps: true },
);
reportSchema.index({ product: 1, user: 1 }, { unique: true });
reportSchema.index({ status: 1, createdAt: -1 });

export const ExternalStore = mongoose.models.ExternalStore || mongoose.model('ExternalStore', externalStoreSchema);
export const PrelaunchProduct = mongoose.models.PrelaunchProduct || mongoose.model('PrelaunchProduct', productSchema);
export const PrelaunchGroup = mongoose.models.PrelaunchGroup || mongoose.model('PrelaunchGroup', groupSchema);
export const PrelaunchMember = mongoose.models.PrelaunchMember || mongoose.model('PrelaunchMember', memberSchema);
export const PrelaunchReport = mongoose.models.PrelaunchReport || mongoose.model('PrelaunchReport', reportSchema);
