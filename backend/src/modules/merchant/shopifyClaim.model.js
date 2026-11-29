import mongoose from 'mongoose';

/**
 * One-time link between a merchant's DealMate store and a Shopify installation they start from the
 * merchant portal. The token travels in the install URL; only its hash is stored. It is consumed by
 * the OAuth callback after Shopify has authenticated the shop owner, which is what proves the
 * merchant controls the shop — the token alone grants nothing.
 */
const claimSchema = new mongoose.Schema({
  tokenHash: { type: String, required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  shop: { type: String, required: true },
  usedAt: Date,
  expiresAt: { type: Date, required: true },
});
claimSchema.index({ tokenHash: 1 }, { unique: true });
claimSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 });

export const ShopifyInstallClaim = mongoose.models.ShopifyInstallClaim || mongoose.model('ShopifyInstallClaim', claimSchema);
