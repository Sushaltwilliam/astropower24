/**
 * Incoming consultation calls that ring like a phone call, even when the app is closed or the phone is
 * locked: CallKit on iOS (woken by a VoIP push), a full-screen ringing notification on Android.
 * The native side (modules/ap24-call-service) shows the ringing screen and queues the astrologer's
 * choice; this file acts on it with the server once the app is running and signed in.
 */
import { requireOptionalNativeModule, type EventSubscription } from 'expo-modules-core';
import { router } from 'expo-router';
import { Alert, Platform } from 'react-native';
import { api } from './api';
import type { Consultation } from './types';

type CallAction = { consultationId: string; action: 'answer' | 'decline' | 'end' };
type CallModule = {
  getVoipToken(): string | null;
  endCall(consultationId: string): void;
  addListener(event: 'onCallAction', listener: (action: CallAction) => void): EventSubscription;
  addListener(event: 'onVoipToken', listener: (event: { token: string }) => void): EventSubscription;
};

const native = requireOptionalNativeModule<CallModule>('Ap24CallService');
const handled = new Set<string>();
let voipToken: string | null = null; // the token this phone last registered with the server

async function registerVoipToken(token: string | null | undefined) {
  if (Platform.OS !== 'ios' || !token || token === voipToken) return;
  await api('/me/push-token', { body: { token, platform: 'ios', provider: 'apns-voip' } });
  voipToken = token;
}

/** Sign-out: this phone must stop ringing for the account. */
export async function unregisterVoipToken() {
  const token = voipToken;
  voipToken = null;
  if (token) await api('/me/push-token/remove', { body: { token, platform: 'ios', provider: 'apns-voip' } }).catch(() => {});
}

/** Stop the ringing screen for a request handled in the app, or end the CallKit call when the consultation ends. */
export function endIncomingCall(consultationId: number | string) {
  native?.endCall(String(consultationId));
}

async function act({ consultationId: id, action }: CallAction) {
  if (!/^[0-9]+$/.test(id)) return;
  const key = `${id}:${action}`;
  if (handled.has(key)) return;
  handled.add(key);
  try {
    if (action === 'answer') {
      const c = await api<Consultation>(`/consultations/${id}/accept`, { method: 'POST' });
      // A CallerDesk phone call rings the astrologer's real phone next, so the CallKit call isn't needed.
      if (c.call_mode === 'phone') endIncomingCall(id);
      router.push(`/consult/${id}`);
    } else if (action === 'decline') {
      await api(`/consultations/${id}/reject`, { method: 'POST' });
    } else {
      await api(`/consultations/${id}/end`, { method: 'POST' });
    }
  } catch (e: any) {
    endIncomingCall(id);
    // A decline or hang-up that comes too late (the request was already missed or ended) needs no message.
    if (action === 'answer') Alert.alert('Could not connect the call', e?.message || 'Please try again.');
  }
}

/** Run while an astrologer is signed in. Returns a cleanup function. */
export function startIncomingCalls(): () => void {
  if (!native) return () => {};
  const subscriptions: EventSubscription[] = [];
  if (Platform.OS === 'ios') {
    registerVoipToken(native.getVoipToken()).catch(() => {});
    subscriptions.push(native.addListener('onVoipToken', (event) => { registerVoipToken(event.token).catch(() => {}); }));
  }
  // Adding the listener also delivers choices made before the app was running (answered from the lock screen).
  subscriptions.push(native.addListener('onCallAction', (action) => { void act(action); }));
  return () => subscriptions.forEach((s) => s.remove());
}
