import { assertAdapter } from './contract.js';

const adapters = new Map();

export function registerAdapter(adapter) {
  adapters.set(adapter.platform, assertAdapter(adapter));
}

export function getAdapter(platform) {
  return adapters.get(platform) ?? null;
}

export function unregisterAdapter(platform) {
  adapters.delete(platform);
}

export function listPlatforms() {
  return [...adapters.keys()];
}
