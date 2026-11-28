import mongoose from 'mongoose';
import { lineSchema } from '../groups/groupMember.model.js';

/**
 * Temporary hold on group capacity while a customer completes joining.
 * HELD → CONFIRMED (joined) | RELEASED (cancelled by user) | EXPIRED (sweeper) | VOIDED (group closed)
 *
 * The sweeper job is the primary release mechanism; the TTL index on `purgeAt` only deletes
 * old, already-settled records.
 */
const schema = new mongoose.Schema(
  {
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupPost', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['HELD', 'CONFIRMED', 'RELEASED', 'EXPIRED', 'VOIDED'], default: 'HELD' },
    lines: [lineSchema],
    quantity: { type: Number, required: true, min: 1 },
    quote: {
      itemsAmount: Number,
      fees: [{ _id: false, code: String, label: String, amount: Number }],
      feesAmount: Number,
      totalAmount: Number,
      currency: String,
    },
    offerFingerprint: String,
    expiresAt: { type: Date, required: true },
    warnedAt: Date,
    settledAt: Date,
    purgeAt: Date,
  },
  { timestamps: true },
);

schema.index({ group: 1, user: 1 }, { unique: true, partialFilterExpression: { status: 'HELD' } });
schema.index({ status: 1, expiresAt: 1 });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const GroupReservation = mongoose.models.GroupReservation || mongoose.model('GroupReservation', schema);
