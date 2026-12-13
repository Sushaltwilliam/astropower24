/** Device push registration. Android uses FCM; iOS can use a configured Expo project. */
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';
import { Platform } from 'react-native';
import { api, getToken } from './api';

export type PushState = { enabled: boolean; message: string; blocked?: boolean };
// 'fcm-call': this app version also turns call requests into a ringing screen (see incoming-calls.ts).
type Registration = { token: string; provider: 'fcm' | 'fcm-call' | 'expo'; platform: 'android' | 'ios' };
const KEY = 'ap24_push_registration';
const OPT_OUT = 'ap24_push_disabled';
let registered: Registration | null = null;

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export async function pushState(): Promise<PushState> {
  const { status } = await Notifications.getPermissionsAsync();
  if (status === 'denied') return { enabled: false, blocked: true, message: 'Blocked. Allow them in phone settings.' };
  return { enabled: status === 'granted' && !!registered,
    message: registered ? 'Notifications are enabled on this device.' : 'Get consultation requests and account updates when the app is in the background.' };
}

export async function registerForPush(requestPermission = false): Promise<PushState> {
  if (!getToken()) return { enabled: false, message: 'Sign in to enable notifications.' };
  try {
    if (requestPermission) await SecureStore.deleteItemAsync(OPT_OUT);
    else if (await SecureStore.getItemAsync(OPT_OUT)) return pushState();
    const info = await api<{ enabled: boolean; android_available: boolean }>('/me/notifications');
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!info.enabled || (Platform.OS === 'android' ? !info.android_available : !projectId)) {
      return { enabled: false, message: 'Notifications are not available for this app version yet.' };
    }
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('requests', {
        name: 'Consultation requests', importance: AndroidImportance.MAX, sound: 'default', vibrationPattern: [0, 400, 200, 400],
      });
      await Notifications.setNotificationChannelAsync('default', { name: 'Updates', importance: AndroidImportance.DEFAULT });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted' && requestPermission) status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return pushState();
    const native = Platform.OS === 'android';
    const token = native ? (await Notifications.getDevicePushTokenAsync()).data
      : (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    const registration: Registration = { token: String(token), provider: native ? 'fcm-call' : 'expo', platform: native ? 'android' : 'ios' };
    await api('/me/push-token', { body: registration });
    registered = registration;
    await SecureStore.setItemAsync(KEY, JSON.stringify(registration));
    return pushState();
  } catch (e: any) {
    return { enabled: false, message: e.message || 'Could not enable notifications. Please try again.' };
  }
}

export async function unregisterPush(): Promise<void> {
  const saved = registered ?? await SecureStore.getItemAsync(KEY).then(v => v ? JSON.parse(v) as Registration : null).catch(() => null);
  registered = null;
  if (saved) await api('/me/push-token/remove', { body: saved }).catch(() => {});
  await SecureStore.deleteItemAsync(KEY).catch(() => {});
}

export async function disablePush(): Promise<void> {
  await SecureStore.setItemAsync(OPT_OUT, '1');
  await unregisterPush();
}

export function listenForTaps(): () => void {
  const open = (r: Notifications.NotificationResponse | null) => {
    const url = r?.notification.request.content.data?.url;
    if (typeof url === 'string' && url.startsWith('/') && !url.startsWith('//')) {
      router.push(url as any);
      void Notifications.clearLastNotificationResponseAsync();
    }
  };
  Notifications.getLastNotificationResponseAsync().then(open).catch(() => {});
  const tap = Notifications.addNotificationResponseReceivedListener(open);
  const rotation = Notifications.addPushTokenListener(async token => {
    if (!getToken() || Platform.OS !== 'android' || await SecureStore.getItemAsync(OPT_OUT)) return;
    const registration: Registration = { token: String(token.data), provider: 'fcm', platform: 'android' };
    try {
      await api('/me/push-token', { body: registration });
      if (registered && registered.token !== registration.token) await api('/me/push-token/remove', { body: registered }).catch(() => {});
      registered = registration;
      await SecureStore.setItemAsync(KEY, JSON.stringify(registration));
    } catch {}
  });
  return () => { tap.remove(); rotation.remove(); };
}
