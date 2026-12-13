import { useSyncExternalStore } from 'react';

import { api } from './api';

/**
 * The astrologer's live status, shared by the Today screen and the tab bar: whether they are
 * online, and how many customers are waiting. The centre tab button flips online from any tab.
 */
export interface AstroStatus { online: boolean; waiting: number; busy: boolean }

let state: AstroStatus = { online: false, waiting: 0, busy: false };
const listeners = new Set<(s: AstroStatus) => void>();

export function setAstroStatus(patch: Partial<AstroStatus>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn(state));
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export function useAstroStatus(): AstroStatus {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

/**
 * Keep the status fresh even when Today was never opened (the app can start on any tab):
 * read it once now and the waiting count every few seconds. Returns a stop function.
 */
export function watchAstroStatus(): () => void {
  let stopped = false;
  const refresh = async (withProfile: boolean) => {
    try {
      if (withProfile) {
        const p = await api<{ is_online: boolean }>('/panel/profile');
        if (!stopped && !state.busy) setAstroStatus({ online: p.is_online });
      }
      const q = await api<{ status: string }[]>('/panel/requests');
      if (!stopped) setAstroStatus({ waiting: q.filter((c) => c.status === 'requested').length });
    } catch {}
  };
  void refresh(true);
  const t = setInterval(() => refresh(false), 10000);
  return () => { stopped = true; clearInterval(t); };
}

/** Flip online/offline. Shows the new state at once and rolls back if the server says no. */
export async function setOnline(online: boolean): Promise<boolean> {
  const before = state.online;
  setAstroStatus({ online, busy: true });
  try {
    const r = await api<{ is_online: boolean }>('/panel/online', { body: { online } });
    setAstroStatus({ online: r.is_online, busy: false });
    return r.is_online;
  } catch (e) {
    setAstroStatus({ online: before, busy: false });
    throw e;
  }
}
