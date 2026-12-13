import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { API_URL } from './api';

/**
 * Uncaught errors are sent to the server (POST /app-crash) before the app falls over, so a crash
 * on a customer's phone shows up in the admin activity log with its stack trace instead of
 * being a mystery. Uses plain fetch so a broken API client can't recurse into itself.
 */
let lastSent = 0;

export function reportCrash(error: unknown, fatal = true, screen = '') {
  const now = Date.now();
  if (now - lastSent < 5000) return; // one report per burst
  lastSent = now;
  const e = error instanceof Error ? error : new Error(String(error));
  const body = {
    message: `${e.name}: ${e.message}`.slice(0, 500),
    stack: (e.stack || '').slice(0, 4000),
    platform: `${Platform.OS} ${Platform.Version}`,
    version: Constants.expoConfig?.version || '',
    screen,
    fatal,
  };
  try {
    fetch(`${API_URL}/app-crash`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
  } catch {}
}

/** Install once at launch. Keeps the platform's own handler so behaviour is otherwise unchanged. */
export function installCrashReporting() {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined') return;
    window.addEventListener('error', (ev) => reportCrash(ev.error || ev.message, false, window.location.pathname));
    window.addEventListener('unhandledrejection', (ev) => reportCrash(ev.reason, false, window.location.pathname));
    return;
  }
  const utils = (globalThis as any).ErrorUtils;
  if (!utils?.setGlobalHandler) return;
  const previous = utils.getGlobalHandler?.();
  utils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
    reportCrash(error, !!isFatal);
    previous?.(error, isFatal);
  });
}
