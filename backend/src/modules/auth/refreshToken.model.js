import mongoose from 'mongoose';

/**
 * Rotating refresh tokens. Only a SHA-256 hash is stored. Tokens share a `family`; presenting an
 * already-rotated token revokes the whole family (token theft detection).
 */
const schema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    tokenHash: { type: String, required: true },
    family: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    rotatedAt: { type: Date },
    revokedAt: { type: Date },
    userAgent: { type: String, maxlength: 300 },
  },
  { timestamps: true },
);

schema.index({ tokenHash: 1 }, { unique: true });
schema.index({ family: 1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RefreshToken = mongoose.models.RefreshToken || mongoose.model('RefreshToken', schema);
