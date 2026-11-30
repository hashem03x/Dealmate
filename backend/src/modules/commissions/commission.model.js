import mongoose from 'mongoose';
import { refusePrelaunchReference } from '../prelaunch/guards.js';

/**
 * Commission accrual per customer order, based on the rate agreed with the merchant
 * (Store.commissionRateBps). This is an accounting record only: how commissions are collected or
 * settled has not been decided, so nothing here moves money.
 */
const schema = new mongoose.Schema(
  {
    customerOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'CustomerOrder', required: true },
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupPost', required: true },
    store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
    rateBps: { type: Number, required: true },
    baseAmount: { type: Number, required: true },
    amount: { type: Number, required: true },
    currency: { type: String, required: true },
    status: { type: String, enum: ['ACCRUED', 'VOIDED'], default: 'ACCRUED' },
  },
  { timestamps: true },
);
schema.index({ customerOrder: 1 }, { unique: true });
schema.index({ store: 1, status: 1 });
// Pre-Launch Groups can never be paid for, ordered, shipped or invoiced (see prelaunch/guards.js).
schema.pre('validate', refusePrelaunchReference());

export const Commission = mongoose.models.Commission || mongoose.model('Commission', schema);

/** Integer-only calculation, rounded half up to the minor unit. */
export const calculateCommission = (baseAmount, rateBps) => Math.floor((baseAmount * rateBps + 5000) / 10000);
