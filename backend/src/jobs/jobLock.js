import crypto from 'node:crypto';
import mongoose from 'mongoose';

/**
 * Cluster-wide job leases stored in MongoDB. A job runs only on the instance that atomically takes
 * its lease; the lease expires on its own if that instance dies mid-run.
 */
const schema = new mongoose.Schema(
  {
    _id: { type: String }, // job name
    owner: String,
    lockedUntil: Date,
    lastRunAt: Date,
  },
  { versionKey: false },
);
export const JobLock = mongoose.models.JobLock || mongoose.model('JobLock', schema);

const INSTANCE = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;

export async function acquireLease(name, { leaseMs, minIntervalMs = 0, now = new Date() }) {
  const lastRunBefore = new Date(now.getTime() - minIntervalMs);
  try {
    const doc = await JobLock.findOneAndUpdate(
      {
        _id: name,
        $and: [
          { $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }] },
          { $or: [{ lastRunAt: null }, { lastRunAt: { $lte: lastRunBefore } }] },
        ],
      },
      { $set: { owner: INSTANCE, lockedUntil: new Date(now.getTime() + leaseMs) } },
      { upsert: true, returnDocument: 'after' },
    );
    return doc?.owner === INSTANCE;
  } catch (err) {
    // Duplicate key on upsert = another instance holds the lease.
    if (err?.code === 11000) return false;
    throw err;
  }
}

export async function releaseLease(name) {
  await JobLock.updateOne({ _id: name, owner: INSTANCE }, { $set: { lockedUntil: null, lastRunAt: new Date() } });
}

/** Runs `fn` if this instance obtains the lease. Returns { ran, result }. */
export async function runExclusive(name, opts, fn) {
  if (!(await acquireLease(name, opts))) return { ran: false };
  try {
    return { ran: true, result: await fn() };
  } finally {
    await releaseLease(name);
  }
}

export const instanceId = () => INSTANCE;
