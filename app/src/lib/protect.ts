import { allowScreenCaptureAsync, preventScreenCaptureAsync } from 'expo-screen-capture';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { IS_DEMO_BUILD } from './api';

/**
 * Block screenshots and screen recording while a screen with secrets is open: login codes,
 * ID documents, bank details, the admin 2FA key. On Android the screen also shows blank in
 * the recent-apps switcher. Does nothing on the web, and nothing in demo builds: a demo is shown
 * on projectors and screen shares, where the protection would blank exactly the screens being presented.
 */
export function useSensitiveScreen(key: string, enabled = true) {
  useEffect(() => {
    if (Platform.OS === 'web' || !enabled || IS_DEMO_BUILD) return;
    preventScreenCaptureAsync(key).catch(() => {});
    return () => { allowScreenCaptureAsync(key).catch(() => {}); };
  }, [key, enabled]);
}
