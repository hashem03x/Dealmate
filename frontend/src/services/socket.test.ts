import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (...args: unknown[]) => void;
const fakeSocket = {
  connected: false,
  handlers: new Map<string, Handler[]>(),
  on(event: string, fn: Handler) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]);
    return this;
  },
  connect: vi.fn(function (this: { connected: boolean }) {
    this.connected = true;
  }),
  disconnect: vi.fn(function (this: { connected: boolean }) {
    this.connected = false;
  }),
  emit: vi.fn(),
};
const ioMock = vi.fn((..._args: unknown[]) => fakeSocket);
vi.mock('socket.io-client', () => ({ io: (...args: unknown[]) => ioMock(...args) }));

describe('socket client', () => {
  beforeEach(() => {
    vi.resetModules();
    ioMock.mockClear();
    fakeSocket.connected = false;
    fakeSocket.handlers.clear();
  });

  it('connects to the API origin over WebSocket, not to the page origin', async () => {
    vi.stubEnv('VITE_DEV_API_ORIGIN', 'https://dealmatebackend-one.vercel.app');
    const { getSocket } = await import('./socket');
    getSocket();
    expect(ioMock).toHaveBeenCalledTimes(1);
    const [origin, opts] = ioMock.mock.calls[0] as [string, Record<string, unknown>];
    expect(origin).toBe('https://dealmatebackend-one.vercel.app');
    expect(opts).toMatchObject({ path: '/socket.io', transports: ['websocket'], autoConnect: false });
    vi.unstubAllEnvs();
  });

  it('falls back to the page origin (dev proxy) when no API origin is configured', async () => {
    vi.stubEnv('VITE_DEV_API_ORIGIN', '');
    const { getSocket } = await import('./socket');
    getSocket();
    expect(typeof ioMock.mock.calls[0][0]).toBe('object'); // io(opts): same origin
    vi.unstubAllEnvs();
  });

  it('creates a single socket however often the app connects or watches groups', async () => {
    vi.stubEnv('VITE_DEV_API_ORIGIN', 'https://dealmatebackend-one.vercel.app');
    const { connectSocket, getSocket, watchGroup } = await import('./socket');
    connectSocket();
    connectSocket();
    const stop = watchGroup('g1');
    watchGroup('g2');
    getSocket();
    expect(ioMock).toHaveBeenCalledTimes(1);
    // Re-joins watched group rooms after every (re)connect.
    fakeSocket.emit.mockClear();
    for (const fn of fakeSocket.handlers.get('connect') ?? []) fn();
    expect(fakeSocket.emit).toHaveBeenCalledWith('group:watch', 'g1');
    expect(fakeSocket.emit).toHaveBeenCalledWith('group:watch', 'g2');
    stop();
    expect(fakeSocket.emit).toHaveBeenCalledWith('group:unwatch', 'g1');
    vi.unstubAllEnvs();
  });
});
