import { useEffect, useState } from 'react';

import { api } from './api';
import { Astrologer } from './types';

/** The customer's place in a busy astrologer's queue, shared by every screen that shows it. */
export interface WaitEntry {
  id: number; status: 'waiting' | 'offered'; kind: 'chat' | 'call'; position: number; ahead: number; in_line: number;
  wait_minutes: number; joined_at: string; offered_at: string | null; turn_ends_at: string | null;
  astrologer: { id: number; display_name: string; photo_url: string; is_online: boolean; rate_paise: number };
}

let entry: WaitEntry | null = null;
let loaded = false;
const listeners = new Set<(e: WaitEntry | null) => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function set(e: WaitEntry | null) {
  entry = e;
  loaded = true;
  listeners.forEach((fn) => fn(e));
  // Poll only while the customer is in a line; the turn offer also arrives as a push notification.
  if (e && !timer) timer = setInterval(() => { refreshWaitlist(); }, 10000);
  if (!e && timer) { clearInterval(timer); timer = null; }
}

export async function refreshWaitlist() {
  try { set((await api<{ entry: WaitEntry | null }>('/me/waitlist')).entry); } catch {}
}

export async function joinWaitlist(a: Astrologer, kind: 'chat' | 'call' = 'chat') {
  const e = await api<WaitEntry>(`/astrologers/${a.id}/waitlist`, { body: { kind } });
  set(e);
  return e;
}

export async function leaveWaitlist() {
  await api('/me/waitlist', { method: 'DELETE' });
  set(null);
}

export function resetWaitlist() { set(null); loaded = false; }

export function useWaitlist(enabled = true) {
  const [e, setE] = useState<WaitEntry | null>(entry);
  useEffect(() => {
    listeners.add(setE);
    if (enabled && !loaded) refreshWaitlist();
    return () => { listeners.delete(setE); };
  }, [enabled]);
  return e;
}

/** "about 20 min" for a wait estimate; never shows 0 while someone is still ahead. */
export const waitText = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${Math.max(1, min)} min`);
