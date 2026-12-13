/**
 * Cold-start markers. Each named moment is logged once with the milliseconds since the JavaScript
 * started, so a slow launch can be measured on a real phone without a debugger:
 *   adb logcat -s ReactNativeJS | grep startup        (the browser console on web)
 */
const t0 = Date.now();
const seen = new Set<string>();

export function mark(name: string) {
  if (seen.has(name)) return;
  seen.add(name);
  console.log(`[startup] ${name} +${Date.now() - t0}ms`);
}
