import { router } from 'expo-router';

import { cached } from './api';
import { Astrologer } from './types';

/**
 * One place to start a consultation from anywhere in the app: a card on Home, the Experts grid,
 * a profile. The host component (components/start-host.tsx) shows the confirmation sheet for
 * whatever is requested here, so a "Chat now" button is one tap away from the chat itself
 * instead of a detour through the profile page.
 */
export interface StartRequest { a: Astrologer; kind: 'chat' | 'call'; topic?: string }

type Listener = (r: StartRequest | null) => void;
let listener: Listener | null = null;
let current: StartRequest | null = null;
/** A start that paused because birth details were missing; resumed once they are saved. */
let paused: StartRequest | null = null;

export function startConsult(a: Astrologer, kind: 'chat' | 'call', topic?: string) {
  current = { a, kind, topic: topic || undefined };
  listener?.(current);
}

export function closeStart() {
  current = null;
  listener?.(null);
}

export function pauseStart(r: StartRequest) {
  paused = r;
}

/** Called when the signed-in user's birth details change; reopens a paused start. */
export function resumeStart(): boolean {
  if (!paused) return false;
  const r = paused;
  paused = null;
  startConsult(r.a, r.kind, r.topic);
  return true;
}

export function subscribeStart(fn: Listener): () => void {
  listener = fn;
  fn(current);
  return () => { if (listener === fn) listener = null; };
}

/**
 * Start with an expert known only by id (e.g. "Chat again" on a past consultation). Uses the
 * last fetched list; if the expert isn't there or isn't free right now, the profile opens instead.
 */
export function startWith(id: number, kind: 'chat' | 'call') {
  const a = (cached<Astrologer[]>('/astrologers') || []).find((x) => x.id === id) || cached<Astrologer>(`/astrologers/${id}`);
  if (a && a.is_online && !a.is_busy) startConsult(a, kind);
  else router.push(`/astrologer/${id}`);
}
