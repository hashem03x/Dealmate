import mongoose from 'mongoose';
import { refusePrelaunchReference } from '../prelaunch/guards.js';

export const PAYMENT_STATUSES = [
  'CREATED',
  'REQUIRES_ACTION',
  'PROCESSING',
  'AUTHORIZED',
  'CAPTURED',
  'FAILED',
  'CANCELLED',
  'REFUND_PENDING',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
];

/**
 * A member's payment attempt for their own allocated share. Status changes only through verified
 * provider events (webhooks / server-side verification), never from the client.
 */
const paymentSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupPost', required: true },
    member: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupMember', required: true },
    customerOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'CustomerOrder', required: true },
    provider: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true },
    status: { type: String, enum: PAYMENT_STATUSES, default: 'CREATED' },
    idempotencyKey: { type: String, required: true },
    // Set while the payment is live; unique, so an order never has two live payments at once.
    liveFor: String,
    captureRequestedAt: Date,
    providerPaymentId: String,
    // What the client needs to do next (e.g. redirect to hosted checkout). Never contains secrets.
    nextAction: { type: { type: String }, url: String },
    refundedAmount: { type: Number, default: 0 },
    statusHistory: [{ _id: false, status: String, at: Date, source: String }],
  },
  { timestamps: true },
);
paymentSchema.index({ user: 1, idempotencyKey: 1 }, { unique: true });
paymentSchema.index({ provider: 1, providerPaymentId: 1 }, { unique: true, partialFilterExpression: { providerPaymentId: { $type: 'string' } } });
paymentSchema.index({ customerOrder: 1, status: 1 });
paymentSchema.index({ liveFor: 1 }, { unique: true, partialFilterExpression: { liveFor: { $type: 'string' } } });
paymentSchema.index({ group: 1 });
// Pre-Launch Groups can never be paid for, ordered, shipped or invoiced (see prelaunch/guards.js).
paymentSchema.pre('validate', refusePrelaunchReference());

/** Immutable ledger of provider-confirmed money movements. */
const transactionSchema = new mongoose.Schema(
  {
    payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', required: true },
    provider: { type: String, required: true },
    providerTransactionId: { type: String, required: true },
    type: { type: String, enum: ['AUTHORIZATION', 'CAPTURE', 'VOID', 'REFUND', 'FAILURE'], required: true },
    status: { type: String, enum: ['SUCCEEDED', 'FAILED', 'PENDING'], required: true },
    amount: { type: Number, required: true },
    currency: { type: String, required: true },
    occurredAt: Date,
  },
  { timestamps: true },
);
transactionSchema.index({ provider: 1, providerTransactionId: 1 }, { unique: true });
transactionSchema.index({ payment: 1, createdAt: 1 });

const refundSchema = new mongoose.Schema(
  {
    payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment', required: true },
    customerOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'CustomerOrder', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    amount: { type: Number, required: true, min: 1 },
    currency: { type: String, required: true },
    reason: { type: String, maxlength: 300 },
    status: { type: String, enum: ['PENDING', 'SUCCEEDED', 'FAILED'], default: 'PENDING' },
    idempotencyKey: { type: String, required: true },
    providerRefundId: String,
  },
  { timestamps: true },
);
refundSchema.index({ idempotencyKey: 1 }, { unique: true });
refundSchema.index({ providerRefundId: 1 }, { unique: true, partialFilterExpression: { providerRefundId: { $type: 'string' } } });

export const Payment = mongoose.models.Payment || mongoose.model('Payment', paymentSchema);
export const PaymentTransaction = mongoose.models.PaymentTransaction || mongoose.model('PaymentTransaction', transactionSchema);
export const Refund = mongoose.models.Refund || mongoose.model('Refund', refundSchema);
