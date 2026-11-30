import mongoose from 'mongoose';
import { refusePrelaunchReference } from '../prelaunch/guards.js';
import { lineSchema } from '../groups/groupMember.model.js';

const historySchema = new mongoose.Schema(
  { status: String, at: { type: Date, default: Date.now }, source: String, note: String },
  { _id: false },
);

/** Parent record linking all customer orders of one group purchase. */
const groupOrderSchema = new mongoose.Schema(
  {
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupPost', required: true },
    store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
    status: {
      type: String,
      enum: ['AWAITING_PAYMENT', 'CAPTURING', 'SUBMITTING', 'MERCHANT_ACCEPTED', 'FAILED', 'CANCELLED', 'PAID', 'FULFILLING', 'COMPLETED', 'REFUNDING', 'REFUNDED'],
      default: 'SUBMITTING',
    },
    currency: { type: String, required: true },
    bundlePrice: { type: Number, required: true },
    itemsAmount: { type: Number, required: true },
    feesAmount: { type: Number, required: true },
    totalAmount: { type: Number, required: true },
    reconciled: { type: Boolean, required: true },
    customerOrderCount: { type: Number, required: true },
    statusHistory: [historySchema],
  },
  { timestamps: true },
);
groupOrderSchema.index({ group: 1 }, { unique: true });
// Pre-Launch Groups can never be paid for, ordered, shipped or invoiced (see prelaunch/guards.js).
groupOrderSchema.pre('validate', refusePrelaunchReference());

export const CUSTOMER_ORDER_STATUSES = [
  // DealMate-side record created at revalidation; nothing exists at the merchant yet.
  'AWAITING_PAYMENT',
  'PENDING_SUBMISSION',
  'SUBMITTED',
  'MERCHANT_ACCEPTED',
  'MERCHANT_REJECTED',
  'PAID',
  'PROCESSING',
  'PARTIALLY_SHIPPED',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
  'REFUND_PENDING',
  'REFUNDED',
];

/** One customer's own order at the merchant: own items, own address, own status and tracking. */
const customerOrderSchema = new mongoose.Schema(
  {
    groupOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupOrder', required: true },
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupPost', required: true },
    member: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupMember', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },

    status: { type: String, enum: CUSTOMER_ORDER_STATUSES, default: 'AWAITING_PAYMENT' },
    statusHistory: [historySchema],

    // Snapshots taken at order time — later changes to the product, offer or address book don't alter them.
    product: { externalProductId: String, title: String, imageUrl: String },
    offer: { externalOfferId: String, title: String },
    lines: [lineSchema],
    currency: { type: String, required: true },
    itemsAmount: { type: Number, required: true },
    fees: [{ _id: false, code: String, label: String, amount: Number }],
    feesAmount: { type: Number, required: true },
    totalAmount: { type: Number, required: true },
    shippingAddress: {
      recipientName: String,
      phone: String,
      line1: String,
      line2: String,
      building: String,
      floor: String,
      apartment: String,
      landmark: String,
      deliveryNotes: String,
      city: String,
      region: String,
      regionCode: String,
      postalCode: String,
      countryCode: String,
    },
    contact: { name: String, email: String, phone: String },

    externalOrderId: String,
    externalOrderName: String,
    merchantDecision: {
      result: { type: String, enum: ['ACCEPTED', 'PENDING_REVIEW', 'REJECTED'] },
      at: Date,
      reason: String,
    },
    submission: { attempts: { type: Number, default: 0 }, lastError: String, lastAttemptAt: Date },
    lastSyncedAt: Date,
    // Set when a store privacy request (e.g. Shopify customers/redact, shop/redact) removed the personal
    // data above (shippingAddress, contact). Amounts, lines and references are kept as financial records.
    redactedAt: Date,
  },
  { timestamps: true },
);
customerOrderSchema.index({ groupOrder: 1, member: 1 }, { unique: true });
customerOrderSchema.index({ store: 1, externalOrderId: 1 }, { unique: true, partialFilterExpression: { externalOrderId: { $type: 'string' } } });
customerOrderSchema.index({ user: 1, createdAt: -1 });
customerOrderSchema.index({ group: 1 });
// Pre-Launch Groups can never be paid for, ordered, shipped or invoiced (see prelaunch/guards.js).
customerOrderSchema.pre('validate', refusePrelaunchReference());

customerOrderSchema.methods.pushStatus = function pushStatus(status, source, note) {
  if (this.status === status) return false;
  this.status = status;
  this.statusHistory.push({ status, at: new Date(), source, note });
  return true;
};

export const GroupOrder = mongoose.models.GroupOrder || mongoose.model('GroupOrder', groupOrderSchema);
export const CustomerOrder = mongoose.models.CustomerOrder || mongoose.model('CustomerOrder', customerOrderSchema);
