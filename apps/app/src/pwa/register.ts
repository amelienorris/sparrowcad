import { useSyncExternalStore } from 'react';
import { UPDATE_MESSAGE } from './precache';

/**
 * Installs the browser app's service worker and tracks two things the UI
 * shows: a waiting update, and whether the browser offers to install the app.
 * Does nothing in the desktop shell or the dev server.
 */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let waiting: ServiceWorker | null = null;
let installPrompt: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function registerApp() {
  if (!import.meta.env.PROD || '__TAURI_INTERNALS__' in window) return;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e as InstallPrompt;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    emit();
  });
  if (!('serviceWorker' in navigator)) return;
  void navigator.serviceWorker.register('./sw.js').then((reg) => {
    const track = (w: ServiceWorker | null) => {
      if (!w) return;
      const check = () => {
        // A worker that installs while another controls the page is an update.
        if (w.state === 'installed' && navigator.serviceWorker.controller) {
          waiting = w;
          emit();
        }
      };
      check();
      w.addEventListener('statechange', check);
    };
    track(reg.waiting);
    reg.addEventListener('updatefound', () => track(reg.installing));
  });
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!waiting || reloading) return;
    reloading = true;
    location.reload();
  });
}

/** Switches to the waiting version; the page reloads once it takes over. */
export function applyUpdate() {
  waiting?.postMessage(UPDATE_MESSAGE);
}

/** Shows the browser's install dialog. */
export async function install() {
  const p = installPrompt;
  if (!p) return;
  await p.prompt();
  await p.userChoice;
  installPrompt = null;
  emit();
}

export const useUpdateReady = () => useSyncExternalStore(subscribe, () => !!waiting);
export const useCanInstall = () => useSyncExternalStore(subscribe, () => !!installPrompt);
