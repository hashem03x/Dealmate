import { MongoMemoryReplSet } from 'mongodb-memory-server';

let replSet;

/** Real MongoDB (single-node replica set) so transactions and unique indexes behave as in production. */
export async function setup({ provide }) {
  // Generous start-up timeout: a busy machine can take more than the 10 s default to start mongod.
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' }, instanceOpts: [{ launchTimeout: 60_000 }] });
  provide('mongoUri', replSet.getUri());
}

export async function teardown() {
  await replSet?.stop();
}
