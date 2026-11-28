/**
 * Local development database: a single-node MongoDB replica set (transactions enabled), persisted in
 * ./.dev-db. Uses mongodb-memory-server's downloaded mongod binary, so no MongoDB install is needed.
 *
 *   npm run dev:db      → prints the MONGODB_URI to put in .env
 */
import fs from 'node:fs';
import path from 'node:path';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const dbPath = path.resolve('.dev-db');
fs.mkdirSync(dbPath, { recursive: true });

const replSet = await MongoMemoryReplSet.create({
  replSet: { name: 'rs0', count: 1, storageEngine: 'wiredTiger' },
  instanceOpts: [{ port: 27017, dbPath }],
});

console.log('\nLocal MongoDB replica set running.');
console.log(`MONGODB_URI=${replSet.getUri('dealmate')}\n`);
console.log('Press Ctrl+C to stop. Data is kept in', dbPath);

const stop = async () => {
  await replSet.stop({ doCleanup: false });
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
