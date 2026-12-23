import { useEffect, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

type InstallListener = () => void;

interface PWAInstallSnapshot {
  deferredPrompt: BeforeInstallPromptEvent | null;
  isInstalled: boolean;
}

const listeners = new Set<InstallListener>();
let initialized = false;
let state: PWAInstallSnapshot = {
  deferredPrompt: null,
  isInstalled: false,
};

function notify() {
  listeners.forEach((listener) => listener());
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true
    );
  } catch {
    return false;
  }
}

/**
 * Attaches global PWA install event listeners once at module boot so
 * `beforeinstallprompt` is never missed while auth/data views are loading.
 */
export function initPWAInstallCapture(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  state = {
    deferredPrompt: null,
    isInstalled: detectStandalone(),
  };

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    state = {
      ...state,
      deferredPrompt: e as BeforeInstallPromptEvent,
    };
    notify();
  });

  window.addEventListener('appinstalled', () => {
    state = {
      deferredPrompt: null,
      isInstalled: true,
    };
    notify();
  });

  try {
    const mq = window.matchMedia('(display-mode: standalone)');
    const onDisplayModeChange = (event: MediaQueryListEvent) => {
      if (event.matches && !state.isInstalled) {
        state = {
          deferredPrompt: null,
          isInstalled: true,
        };
        notify();
      }
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onDisplayModeChange);
    }
  } catch {
    // ignore older browser matchMedia limitations
  }
}

export type InstallBrowser =
  | 'safari'
  | 'chrome'
  | 'edge'
  | 'firefox'
  | 'samsung'
  | 'other';

export type InstallPlatform = 'ios' | 'android' | 'desktop';

export function detectIOSDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent.toLowerCase();
  const isClassicIOS = /iphone|ipad|ipod/.test(ua);
  const isIPadOS =
    window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1;
  return isClassicIOS || isIPadOS;
}

export function detectAndroidDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return /android/.test(window.navigator.userAgent.toLowerCase());
}

export function detectInstallPlatform(): InstallPlatform {
  if (detectIOSDevice()) return 'ios';
  if (detectAndroidDevice()) return 'android';
  return 'desktop';
}

export function detectInstallBrowser(
  userAgent: string = typeof window !== 'undefined' ? window.navigator.userAgent : ''
): InstallBrowser {
  const ua = userAgent.toLowerCase();
  if (!ua) return 'other';
  if (ua.includes('samsungbrowser')) return 'samsung';
  if (ua.includes('edg/') || ua.includes('edga/') || ua.includes('edgios/')) return 'edge';
  if (ua.includes('firefox') || ua.includes('fxios')) return 'firefox';
  if (ua.includes('chrome') || ua.includes('crios')) return 'chrome';
  if (ua.includes('safari')) return 'safari';
  return 'other';
}

export function detectPromptSupport(): boolean {
  if (typeof window === 'undefined') return false;
  return 'onbeforeinstallprompt' in window;
}

export function detectInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function getInstallAppUrl(): string {
  if (typeof window === 'undefined') return '';
  return `${window.location.origin}/`;
}

// Capture immediately on first import (imported in src/main.tsx before React renders).
initPWAInstallCapture();

export type InstallResult = 'accepted' | 'dismissed' | 'unavailable';

export async function triggerNativeInstall(): Promise<InstallResult> {
  const promptEvent = state.deferredPrompt;
  if (!promptEvent) return 'unavailable';

  // BeforeInstallPromptEvent is single-use: clear immediately so a second click
  // never calls prompt() on a consumed event and throws InvalidStateError.
  state = {
    ...state,
    deferredPrompt: null,
  };
  notify();

  try {
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      state = {
        deferredPrompt: null,
        isInstalled: true,
      };
      notify();
      return 'accepted';
    }
    return 'dismissed';
  } catch {
    return 'unavailable';
  }
}

export function usePWAInstall() {
  initPWAInstallCapture();

  const [, setVersion] = useState(0);

  useEffect(() => {
    const onChange = () => setVersion((v) => v + 1);
    listeners.add(onChange);
    // Sync standalone status once mounted in case it changed before subscription
    const standalone = detectStandalone();
    if (standalone && !state.isInstalled) {
      state = { deferredPrompt: null, isInstalled: true };
      onChange();
    }
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  const install = async (): Promise<boolean> => {
    const result = await triggerNativeInstall();
    return result === 'accepted';
  };

  return {
    isInstallable: Boolean(state.deferredPrompt),
    isInstalled: state.isInstalled,
    isPromptSupported: detectPromptSupport(),
    isIOS: detectIOSDevice(),
    isAndroid: detectAndroidDevice(),
    platform: detectInstallPlatform(),
    browser: detectInstallBrowser(),
    isInIframe: detectInIframe(),
    installUrl: getInstallAppUrl(),
    install,
  };
}
