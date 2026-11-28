import mongoose from 'mongoose';

/** Signed-request nonces seen within the signature validity window (replay protection). */
const schema = new mongoose.Schema({ _id: String, expiresAt: { type: Date, required: true } }, { versionKey: false });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const UsedNonce = mongoose.models.UsedNonce || mongoose.model('UsedNonce', schema);

/** Returns false if the nonce was already used (replay). */
export async function consumeNonce(scope, nonce, ttlMs = 15 * 60_000) {
  try {
    await UsedNonce.create({ _id: `${scope}:${nonce}`, expiresAt: new Date(Date.now() + ttlMs) });
    return true;
  } catch (err) {
    if (err?.code === 11000) return false;
    throw err;
  }
}
