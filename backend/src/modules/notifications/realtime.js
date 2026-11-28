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
 * transport, or clients can be restricted to WebSocket.
 */
export async function attachRealtime(httpServer) {
  io = new Server(httpServer, {
    path: '/socket.io',
    cors: { origin: config.corsOrigins, credentials: true },
    serveClient: false,
  });

  if (config.REALTIME_ADAPTER === 'mongo') {
    const db = mongoose.connection.db;
    try {
      await db.createCollection(ADAPTER_COLLECTION, { capped: true, size: 5 * 1024 * 1024 });
    } catch (err) {
      if (err?.codeName !== 'NamespaceExists') throw err;
    }
    io.adapter(createAdapter(db.collection(ADAPTER_COLLECTION)));
  }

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

  logger.info({ adapter: config.REALTIME_ADAPTER }, 'Realtime gateway attached');
  return io;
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
