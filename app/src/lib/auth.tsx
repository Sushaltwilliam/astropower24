import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';

import { resetFollows } from './follows';
import { resetWaitlist } from './waitlist';
import { api, ApiError, cached, clearCache, loadToken, saveToken, setUnauthorizedHandler } from './api';
import { openCache } from './cache-store';
import { startIncomingCalls, unregisterVoipToken } from './incoming-calls';
import { listenForTaps, registerForPush, unregisterPush } from './push';
import { mark } from './startup';
import { User } from './types';

interface AuthCtx {
  user: User | null;
  ready: boolean;
  signIn: (token: string, user: User) => Promise<void>;
  signOut: () => Promise<void>;
  /** Revokes every token for this account on the server, then signs out here. */
  signOutEverywhere: () => Promise<void>;
  /** Permanently erases the account's personal data on the server, then signs out. Throws with the server's reason. */
  deleteAccount: () => Promise<void>;
  refresh: () => Promise<User | null>;
  /** Couldn't reach the server at launch while signed in. */
  offline: boolean;
  retry: () => Promise<void>;
}

const Ctx = createContext<AuthCtx>(null as any);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [offline, setOffline] = useState(false);

  const clearSession = useCallback(async () => {
    await saveToken(null);
    clearCache();
    setUser(null);
    setOffline(false);
  }, []);

  const signOut = useCallback(async () => {
    // Tell the server first (it takes an astrologer offline); a failed call must never block signing out.
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    await unregisterPush();
    await unregisterVoipToken();
    resetFollows();
    resetWaitlist();
    await clearSession();
  }, [clearSession]);

  const signOutEverywhere = useCallback(async () => {
    await api('/auth/logout-all', { method: 'POST' }).catch(() => {});
    await signOut();
  }, [signOut]);

  const deleteAccount = useCallback(async () => {
    await api('/me/delete', { body: { confirm: true } });
    await signOut();
  }, [signOut]);

  const refresh = useCallback(async () => {
    try {
      const me = await api<User>('/me');
      setUser(me);
      return me;
    } catch {
      return null;
    }
  }, []);

  /** Load the signed-in user. Only a rejected session clears it; being offline keeps it for a retry. */
  const restore = useCallback(async () => {
    try {
      setUser(await api<User>('/me'));
      setOffline(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        await saveToken(null);
        setOffline(false);
      } else setOffline(true);
    }
  }, []);

  useEffect(() => {
    // An expired token cannot call authenticated logout. Clear it locally instead,
    // otherwise logout's own 401 would recursively start another logout request.
    setUnauthorizedHandler(clearSession);
    (async () => {
      // The cache file and the token are independent reads: do both at once.
      const [, hasToken] = await Promise.all([openCache(), loadToken()]);
      mark('storage');
      if (hasToken) {
        // Draw straight away from the last-known account; the refresh runs behind it and a rejected token still signs out.
        const known = cached<User>('/me');
        if (known) {
          setUser(known);
          setReady(true);
          restore();
        } else await restore();
      } else if (Platform.OS === 'ios' && AppState.currentState !== 'active') {
        // A VoIP push can start the app in the background while the iPhone is locked, when the saved
        // sign-in can't be read yet. Read it again once the person opens the app.
        const sub = AppState.addEventListener('change', async (state) => {
          if (state !== 'active') return;
          sub.remove();
          if (await loadToken()) {
            const known = cached<User>('/me');
            if (known) setUser(known);
            await restore();
          }
        });
      }
      setReady(true);
    })();
    return () => { setUnauthorizedHandler(() => {}); };
  }, [restore, clearSession]);

  const signIn = useCallback(async (token: string, u: User) => {
    await saveToken(token);
    setUser(u);
  }, []);

  // Register the phone for notifications whenever someone is signed in, and follow tapped notifications.
  const userId = user?.id;
  useEffect(() => {
    if (userId) registerForPush();
  }, [userId]);
  useEffect(() => listenForTaps(), []);
  // Astrologers' phones ring for call requests even when the app is closed.
  const astrologer = user?.role === 'astrologer';
  useEffect(() => (userId && astrologer ? startIncomingCalls() : undefined), [userId, astrologer]);

  return <Ctx.Provider value={{ user, ready, signIn, signOut, signOutEverywhere, deleteAccount, refresh, offline, retry: restore }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);
