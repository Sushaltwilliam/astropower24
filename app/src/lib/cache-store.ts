import { Platform } from 'react-native';

import { hydrateCache } from './api';

/**
 * Where the last-known API responses live between launches: localStorage on web, a small
 * JSON file in the app's cache folder on the phone (the OS may clear it; that only costs a spinner).
 */
const KEY = 'ap24_cache_v1';

type Entries = [string, unknown][];

async function readNative(): Promise<Entries | null> {
  try {
    const FS = await import('expo-file-system/legacy');
    const info = await FS.getInfoAsync(FS.cacheDirectory + KEY);
    if (!info.exists) return null;
    return JSON.parse(await FS.readAsStringAsync(FS.cacheDirectory + KEY));
  } catch {
    return null;
  }
}

function writeNative(entries: Entries) {
  import('expo-file-system/legacy')
    .then((FS) => FS.writeAsStringAsync(FS.cacheDirectory + KEY, JSON.stringify(entries)))
    .catch(() => {});
}

function readWeb(): Entries | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeWeb(entries: Entries) {
  try {
    if (entries.length) localStorage.setItem(KEY, JSON.stringify(entries));
    else localStorage.removeItem(KEY);
  } catch {}
}

/** Load the saved responses into memory and start saving new ones. Resolves quickly; never throws. */
export async function openCache(): Promise<void> {
  if (Platform.OS === 'web') hydrateCache(readWeb(), writeWeb);
  else hydrateCache(await readNative(), writeNative);
}
