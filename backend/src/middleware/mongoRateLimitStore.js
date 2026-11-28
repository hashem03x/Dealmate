import mongoose from 'mongoose';

/**
 * Shared fixed-window rate-limit store for express-rate-limit, backed by MongoDB so every API instance
 * sees the same counters. Each (key, window) is one document incremented atomically; a TTL index
 * removes expired windows.
 */
const schema = new mongoose.Schema({ _id: String, hits: Number, expiresAt: Date }, { versionKey: false });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const RateLimitHit = mongoose.models.RateLimitHit || mongoose.model('RateLimitHit', schema);

export class MongoRateLimitStore {
  constructor({ prefix }) {
    this.prefix = prefix;
    this.localKeys = false;
  }

  init(options) {
    this.windowMs = options.windowMs;
  }

  #doc(key) {
    const windowStart = Math.floor(Date.now() / this.windowMs) * this.windowMs;
    return { id: `${this.prefix}:${key}:${windowStart}`, resetTime: new Date(windowStart + this.windowMs) };
  }

  async increment(key) {
    const { id, resetTime } = this.#doc(key);
    const doc = await RateLimitHit.findOneAndUpdate(
      { _id: id },
      { $inc: { hits: 1 }, $setOnInsert: { expiresAt: new Date(resetTime.getTime() + 60_000) } },
      { upsert: true, returnDocument: 'after' },
    );
    return { totalHits: doc.hits, resetTime };
  }

  async decrement(key) {
    await RateLimitHit.updateOne({ _id: this.#doc(key).id }, { $inc: { hits: -1 } });
  }

  async resetKey(key) {
    await RateLimitHit.deleteOne({ _id: this.#doc(key).id });
  }

  async get(key) {
    const { id, resetTime } = this.#doc(key);
    const doc = await RateLimitHit.findById(id);
    return doc ? { totalHits: doc.hits, resetTime } : undefined;
  }
}
