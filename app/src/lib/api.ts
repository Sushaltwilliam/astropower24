import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/** Set EXPO_PUBLIC_API_URL to your VPS, e.g. https://api.astropower24.com/api */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL || 'https://app.astropower24.com/api').replace(/\/$/, '');
export const WS_URL = API_URL.replace(/^http/, 'ws');
if (!__DEV__ && API_URL.startsWith('http://')) {
  // A release build should only ever talk to https; this is a demo build pointed at a laptop.
  console.warn('AstroPower24: API_URL is plain http. Use an https URL for any build given to real users.');
}

/** Demo servers on the internet hand out demo logins and on-screen OTP codes only to builds that carry this key. */
const DEMO_KEY = process.env.EXPO_PUBLIC_DEMO_KEY || '';
/** True for builds made for a demo server (they carry the demo key). Production builds never have it. */
export const IS_DEMO_BUILD = !!DEMO_KEY;

const TOKEN_KEY = 'ap24_token';
let token: string | null = null;

export async function loadToken() {
  try {
    token = Platform.OS === 'web' ? localStorage.getItem(TOKEN_KEY) : await SecureStore.getItemAsync(TOKEN_KEY);
  } catch {
    token = null;
  }
  return token;
}

export async function saveToken(value: string | null) {
  token = value;
  try {
    if (Platform.OS === 'web') {
      if (value) localStorage.setItem(TOKEN_KEY, value);
      else localStorage.removeItem(TOKEN_KEY);
    } else if (value) {
      await SecureStore.setItemAsync(TOKEN_KEY, value);
    } else {
      await SecureStore.deleteItemAsync(TOKEN_KEY);
    }
  } catch {}
}

export const getToken = () => token;

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const REQUEST_TIMEOUT_MS = 15000;

/**
 * Last-known responses for GET requests, so screens can draw at once and refresh behind the
 * drawing instead of showing a spinner for every network round trip. Kept in memory and
 * persisted (localStorage on web, a cache file on the phone) so a cold start is instant too.
 * Chat messages, orders and admin data are never cached. Cleared on sign-out.
 */
const CACHE_LIMIT = 60;
const NEVER_CACHE = /\/(messages|orders|invoices|voice-token)\b|^\/admin|^\/auth/;
const cache = new Map<string, unknown>();
let persist: ((entries: [string, unknown][]) => void) | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

/** The last response this app received for a GET path, if any. Synchronous; never throws. */
export function cached<T = any>(path: string): T | undefined {
  return cache.get(path) as T | undefined;
}

function remember(path: string, data: unknown) {
  if (NEVER_CACHE.test(path)) return;
  cache.delete(path);
  cache.set(path, data);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  if (!persist) return;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => { persistTimer = null; persist?.([...cache.entries()]); }, 400);
}

export function clearCache() {
  cache.clear();
  persist?.([]);
}

/** Wire persistence and load what was saved last time. Called once at launch, before the first screen. */
export function hydrateCache(entries: [string, unknown][] | null, save: (entries: [string, unknown][]) => void) {
  persist = save;
  for (const [k, v] of entries || []) cache.set(k, v);
}

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);
// Admins: the server answers "reauth_required" for money, access and identity actions; the handler shows the
// password sheet and resolves true once confirmed, after which the request is repeated once.
let onReauth: () => Promise<boolean> = async () => false;
export const setReauthHandler = (fn: () => Promise<boolean>) => (onReauth = fn);

/**
 * Debug logging: prints every API request as a ready-to-run curl command, plus its result.
 * On in development builds; in a release build only when built with EXPO_PUBLIC_DEBUG_CURL=1.
 * The output includes the session token and OTP codes, so never ship a store build with the flag.
 */
const DEBUG_CURL = __DEV__ || process.env.EXPO_PUBLIC_DEBUG_CURL === '1';
const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
function logCurl(method: string, url: string, headers: Record<string, string>, body: unknown) {
  const parts = [`curl -X ${method} ${shellQuote(url)}`];
  for (const [k, v] of Object.entries(headers)) parts.push(`-H ${shellQuote(`${k}: ${v}`)}`);
  if (typeof body === 'string') parts.push(`--data-raw ${shellQuote(body)}`);
  else if (body) parts.push('# multipart form body not shown');
  console.log(`[api] ${method} ${url}\n${parts.join(' \\\n  ')}`);
}
export async function api<T = any>(path: string, opts: { method?: string; body?: any; form?: FormData; retried?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { 'X-App-Capabilities': 'internet-voice-v1' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (DEMO_KEY) headers['X-Demo-Key'] = DEMO_KEY;
  let body: any;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const method = opts.method || (body ? 'POST' : 'GET');
  let res: Response | null = null;
  let netError = '';
  if (DEBUG_CURL) logCurl(method, API_URL + path, headers, body);
  // A read is retried a few times before giving up: mobile networks drop packets, and the
  // server is unavailable for a few seconds after each deploy. Writes are never repeated.
  const attempts = method === 'GET' ? 3 : 1;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    // Never wait forever: a dead network shows a message instead of an endless spinner.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      res = await fetch(API_URL + path, { method, headers, body, signal: controller.signal });
    } catch (e: any) {
      res = null;
      netError = e?.name === 'AbortError' ? `timed out after ${REQUEST_TIMEOUT_MS / 1000}s` : String(e?.message || e);
    } finally {
      clearTimeout(timer);
    }
    const transient = !res || res.status === 502 || res.status === 503 || res.status === 504;
    if (!transient || attempt === attempts) break;
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }
  if (DEBUG_CURL && !res) console.log(`[api] ${method} ${path} -> network error: ${netError}`);
  if (!res) throw new ApiError(0, 'Cannot reach AstroPower24 servers. Check your connection.');
  const data = await res.json().catch(() => ({}));
  if (DEBUG_CURL) console.log(`[api] ${method} ${path} -> ${res.status}`, JSON.stringify(data).slice(0, 2000));
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    // The API sends its own reason (e.g. "The call could not be placed..."); show it. An HTML error
    // page from nginx while the API restarts has no JSON detail, so that case keeps the generic text.
    const detail = typeof data.detail === 'string' ? data.detail : '';
    throw new ApiError(res.status, detail || 'AstroPower24 is restarting. Please try again in a moment.');
  }
  if (res.status === 403 && data.detail === 'reauth_required' && !opts.retried) {
    if (await onReauth()) return api<T>(path, { ...opts, retried: true });
    throw new ApiError(403, 'Cancelled. Confirm your password to continue.');
  }
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized();
    const detail = Array.isArray(data.detail) ? data.detail[0]?.msg : data.detail;
    throw new ApiError(res.status, detail || `Request failed (${res.status})`);
  }
  if (!body && (opts.method || 'GET') === 'GET') remember(path, data);
  return data as T;
}

/** "₹1,250" for whole rupees, "₹509.60" when there are paise (never "₹509.6"). */
export const rupees = (paise: number, digits = 0) => {
  const d = digits || (paise % 100 === 0 ? 0 : 2);
  return '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
};
