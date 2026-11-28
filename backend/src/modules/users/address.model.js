import mongoose from 'mongoose';

const addressSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    label: { type: String, trim: true, maxlength: 40 },
    recipientName: { type: String, required: true, trim: true, maxlength: 80 },
    phone: { type: String, required: true, trim: true, maxlength: 20 },
    line1: { type: String, required: true, trim: true, maxlength: 120 },
    line2: { type: String, trim: true, maxlength: 120 },
    // Egyptian addresses often have no street number: building/floor/apartment + a landmark instead.
    building: { type: String, trim: true, maxlength: 40 },
    floor: { type: String, trim: true, maxlength: 20 },
    apartment: { type: String, trim: true, maxlength: 20 },
    landmark: { type: String, trim: true, maxlength: 120 },
    deliveryNotes: { type: String, trim: true, maxlength: 300 },
    city: { type: String, required: true, trim: true, maxlength: 60 },
    region: { type: String, trim: true, maxlength: 60 },
    // ISO 3166-2 subdivision code (e.g. EG-C) when known; required by some platforms.
    regionCode: { type: String, trim: true, maxlength: 10 },
    postalCode: { type: String, trim: true, maxlength: 12 },
    countryCode: { type: String, required: true, uppercase: true, minlength: 2, maxlength: 2 },
    isDefault: { type: Boolean, default: false },
    deletedAt: { type: Date },
  },
  { timestamps: true },
);

addressSchema.index({ user: 1, deletedAt: 1 });

addressSchema.methods.toOwner = function toOwner() {
  return {
    id: String(this._id),
    label: this.label ?? null,
    recipientName: this.recipientName,
    phone: this.phone,
    line1: this.line1,
    line2: this.line2 ?? null,
    building: this.building ?? null,
    floor: this.floor ?? null,
    apartment: this.apartment ?? null,
    landmark: this.landmark ?? null,
    deliveryNotes: this.deliveryNotes ?? null,
    city: this.city,
    region: this.region ?? null,
    regionCode: this.regionCode ?? null,
    postalCode: this.postalCode ?? null,
    countryCode: this.countryCode,
    isDefault: this.isDefault,
  };
};

/** Immutable snapshot embedded in orders. */
addressSchema.methods.snapshot = function snapshot() {
  const { id, isDefault, label, ...rest } = this.toOwner();
  return { sourceAddressId: id, ...rest };
};

export const UserAddress = mongoose.models.UserAddress || mongoose.model('UserAddress', addressSchema);
