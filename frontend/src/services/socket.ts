import { io, type ManagerOptions, type Socket, type SocketOptions } from 'socket.io-client';
import { API_ORIGIN, getAccessToken } from './api';

let socket: Socket | null = null;
const watched = new Map<string, number>();

/** Real-time is an enhancement: every notification is persisted and queries refetch on reconnect. */
export function getSocket(): Socket {
  if (!socket) {
    // Connect to the API origin, not the page origin (the app and API are separate deployments).
    // WebSocket only: Vercel has no sticky sessions, so HTTP long-polling would hit a different instance
    // on each poll. Connections are capped at the function's max duration; the client reconnects itself
    // and queries are refetched on reconnect (see useNotifications).
    const opts: Partial<ManagerOptions & SocketOptions> = {
      path: '/socket.io',
      transports: ['websocket'],
      autoConnect: false,
      auth: (cb) => cb({ token: getAccessToken() }),
    };
    socket = API_ORIGIN ? io(API_ORIGIN, opts) : io(opts);
    socket.on('connect', () => {
      for (const id of watched.keys()) socket?.emit('group:watch', id);
    });
  }
  return socket;
}

export function connectSocket() {
  const s = getSocket();
  if (s.connected) s.disconnect();
  s.connect();
}

export function disconnectSocket() {
  socket?.disconnect();
}

export function watchGroup(id: string) {
  const s = getSocket();
  if (!s.connected) s.connect();
  watched.set(id, (watched.get(id) ?? 0) + 1);
  s.emit('group:watch', id);
  return () => {
    const n = (watched.get(id) ?? 1) - 1;
    if (n <= 0) {
      watched.delete(id);
      s.emit('group:unwatch', id);
    } else watched.set(id, n);
  };
}
