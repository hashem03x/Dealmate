import { createAdapter } from '@socket.io/mongo-adapter';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import { config } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { userFromAccessToken } from '../../middleware/auth.js';

let io = null;
const ADAPTER_COLLECTION = 'socketio_adapter_events';

/**
 * Socket.IO is a delivery optimisation only: every notification is persisted first and clients
 * re-fetch on reconnect, so missed events are never lost.
 *
 * Multi-instance: with REALTIME_ADAPTER=mongo, events emitted on one instance reach sockets connected to
 * any other instance through a MongoDB change stream on a capped collection (needs the replica set
 * DealMate already requires). Load balancers still need sticky sessions for the HTTP long-polling
 * transport, or clients can be restricted to WebSocket — the web app does the latter, which is also what
 * Vercel requires (no sticky sessions; each WebSocket stays on one function instance).
 */
export async function attachRealtime(httpServer) {
  createGateway(httpServer);
  await setupAdapter();
  logger.info({ adapter: config.REALTIME_ADAPTER }, 'Realtime gateway attached');
  return io;
}

/**
 * Serverless variant (Vercel): the Socket.IO server must be attached synchronously, before the module's
 * default export is handed to the runtime, but the database is only connected on first use. The returned
 * `ready()` connects (via `initialize`) and installs the cross-instance adapter once; it gates every
 * Engine.IO handshake and should also gate HTTP requests, so an instance that only serves the REST API
 * still fans its emits out to sockets held by other instances.
 */
export function attachRealtimeLazily(httpServer, initialize) {
  let pending = null;
  const ready = () =>
    (pending ??= (async () => {
      await initialize();
      await setupAdapter();
      logger.info({ adapter: config.REALTIME_ADAPTER, serverless: true }, 'Realtime gateway attached');
    })().catch((err) => {
      pending = null; // retry on the next handshake/request
      throw err;
    }));
  // Gate at the Engine.IO handshake, before any Socket object exists: a Socket keeps a reference to the
  // adapter present when it was constructed, so installing the adapter during a namespace middleware
  // would leave that socket's rooms in the old in-memory adapter (it would never receive broadcasts).
  // On failure the handshake is refused and the client retries with its normal reconnection backoff.
  createGateway(httpServer, {
    allowRequest: (_req, callback) =>
      ready().then(
        () => callback(null, true),
        (err) => {
          logger.error({ err }, 'Realtime initialisation failed');
          callback('Service unavailable', false);
        },
      ),
  });
  return ready;
}

async function setupAdapter() {
  if (config.REALTIME_ADAPTER !== 'mongo') return;
  const db = mongoose.connection.db;
  try {
    await db.createCollection(ADAPTER_COLLECTION, { capped: true, size: 5 * 1024 * 1024 });
  } catch (err) {
    if (err?.codeName !== 'NamespaceExists') throw err;
  }
  io.adapter(createAdapter(db.collection(ADAPTER_COLLECTION)));
}

function createGateway(httpServer, extraOptions = {}) {
  io = new Server(httpServer, {
    path: '/socket.io',
    cors: { origin: config.corsOrigins, credentials: true },
    serveClient: false,
    ...extraOptions,
  });

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (token) {
      const user = await userFromAccessToken(token).catch(() => null);
      if (user) socket.data.userId = String(user._id);
    }
    next();
  });

  io.on('connection', (socket) => {
    if (socket.data.userId) socket.join(`user:${socket.data.userId}`);
    // Group rooms carry only public progress data, so anyone may follow a group page.
    socket.on('group:watch', (groupId) => {
      if (typeof groupId === 'string' && mongoose.isValidObjectId(groupId)) socket.join(`group:${groupId}`);
    });
    socket.on('group:unwatch', (groupId) => {
      if (typeof groupId === 'string') socket.leave(`group:${groupId}`);
    });
  });
}

export function emitToUser(userId, event, payload) {
  io?.to(`user:${userId}`).emit(event, payload);
}

export function emitToGroup(groupId, event, payload) {
  io?.to(`group:${groupId}`).emit(event, payload);
}

export function closeRealtime() {
  io?.close();
  io = null;
}
