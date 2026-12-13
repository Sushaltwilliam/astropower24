/** Keep provider credentials and participant URLs out of client diagnostics. */
export function voiceError(error: unknown): string {
  const e = error as { name?: string; message?: string };
  const message = String(e?.message || '').toLowerCase();
  if (e?.name === 'NotAllowedError' || /permission|denied/.test(message)) {
    return 'Allow microphone access in your device or browser settings, then join again.';
  }
  if (e?.name === 'NotFoundError' || /no audio|not found|notfound/.test(message)) {
    return 'No microphone was found. Connect a microphone or headset, then join again.';
  }
  if (e?.name === 'NotReadableError') return 'Your microphone is busy. Close other apps using it, then join again.';
  return 'Could not connect. Check microphone permission and your connection, then retry.';
}

export function logVoiceError(stage: string, error: unknown) {
  const e = error as { name?: string; message?: string };
  const safe = String(e?.message || '').replace(/(?:https?|wss?):\/\/\S+/gi, '[server]')
    .replace(/eyJ[A-Za-z0-9_.-]+/g, '[credential]').slice(0, 180);
  console.warn('Voice connection failed', stage, e?.name || 'Error', safe);
}
