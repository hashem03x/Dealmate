import { useSyncExternalStore } from 'react';

/**
 * PWA runtime: service worker registration + update detection, install prompt state, online state.
 * Implemented as tiny external stores so any component can subscribe without extra libraries.
 */

type Listener = () => void;
function store<T>(initial: T) {
  let value = initial;
  const listeners = new Set<Listener>();
  return {
    get: () => value,
    set: (v: T) => {
      value = v;
      for (const l of listeners) l();
    },
    subscribe: (l: Listener) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

// ---------------------------------------------------------------- platform detection
export const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

/** iPhone/iPad (iPadOS reports itself as Mac with touch). */
export const isIOS = () =>
  typeof navigator !== 'undefined' && (/iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

/** Installing on iOS requires Safari's own Share menu (other iOS browsers can't add to home screen reliably). */
export const isIOSSafari = () => isIOS() && /safari/i.test(navigator.userAgent) && !/crios|fxios|edgios|opios/i.test(navigator.userAgent);

// ---------------------------------------------------------------- service worker + updates
const updateReady = store<ServiceWorker | null>(null);

export function registerServiceWorker() {
  // Production only: in development Vite serves unbundled modules and caching would get in the way.
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      const track = (worker: ServiceWorker | null) => {
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          // A new worker is installed while an old one controls the page → ask the user to update.
          if (worker.state === 'installed' && navigator.serviceWorker.controller) updateReady.set(worker);
        });
      };
      if (reg.waiting && navigator.serviceWorker.controller) updateReady.set(reg.waiting);
      track(reg.installing);
      reg.addEventListener('updatefound', () => track(reg.installing));
      // Check for a new version when the app returns to the foreground (installed apps rarely reload).
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => undefined);
      });
    } catch {
      /* registration failures leave the site working as a normal web app */
    }
  });
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
}

export function useUpdateReady() {
  return useSyncExternalStore(updateReady.subscribe, updateReady.get, () => null);
}
export function applyUpdate() {
  updateReady.get()?.postMessage('SKIP_WAITING');
}

// ---------------------------------------------------------------- install prompt
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
const deferredPrompt = store<BeforeInstallPromptEvent | null>(null);
const installed = store<boolean>(false);

const DISMISS_KEY = 'dm_install_dismissed_at';
const ENGAGE_KEY = 'dm_engagement';
const DISMISS_DAYS = 21;
const MIN_ENGAGEMENT = 2;

const readNum = (k: string) => {
  try {
    return Number(localStorage.getItem(k) ?? 0) || 0;
  } catch {
    return 0;
  }
};
const writeNum = (k: string, v: number) => {
  try {
    localStorage.setItem(k, String(v));
  } catch {
    /* ignore */
  }
};

/** Call once at startup (before React) so the early `beforeinstallprompt` event isn't missed. */
export function captureInstallPrompt() {
  installed.set(isStandalone());
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we show our own, non-intrusive banner instead of the browser mini-infobar
    deferredPrompt.set(e as BeforeInstallPromptEvent);
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt.set(null);
    installed.set(true);
  });
}

/** Meaningful engagement (viewing a group, joining, creating) — the banner never shows on a first look. */
export function recordEngagement() {
  writeNum(ENGAGE_KEY, readNum(ENGAGE_KEY) + 1);
}

export function dismissInstall() {
  writeNum(DISMISS_KEY, Date.now());
  deferredPrompt.set(deferredPrompt.get()); // notify subscribers
}

export async function promptInstall(): Promise<boolean> {
  const e = deferredPrompt.get();
  if (!e) return false;
  await e.prompt();
  const { outcome } = await e.userChoice;
  deferredPrompt.set(null); // the event can only be used once
  if (outcome === 'dismissed') writeNum(DISMISS_KEY, Date.now());
  return outcome === 'accepted';
}

export interface InstallState {
  installed: boolean;
  /** Native prompt available (Chromium browsers: Android Chrome/Edge/Samsung, desktop Chrome/Edge). */
  canPrompt: boolean;
  /** iOS Safari: only manual "Add to Home Screen" is possible. */
  iosManual: boolean;
  /** Whether the unsolicited banner may be shown now. */
  showBanner: boolean;
}

function computeInstallState(): InstallState {
  const isInstalled = installed.get();
  const canPrompt = !isInstalled && Boolean(deferredPrompt.get());
  const iosManual = !isInstalled && isIOSSafari();
  const recentlyDismissed = Date.now() - readNum(DISMISS_KEY) < DISMISS_DAYS * 86400_000;
  const engaged = readNum(ENGAGE_KEY) >= MIN_ENGAGEMENT;
  return { installed: isInstalled, canPrompt, iosManual, showBanner: (canPrompt || iosManual) && engaged && !recentlyDismissed };
}

let cached = computeInstallState();
const recompute = () => {
  const next = computeInstallState();
  if (JSON.stringify(next) !== JSON.stringify(cached)) cached = next;
  return cached;
};
const subscribeInstall = (l: Listener) => {
  const a = deferredPrompt.subscribe(l);
  const b = installed.subscribe(l);
  return () => {
    a();
    b();
  };
};
export function useInstallState(): InstallState {
  return useSyncExternalStore(subscribeInstall, recompute, () => cached);
}

// ---------------------------------------------------------------- online state
const subscribeOnline = (l: Listener) => {
  window.addEventListener('online', l);
  window.addEventListener('offline', l);
  return () => {
    window.removeEventListener('online', l);
    window.removeEventListener('offline', l);
  };
};
export function useOnline() {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}
