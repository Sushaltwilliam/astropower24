import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { api } from './api';
import { Astrologer } from './types';

/** A fresh random pick of sponsored astrologers each time the screen comes into view (counts as impressions). */
export function useSponsored(placement: 'home' | 'experts', limit = 2): Astrologer[] {
  const [rows, setRows] = useState<Astrologer[]>([]);
  useFocusEffect(useCallback(() => {
    api<Astrologer[]>(`/astrologers/sponsored?placement=${placement}&limit=${limit}`).then(setRows).catch(() => setRows([]));
  }, [placement, limit]));
  return rows;
}

/** Record a click on a sponsored card. Never blocks or fails the tap itself. */
export function adClick(a: Astrologer, placement = 'home') {
  if (a.sponsored) void api(`/astrologers/${a.id}/ad-click?placement=${placement}`, { method: 'POST' }).catch(() => {});
}
