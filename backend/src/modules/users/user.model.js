import mongoose from 'mongoose';
import { assetUrl } from '../../utils/storage.js';

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    passwordHash: { type: String, required: true, select: false },
    displayName: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    phone: { type: String, trim: true, maxlength: 20 },
    avatarPath: { type: String },
    role: { type: String, enum: ['user', 'merchant', 'admin'], default: 'user' },
    status: { type: String, enum: ['ACTIVE', 'SUSPENDED'], default: 'ACTIVE' },
    emailVerifiedAt: { type: Date },
    emailVerificationTokenHash: { type: String, select: false },
    emailVerificationExpiresAt: { type: Date, select: false },
    passwordResetTokenHash: { type: String, select: false },
    passwordResetExpiresAt: { type: Date, select: false },
    // Interface language. Merchant content (product names etc.) is always shown as provided.
    locale: { type: String, enum: ['en', 'ar'], default: 'en' },
    // Incremented to invalidate every issued access token (e.g. password change, suspension).
    tokenVersion: { type: Number, default: 0 },
  },
  { timestamps: true },
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ passwordResetTokenHash: 1 }, { sparse: true });

/** Private view for the account owner. */
userSchema.methods.toSelf = function toSelf() {
  return {
    id: String(this._id),
    email: this.email,
    displayName: this.displayName,
    phone: this.phone ?? null,
    avatarUrl: assetUrl(this.avatarPath),
    role: this.role,
    locale: this.locale ?? 'en',
    emailVerified: Boolean(this.emailVerifiedAt),
    createdAt: this.createdAt,
  };
};

/** Public, privacy-safe view: first name + last initial, avatar. */
export function publicUser(user) {
  if (!user) return null;
  const parts = String(user.displayName ?? '').trim().split(/\s+/);
  const name = parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
  return {
    id: String(user._id),
    name,
    avatarUrl: assetUrl(user.avatarPath),
  };
}

export const User = mongoose.models.User || mongoose.model('User', userSchema);
