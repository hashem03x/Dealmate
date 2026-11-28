import { api } from '../services/api';
import { isIOS, isStandalone } from './pwa';

/**
 * Web Push subscription (VAPID). Permission is requested only from an explicit button press.
 * On iOS, Safari supports web push only for apps installed to the home screen (iOS 16.4+).
 */
export type PushSupport = 'supported' | 'unsupported' | 'ios-needs-install';

export function pushSupport(): PushSupport {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return isIOS() && !isStandalone() ? 'ios-needs-install' : 'unsupported';
  }
  if (isIOS() && !isStandalone()) return 'ios-needs-install';
  return 'supported';
}

function urlBase64ToUint8Array(base64: string) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'supported') return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

export async function pushConfigured(): Promise<{ enabled: boolean; publicKey: string | null }> {
  return api('/push/config');
}

/** Must be called from a user gesture. Returns the resulting permission. */
export async function enablePush(): Promise<NotificationPermission> {
  const cfg = await pushConfigured();
  if (!cfg.enabled || !cfg.publicKey) throw new Error('not-configured');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission;
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(cfg.publicKey) }));
  const json = sub.toJSON();
  await api('/push/subscriptions', { body: { endpoint: json.endpoint, keys: json.keys } });
  return permission;
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await api('/push/subscriptions', { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => undefined);
  await sub.unsubscribe();
}
