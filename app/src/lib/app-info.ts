import { useEffect, useState } from 'react';

import { api } from './api';

/** Public platform settings from /app-info: support contacts, sign-up status and which features are live. */
export interface AppInfo {
  support_email: string;
  support_phone: string;
  astrologer_signup_open: boolean;
  min_payout_paise: number;
  calls_enabled: boolean;
  call_mode?: 'phone' | 'internet' | 'test';
  free_first_minutes?: number;
  signup_bonus_paise?: number;
}

let cached: AppInfo | null = null;
let pending: Promise<AppInfo> | null = null;

export function loadAppInfo(): Promise<AppInfo> {
  if (cached) return Promise.resolve(cached);
  pending ??= api<AppInfo>('/app-info').then((i) => (cached = i)).finally(() => { pending = null; });
  return pending;
}

/** Fetched once per app session; `null` until it arrives. */
export function useAppInfo(): AppInfo | null {
  const [info, setInfo] = useState(cached);
  useEffect(() => {
    if (!cached) loadAppInfo().then(setInfo).catch(() => {});
  }, []);
  return info;
}
