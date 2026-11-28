import mongoose from 'mongoose';
import { sha256 } from './crypto.js';
import { AppError, badRequest, conflict } from './errors.js';

const schema = new mongoose.Schema(
  {
    scope: { type: String, required: true },
    key: { type: String, required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    requestHash: { type: String, required: true },
    state: { type: String, enum: ['IN_PROGRESS', 'COMPLETED'], default: 'IN_PROGRESS' },
    responseStatus: Number,
    responseBody: mongoose.Schema.Types.Mixed,
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);
schema.index({ scope: 1, user: 1, key: 1 }, { unique: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const IdempotencyRecord = mongoose.models.IdempotencyRecord || mongoose.model('IdempotencyRecord', schema);

export function readIdempotencyKey(req, { required = true } = {}) {
  const key = req.get('Idempotency-Key');
  if (!key) {
    if (required) throw badRequest('IDEMPOTENCY_KEY_REQUIRED', 'Missing Idempotency-Key header.');
    return null;
  }
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw badRequest('IDEMPOTENCY_KEY_INVALID', 'Invalid Idempotency-Key header.');
  return key;
}

/**
 * Executes `fn` at most once per (scope, user, key). Replays the stored response for repeats with the
 * same payload; rejects reuse of a key with a different payload. Only successful (2xx) results are stored,
 * so a failed attempt can be retried with the same key.
 */
export async function runIdempotent({ scope, key, userId, payload }, fn) {
  const requestHash = sha256(JSON.stringify(payload ?? {}));
  let record;
  try {
    record = await IdempotencyRecord.create({
      scope,
      key,
      user: userId,
      requestHash,
      expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
    });
  } catch (e) {
    if (e?.code !== 11000) throw e;
    const existing = await IdempotencyRecord.findOne({ scope, user: userId, key });
    if (!existing) throw conflict('IDEMPOTENCY_RETRY', 'Please retry the request.');
    if (existing.requestHash !== requestHash) {
      throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This request key was already used for a different request.');
    }
    if (existing.state === 'COMPLETED') return { status: existing.responseStatus, body: existing.responseBody, replayed: true };
    throw conflict('REQUEST_IN_PROGRESS', 'This request is already being processed.');
  }
  try {
    const { status = 200, body } = await fn();
    await IdempotencyRecord.updateOne(
      { _id: record._id },
      { $set: { state: 'COMPLETED', responseStatus: status, responseBody: body } },
    );
    return { status, body, replayed: false };
  } catch (e) {
    await IdempotencyRecord.deleteOne({ _id: record._id });
    throw e;
  }
}
