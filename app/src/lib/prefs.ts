import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/** Small on-device preferences that must outlive sign-out (unlike the API cache): localStorage on web, the keychain on the phone. */
export const INTRO_SEEN = 'ap24_intro_seen';

export async function readPref(key: string): Promise<string | null> {
  try {
    return Platform.OS === 'web' ? localStorage.getItem(key) : await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

export async function writePref(key: string, value: string): Promise<void> {
  try {
    if (Platform.OS === 'web') localStorage.setItem(key, value);
    else await SecureStore.setItemAsync(key, value);
  } catch {}
}
