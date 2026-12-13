/**
 * In-app dialogs for the web build. Browsers suppress window.alert / window.confirm inside
 * installed web apps, embedded views and some privacy settings, which left Sign out and
 * Delete account doing nothing. The host component (components/dialog-host.tsx) renders
 * whatever is queued here; native builds keep using Alert.alert.
 */
export interface DialogSpec {
  title: string;
  message: string;
  /** Absent for a plain notice. */
  onYes?: () => void;
  yesLabel?: string;
  destructive?: boolean;
}

type Listener = (d: DialogSpec | null) => void;
let listener: Listener | null = null;
let queue: DialogSpec[] = [];

export function showDialog(d: DialogSpec) {
  queue.push(d);
  if (listener && queue.length === 1) listener(d);
}

/** Called by the host once the current dialog is closed, to show the next one. */
export function nextDialog() {
  queue.shift();
  listener?.(queue[0] ?? null);
}

export function subscribeDialogs(fn: Listener): () => void {
  listener = fn;
  fn(queue[0] ?? null);
  return () => { if (listener === fn) listener = null; };
}
