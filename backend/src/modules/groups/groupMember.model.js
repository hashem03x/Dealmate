import mongoose from 'mongoose';

export const lineSchema = new mongoose.Schema(
  {
    componentKey: { type: String, required: true },
    componentTitle: String,
    variantId: { type: String, required: true },
    variantTitle: String,
    options: mongoose.Schema.Types.Mixed,
    quantity: { type: Number, required: true, min: 1 },
    unitAmount: { type: Number, required: true, min: 0 },
    lineAmount: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const addressSnapshotSchema = new mongoose.Schema(
  {
    sourceAddressId: String,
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
  { _id: false },
);

/**
 * Membership rule: a user holds at most one ACTIVE membership per group. A member may take several
 * units across components; they adjust by leaving and re-joining while the group is open.
 */
const memberSchema = new mongoose.Schema(
  {
    group: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupPost', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['CREATOR', 'MEMBER'], default: 'MEMBER' },
    status: { type: String, enum: ['ACTIVE', 'LEFT', 'REMOVED', 'CANCELLED'], default: 'ACTIVE' },
    reservation: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupReservation' },

    lines: [lineSchema],
    quantity: { type: Number, required: true, min: 1 },
    itemsAmount: { type: Number, required: true, min: 0 },
    fees: [{ _id: false, code: String, label: String, amount: Number }],
    feesAmount: { type: Number, default: 0 },
    totalAmount: { type: Number, required: true },
    currency: { type: String, required: true },

    // Private: visible only to the member themselves and used for their own order.
    shippingAddressId: { type: mongoose.Schema.Types.ObjectId, ref: 'UserAddress', required: true },
    shippingAddress: { type: addressSnapshotSchema, select: false },

    paymentStatus: {
      type: String,
      enum: ['NOT_STARTED', 'PENDING', 'AUTHORIZED', 'PAID', 'FAILED', 'REFUND_PENDING', 'REFUNDED'],
      default: 'NOT_STARTED',
    },
    confirmedAt: Date,
    leftAt: Date,
    // Set when a store privacy request removed the shippingAddress snapshot.
    redactedAt: Date,
  },
  { timestamps: true },
);

memberSchema.index({ group: 1, user: 1 }, { unique: true, partialFilterExpression: { status: 'ACTIVE' } });
memberSchema.index({ user: 1, createdAt: -1 });
memberSchema.index({ group: 1, status: 1, createdAt: 1 });

export const GroupMember = mongoose.models.GroupMember || mongoose.model('GroupMember', memberSchema);
