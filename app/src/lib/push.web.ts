import { api } from './api';

export type PushState = { enabled: boolean; message: string; blocked?: boolean };

const supported = () => typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
const OPT_OUT = 'ap24_push_disabled';

export async function pushState(): Promise<PushState> {
  if (!supported()) return { enabled: false, message: 'This browser does not support push notifications.' };
  const registration = await navigator.serviceWorker.getRegistration('/push-worker.js');
  const subscription = await registration?.pushManager.getSubscription();
  return { enabled: Notification.permission === 'granted' && !!subscription,
    message: Notification.permission === 'denied' ? 'Blocked. Allow them in browser settings.'
      : subscription ? 'Notifications are enabled in this browser.' : 'Get consultation requests and account updates, even when this tab is closed.' };
}

export async function registerForPush(requestPermission = false): Promise<PushState> {
  if (!supported()) return pushState();
  try {
    if (requestPermission) localStorage.removeItem(OPT_OUT);
    else if (localStorage.getItem(OPT_OUT)) return pushState();
    // Browsers require the permission request to follow a user gesture.
    if (Notification.permission !== 'granted') {
      if (!requestPermission) return pushState();
      if (await Notification.requestPermission() !== 'granted') return pushState();
    }
    const info = await api<{ web_available: boolean; web_public_key: string; enabled: boolean }>('/me/notifications');
    if (!info.enabled || !info.web_available) return { enabled: false, message: 'Browser notifications are not available yet.' };
    const registration = await navigator.serviceWorker.register('/push-worker.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    const key = info.web_public_key.replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(key + '='.repeat((4 - key.length % 4) % 4)), c => c.charCodeAt(0));
    const subscription = await registration.pushManager.getSubscription()
      ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
    await api('/me/browser-push', { body: subscription.toJSON() });
    return pushState();
  } catch (e: any) {
    return { enabled: false, message: e.message || 'Could not enable notifications. Please try again.' };
  }
}

export async function unregisterPush(): Promise<void> {
  if (!supported()) return;
  const registration = await navigator.serviceWorker.getRegistration('/push-worker.js');
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;
  // Browser-side unsubscribe also stops delivery if logout happens while offline.
  await api('/me/browser-push/remove', { body: { endpoint: subscription.endpoint } }).catch(() => {});
  await subscription.unsubscribe();
}

export function listenForTaps(): () => void { return () => {}; }

export async function disablePush(): Promise<void> {
  localStorage.setItem(OPT_OUT, '1');
  await unregisterPush();
}
