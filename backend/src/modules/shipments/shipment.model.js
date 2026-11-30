import mongoose from 'mongoose';
import { refusePrelaunchReference } from '../prelaunch/guards.js';

/** Merchant-supplied shipment for one customer order. DealMate never invents shipment data. */
const schema = new mongoose.Schema(
  {
    customerOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'CustomerOrder', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
    externalShipmentId: { type: String, required: true },
    carrier: String,
    trackingNumber: String,
    trackingUrl: String,
    status: {
      type: String,
      enum: ['PENDING', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED', 'CANCELLED'],
      default: 'PENDING',
    },
    estimatedDeliveryAt: Date,
    deliveredAt: Date,
    events: [{ _id: false, status: String, at: Date, source: String }],
  },
  { timestamps: true },
);
schema.index({ store: 1, externalShipmentId: 1 }, { unique: true });
schema.index({ customerOrder: 1 });
// Pre-Launch Groups can never be paid for, ordered, shipped or invoiced (see prelaunch/guards.js).
schema.pre('validate', refusePrelaunchReference({ viaCustomerOrder: true }));

schema.methods.toOwner = function toOwner() {
  return {
    id: String(this._id),
    carrier: this.carrier ?? null,
    trackingNumber: this.trackingNumber ?? null,
    trackingUrl: this.trackingUrl ?? null,
    status: this.status,
    estimatedDeliveryAt: this.estimatedDeliveryAt ?? null,
    deliveredAt: this.deliveredAt ?? null,
    events: this.events,
    updatedAt: this.updatedAt,
  };
};

export const Shipment = mongoose.models.Shipment || mongoose.model('Shipment', schema);
