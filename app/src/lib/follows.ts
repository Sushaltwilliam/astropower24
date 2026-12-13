import { useEffect, useSyncExternalStore } from 'react';

import { api } from './api';

/**
 * Which astrologers the signed-in customer follows, and each astrologer's follower count, shared by every card
 * and profile so a Follow tap shows everywhere at once. Loaded once from /me/saved.
 */
let following = new Set<number>();
const counts = new Map<number, number>();
let loaded: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

function load() {
  if (!loaded) {
    loaded = api<{ favorites: number[] }>('/me/saved')
      .then((s) => { following = new Set(s.favorites); emit(); })
      .catch(() => { loaded = null; });
  }
  return loaded;
}

/** "1.2k" style counts for the follower badge. */
export const fmtCount = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '')}k` : String(n));

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export function useFollow(astrologerId: number, serverCount = 0) {
  useEffect(() => { void load(); }, []);
  // Read the shared state through React's store hook (plain values), so the React Compiler can't serve a stale render.
  const isFollowing = useSyncExternalStore(subscribe, () => following.has(astrologerId), () => false);
  const stored = useSyncExternalStore(subscribe, () => counts.get(astrologerId) ?? -1, () => -1);
  const count = stored >= 0 ? stored : serverCount;
  const toggle = async () => {
    const on = !isFollowing;
    // Show the change at once; put it back if the server refuses.
    const before = new Set(following);
    const beforeCount = count;
    if (on) following.add(astrologerId); else following.delete(astrologerId);
    counts.set(astrologerId, Math.max(0, count + (on ? 1 : -1)));
    emit();
    try {
      const r = await api<{ on: boolean; followers?: number }>(`/astrologers/${astrologerId}/favorite`, { body: { on } });
      if (typeof r.followers === 'number') counts.set(astrologerId, r.followers);
      emit();
    } catch (e) {
      following = before;
      counts.set(astrologerId, beforeCount);
      emit();
      throw e;
    }
  };
  return { following: isFollowing, count, toggle };
}

/** Forget the cached follow list, e.g. after signing out. */
export function resetFollows() {
  following = new Set();
  counts.clear();
  loaded = null;
}
