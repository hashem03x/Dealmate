import mongoose from 'mongoose';
import { config } from './env.js';
import { logger } from './logger.js';

mongoose.set('strictQuery', true);

let replicaSet = false;

export async function connectDatabase(uri = config.MONGODB_URI) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  replicaSet = Boolean(hello.setName);
  if (!replicaSet && config.MONGODB_REQUIRE_REPLICA_SET) {
    throw new Error(
      'MongoDB is not running as a replica set. DealMate requires transactions for reservations and order orchestration. ' +
        'Run `npm run dev:db` for a local replica set, or use a replica-set/Atlas URI.',
    );
  }
  logger.info({ replicaSet: hello.setName ?? null }, 'MongoDB connected');
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
  return mongoose.connection;
}

export function supportsTransactions() {
  return replicaSet;
}

/**
 * Runs `fn(session)` inside a MongoDB transaction. Retries on transient write conflicts.
 */
export async function withTransaction(fn) {
  if (!replicaSet) throw new Error('Transactions require a MongoDB replica set');
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
}
