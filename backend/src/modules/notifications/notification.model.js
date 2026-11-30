import mongoose from 'mongoose';

export const NOTIFICATION_TYPES = [
  'GROUP_CREATED',
  'MEMBER_JOINED',
  'RESERVATION_EXPIRING',
  'RESERVATION_EXPIRED',
  'GROUP_FULL',
  'GROUP_REVALIDATED',
  'GROUP_REJECTED',
  'GROUP_EXPIRED',
  'GROUP_CANCELLED',
  'PAYMENT_REQUIRED',
  'PAYMENT_STATUS',
  'MERCHANT_ACCEPTED',
  'MERCHANT_REJECTED',
  'ORDER_CREATED',
  'SHIPMENT_DISPATCHED',
  'SHIPMENT_DELIVERED',
  'REFUND_STATUS',
  // Pre-Launch Groups (interest only — never payments or orders)
  'PRELAUNCH_CREATED',
  'PRELAUNCH_JOINED',
  'PRELAUNCH_COMPLETED',
  'PRELAUNCH_CLOSED',
  'PRELAUNCH_STATUS',
  'PRELAUNCH_REVALIDATION_BLOCKED',
  'PRELAUNCH_FINAL_OFFER',
];

const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    title: { type: String, required: true, maxlength: 140 },
    body: { type: String, maxlength: 500 },
    link: { type: String, maxlength: 200 },
    // Structured values (product title, store name, quantities…) so clients can render the message
    // in the reader's language. title/body are the English fallback.
    params: { type: mongoose.Schema.Types.Mixed },
    // Prevents duplicate notifications for the same event (e.g. retried jobs / webhooks).
    dedupeKey: { type: String },
    readAt: Date,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

schema.index({ user: 1, createdAt: -1 });
schema.index({ user: 1, readAt: 1 });
schema.index({ user: 1, dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } });
schema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 86400 });

schema.methods.toPublic = function toPublic() {
  return {
    id: String(this._id),
    type: this.type,
    title: this.title,
    body: this.body ?? null,
    link: this.link ?? null,
    params: this.params ?? {},
    read: Boolean(this.readAt),
    createdAt: this.createdAt,
  };
};

export const Notification = mongoose.models.Notification || mongoose.model('Notification', schema);
